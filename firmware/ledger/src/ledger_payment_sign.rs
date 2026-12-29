//! Live hardware payment review and signing across Zcash Testnet and Solana Devnet.

use alloc::{boxed::Box, vec::Vec};
use frost_core::keys::KeyPackage;
use ledger_device_sdk::{
    ecc::{edwards::Ed25519, ECPrivateKey},
    io::{Comm, Command, Reply, StatusWords},
    nbgl::NbglHomeAndSettings,
    random::LedgerRng,
};
use orchard::keys::FullViewingKey;
use zeroize::Zeroizing;
use zigs_ledger::{
    attempt::Record,
    dkg_box::Suite,
    frost_dkg::{Orchard, Solana},
    frost_signing::{
        commitment_message, payment_share_message, AuthenticatedProposal, OrchardAttempt,
        SignedCommitments, SolanaAttempt,
    },
    payment_wire::{
        parse_finish_payload, parse_private_solana_body, parse_public_solana_body,
        parse_zcash_body, split_request, PaymentRequest, COMMITMENT_BYTES,
    },
    proposal::{Path, ProposalScope, TrustedReview},
    review_stream::VerifiedUpload,
    roster::Roster,
    solana_private::{bind_private_approval, CheckedPayment, ProposalAccount, PublicCrypto},
    solana_private_statement::{self, Plan, Statement, Wallet},
    solana_public::{self, Review as PublicReview},
    solana_receiving::private_keys,
    zcash_review::{restore_viewing_key, Review as ZcashReview},
    zcash_review_compact::prepare_live,
};

use crate::{
    ledger_attempt::TestJournal,
    ledger_dkg_crypto::LedgerViewingCrypto,
    ledger_public_crypto::LedgerPublicCrypto,
    ledger_roster::TestIdentityVerifier,
    ledger_solana_private_review, ledger_solana_public_review, ledger_zcash_review,
    ledger_test_store::{signing_wallet, SavedSigner},
};

const REFUSED: Reply = Reply(0x6982);

pub type Session = Option<Box<Active>>;

fn attest(identity: &ECPrivateKey<32, 'E'>, message: &[u8]) -> Result<[u8; 64], ()> {
    let (signature, length) = identity.sign(message).map_err(|_| ())?;
    (length == 64).then_some(signature).ok_or(())
}

enum PendingAttempt {
    Zcash(OrchardAttempt),
    Solana(SolanaAttempt),
}

pub struct Active {
    attempt: PendingAttempt,
    journal: TestJournal,
    identity: ECPrivateKey<32, 'E'>,
    scope_hash: [u8; 32],
    generation: u64,
    seat: u8,
    peer: u8,
    commitments: Vec<[u8; COMMITMENT_BYTES]>,
}

fn suite_for_path(path: Path) -> Suite {
    match path {
        Path::ShieldedZcash => Suite::Zcash,
        Path::PublicSolana | Path::PrivateSolana => Suite::Solana,
    }
}

#[inline(never)]
fn saved_signer(suite: Suite) -> Result<Box<SavedSigner>, ()> {
    Ok(Box::new(signing_wallet(suite)?))
}

#[inline(never)]
fn zcash_group_and_fvk(wallet: &SavedSigner) -> Result<([u8; 32], FullViewingKey), ()> {
    let key = Zeroizing::new(
        KeyPackage::<Orchard>::deserialize(wallet.key_package.as_ref()).map_err(|_| ())?,
    );
    let group: [u8; 32] = key
        .verifying_key()
        .serialize()
        .map_err(|_| ())?
        .try_into()
        .map_err(|_| ())?;
    drop(key);
    let fvk = restore_viewing_key(
        group,
        *wallet.viewing_seed,
        &wallet.addresses_hash,
        &LedgerViewingCrypto,
    )
    .map_err(|_| ())?;
    Ok((group, fvk))
}

#[inline(never)]
fn solana_group(wallet: &SavedSigner) -> Result<[u8; 32], ()> {
    let key = Zeroizing::new(
        KeyPackage::<Solana>::deserialize(wallet.key_package.as_ref()).map_err(|_| ())?,
    );
    key.verifying_key()
        .serialize()
        .map_err(|_| ())?
        .try_into()
        .map_err(|_| ())
}

#[inline(never)]
fn inspect_zcash(transfer: VerifiedUpload, wallet: &SavedSigner) -> Result<([u8; 32], ZcashReview), ()> {
    let (group, fvk) = zcash_group_and_fvk(wallet)?;
    let (_, body) = split_request(transfer.bytes())?;
    let (tip, projection) = parse_zcash_body(body)?;
    let prepared = prepare_live(projection, &fvk, tip).map_err(|_| ())?;
    drop(transfer);
    let payment = prepared.finish(&fvk).map_err(|_| ())?;
    Ok((group, payment))
}

#[inline(never)]
fn inspect_public_solana(
    transfer: VerifiedUpload,
    wallet: &SavedSigner,
) -> Result<([u8; 32], PublicReview, Vec<u8>, [u8; 32]), ()> {
    let group = solana_group(wallet)?;
    let (_, body) = split_request(transfer.bytes())?;
    let (context, message) = parse_public_solana_body(body)?;
    let chain = context.chain_view(&group);
    let review = solana_public::inspect(message, &chain).map_err(|_| ())?;
    let digest = LedgerPublicCrypto.sha256(&[message]).map_err(|_| ())?;
    let message = message.to_vec();
    drop(transfer);
    Ok((group, review, message, digest))
}

#[inline(never)]
fn inspect_private_solana(
    transfer: VerifiedUpload,
    wallet: &SavedSigner,
) -> Result<([u8; 32], Statement, [u8; 32]), ()> {
    let crypto = LedgerPublicCrypto;
    let group = solana_group(wallet)?;
    let keys = private_keys(&crypto, &group, &wallet.viewing_seed).map_err(|_| ())?;
    let (_, body) = split_request(transfer.bytes())?;
    let context = parse_private_solana_body(body)?;
    let local = Wallet {
        owner: &keys.owner,
        nullifier_secret: &keys.nullifier_secret,
        viewing_key: &keys.viewing_key,
        notes: &context.notes,
    };
    let plan = Plan {
        payee: &context.payee,
        amount: context.amount,
        expiry: context.transact_expiry,
        blinding_seed: &context.blinding_seed,
        outputs: context.outputs,
    };
    let statement = solana_private_statement::inspect(&crypto, &local, &plan, context.transact_bytes)
        .map_err(|_| ())?;
    let checked = CheckedPayment {
        genesis: zigs_ledger::solana_private::devnet_genesis(),
        group: &group,
        payer: &context.payer,
        private_hash: &statement.private_hash,
        external_hash: statement.external_hash,
        proposal_expiry: context.proposal_expiry,
        transact_expiry: context.transact_expiry,
    };
    let account = ProposalAccount {
        address: &context.proposal_address,
        owner: zigs_ledger::solana_private::multisig_devnet(),
        data: context.proposal_data,
    };
    let bound = bind_private_approval(&crypto, &checked, &account, context.transact_bytes)
        .map_err(|_| ())?;
    drop(transfer);
    Ok((group, statement, bound.digest))
}

fn encode_begin_reply(
    scope_hash: [u8; 32],
    commitments: &[[u8; COMMITMENT_BYTES]],
    signature: [u8; 64],
) -> Vec<u8> {
    let mut reply = Vec::with_capacity(32 + 1 + commitments.len() * COMMITMENT_BYTES + 64);
    reply.extend_from_slice(&scope_hash);
    if commitments.len() > 1 {
        reply.push(commitments.len() as u8);
    }
    for item in commitments {
        reply.extend_from_slice(item);
    }
    reply.extend_from_slice(&signature);
    reply
}

#[inline(never)]
fn finalize_commit(
    attempt: PendingAttempt,
    commitments: Vec<[u8; COMMITMENT_BYTES]>,
    journal: TestJournal,
    identity: ECPrivateKey<32, 'E'>,
    (seat, peer, generation): (u8, u8, u64),
    scope: &ProposalScope<'_>,
) -> Result<(Box<Active>, Vec<u8>), ()> {
    let scope_hash = LedgerPublicCrypto
        .sha256(&[scope.encoded()])
        .map_err(|_| ())?;
    let record = commitment_message(&scope_hash, seat, generation, &commitments).map_err(|_| ())?;
    let signature = attest(&identity, &record)?;
    let reply = encode_begin_reply(scope_hash, &commitments, signature);
    let active = Box::new(Active {
        attempt,
        journal,
        identity,
        scope_hash,
        generation,
        seat,
        peer,
        commitments,
    });
    Ok((active, reply))
}

#[inline(never)]
fn commit_zcash(
    proposal: &AuthenticatedProposal<'_>,
    key_bytes: &[u8],
    payment: &ZcashReview,
    mut journal: TestJournal,
    identity: ECPrivateKey<32, 'E'>,
    meta: (u8, u8, u64),
    scope: &ProposalScope<'_>,
) -> Result<(Box<Active>, Vec<u8>), ()> {
    let key = Zeroizing::new(KeyPackage::<Orchard>::deserialize(key_bytes).map_err(|_| ())?);
    let attempt = OrchardAttempt::start(
        proposal,
        &key,
        payment,
        &LedgerPublicCrypto,
        &mut journal,
        &mut LedgerRng,
    )
    .map_err(|_| ())?;
    let commitments = attempt.commitments().map_err(|_| ())?;
    finalize_commit(
        PendingAttempt::Zcash(attempt),
        commitments,
        journal,
        identity,
        meta,
        scope,
    )
}

#[inline(never)]
fn commit_solana(
    proposal: &AuthenticatedProposal<'_>,
    key_bytes: &[u8],
    message: &[u8],
    mut journal: TestJournal,
    identity: ECPrivateKey<32, 'E'>,
    meta: (u8, u8, u64),
    scope: &ProposalScope<'_>,
) -> Result<(Box<Active>, Vec<u8>), ()> {
    let key = Zeroizing::new(KeyPackage::<Solana>::deserialize(key_bytes).map_err(|_| ())?);
    let attempt = SolanaAttempt::start(
        proposal,
        &key,
        message,
        &LedgerPublicCrypto,
        &mut journal,
        &mut LedgerRng,
    )
    .map_err(|_| ())?;
    let commitments = attempt.commitments().map_err(|_| ())?;
    finalize_commit(
        PendingAttempt::Solana(attempt),
        commitments,
        journal,
        identity,
        meta,
        scope,
    )
}

#[inline(never)]
fn authenticate<'a>(
    request: &'a PaymentRequest<'a>,
    roster: &'a Roster<'a>,
    roster_hash: &'a [u8; 32],
    group_key_hash: &'a [u8; 32],
    transaction_digest: &'a [u8; 32],
    path: Path,
    local_seat: u8,
) -> Result<AuthenticatedProposal<'a>, ()> {
    let review = TrustedReview {
        roster_hash,
        group_key_hash,
        transaction_digest,
        path,
        local_seat,
    };
    AuthenticatedProposal::authenticate(
        &request.scope,
        review,
        roster,
        request.generation,
        (request.author, request.signature),
        &TestIdentityVerifier,
    )
    .map_err(|_| ())
}

#[inline(never)]
fn open(
    transfer: VerifiedUpload,
    comm: &mut Comm,
    shown: &mut bool,
) -> Result<Option<(Box<Active>, Vec<u8>)>, ()> {
    let path = transfer.path;
    let suite = suite_for_path(path);
    let crypto = LedgerPublicCrypto;
    let (prefix, _) = split_request(transfer.bytes())?;
    let prefix = *prefix;
    let request = PaymentRequest::parse(&prefix, path)?;
    let wallet = saved_signer(suite)?;
    let roster = Roster::decode(&wallet.roster).map_err(|_| ())?;
    let seat = roster
        .seats()
        .find(|member| member.hardware)
        .ok_or(())?
        .number;
    let peer = request
        .scope
        .selected_pair()
        .into_iter()
        .find(|member| *member != seat)
        .ok_or(())?;
    let roster_hash = crypto.sha256(&[roster.encoded()]).map_err(|_| ())?;
    let journal = TestJournal::resume(suite, wallet.wallet_hash).map_err(|_| ())?;
    let current = Record::read(&journal).map_err(|_| ())?;
    if current.generation.checked_add(1) != Some(request.generation) {
        return Err(());
    }
    match path {
        Path::ShieldedZcash => {
            let (group, payment) = inspect_zcash(transfer, &wallet)?;
            let group_key_hash = crypto.sha256(&[&group]).map_err(|_| ())?;
            let proposal = authenticate(
                &request,
                &roster,
                &roster_hash,
                &group_key_hash,
                &payment.sighash,
                path,
                seat,
            )?;
            *shown = true;
            if !ledger_zcash_review::confirm_review(
                comm,
                &payment,
                [
                    "Review Zcash payment",
                    "Check recipient and amounts.",
                    "Sign shielded ZEC",
                ],
                Some((seat, peer)),
            ) {
                return Ok(None);
            }
            commit_zcash(
                &proposal,
                wallet.key_package.as_ref(),
                &payment,
                journal,
                Ed25519::from(wallet.identity.as_ref()),
                (seat, peer, request.generation),
                &request.scope,
            )
            .map(Some)
        }
        Path::PublicSolana => {
            let (group, payment, message, digest) = inspect_public_solana(transfer, &wallet)?;
            let group_key_hash = crypto.sha256(&[&group]).map_err(|_| ())?;
            let proposal = authenticate(
                &request,
                &roster,
                &roster_hash,
                &group_key_hash,
                &digest,
                path,
                seat,
            )?;
            *shown = true;
            if !ledger_solana_public_review::confirm_review(
                comm,
                &payment,
                [
                    "Review Solana payment",
                    "Check recipient and amounts.",
                    match payment.asset {
                        solana_public::Asset::Sol => "Sign public SOL",
                        solana_public::Asset::Usdc => "Sign public USDC",
                    },
                ],
                Some((seat, peer)),
            ) {
                return Ok(None);
            }
            commit_solana(
                &proposal,
                wallet.key_package.as_ref(),
                &message,
                journal,
                Ed25519::from(wallet.identity.as_ref()),
                (seat, peer, request.generation),
                &request.scope,
            )
            .map(Some)
        }
        Path::PrivateSolana => {
            let (group, statement, digest) = inspect_private_solana(transfer, &wallet)?;
            let group_key_hash = crypto.sha256(&[&group]).map_err(|_| ())?;
            let proposal = authenticate(
                &request,
                &roster,
                &roster_hash,
                &group_key_hash,
                &digest,
                path,
                seat,
            )?;
            *shown = true;
            if !ledger_solana_private_review::confirm_review(
                comm,
                &statement,
                [
                    "Review private SOL",
                    "Check recipient and amounts.",
                    "Sign private SOL",
                ],
                Some((seat, peer)),
            ) {
                return Ok(None);
            }
            commit_solana(
                &proposal,
                wallet.key_package.as_ref(),
                &digest,
                journal,
                Ed25519::from(wallet.identity.as_ref()),
                (seat, peer, request.generation),
                &request.scope,
            )
            .map(Some)
        }
    }
}

#[inline(never)]
pub fn begin(
    command: Command,
    home: &mut NbglHomeAndSettings,
    transfer: VerifiedUpload,
    active: &mut Session,
) {
    *active = None;
    let comm = command.into_comm();
    let mut shown = false;
    let result = open(transfer, comm, &mut shown);
    let _ = match result {
        Ok(Some((session, reply))) => {
            if comm.send(&reply, StatusWords::Ok).is_ok() {
                *active = Some(session);
            }
            Ok(())
        }
        Ok(None) => comm.send(&[], StatusWords::UserCancelled),
        Err(()) => comm.send(&[], REFUSED),
    };
    if shown {
        home.show_and_return();
    }
}

impl Active {
    #[inline(never)]
    fn finish(mut self, bytes: &[u8]) -> Result<Vec<u8>, ()> {
        let (generation, commitments, signature) =
            parse_finish_payload(bytes, self.commitments.len())?;
        let peer = SignedCommitments {
            seat: self.peer,
            generation,
            items: &commitments,
            signature,
        };
        let shares = match self.attempt {
            PendingAttempt::Zcash(attempt) => attempt
                .finish(&mut self.journal, peer, &TestIdentityVerifier)
                .map_err(|_| ())?,
            PendingAttempt::Solana(attempt) => attempt
                .finish(&mut self.journal, peer, &TestIdentityVerifier)
                .map_err(|_| ())?,
        };
        let mut pair = [
            (self.seat, self.commitments.as_slice()),
            (self.peer, commitments.as_slice()),
        ];
        pair.sort_unstable_by_key(|item| item.0);
        let record =
            payment_share_message(&self.scope_hash, self.seat, self.generation, pair, &shares)
                .map_err(|_| ())?;
        let sig = attest(&self.identity, &record)?;
        let mut response = Vec::with_capacity(1 + shares.len() * 32 + 64);
        if shares.len() > 1 {
            response.push(shares.len() as u8);
        }
        for share in &shares {
            response.extend_from_slice(share);
        }
        response.extend_from_slice(&sig);
        Ok(response)
    }
}

#[inline(never)]
pub fn finish(command: Command, active: &mut Session) {
    let result = active
        .take()
        .ok_or(())
        .and_then(|state| state.finish(command.get_data()));
    match result {
        Ok(bytes) => {
            let _ = command.reply(&bytes, StatusWords::Ok);
        }
        Err(()) => {
            let _ = command.reply(&[], REFUSED);
        }
    }
}
