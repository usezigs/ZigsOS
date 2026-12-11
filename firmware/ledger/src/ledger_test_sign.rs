//! Test signing uses a reserved enrolled wallet and fixed non-transaction data only.

use frost_core::{keys::KeyPackage, Ciphersuite};
use ledger_device_sdk::{
    ecc::{edwards::Ed25519, ECPrivateKey},
    io::{Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
    random::LedgerRng,
};
use zeroize::Zeroizing;
use zigs_ledger::{
    attempt::Record,
    dkg_box::Suite,
    frost_dkg::{Orchard, Solana},
    frost_signing::{
        commitment_message, AuthenticatedProposal, OrchardAttempt, SignedCommitments, SolanaAttempt,
    },
    proposal::{ProposalScope, TrustedReview},
    roster::Roster,
    solana_private::PublicCrypto,
    test_signing,
};

use crate::{
    ledger_attempt::TestJournal,
    ledger_dkg_crypto::LedgerViewingCrypto,
    ledger_public_crypto::LedgerPublicCrypto,
    ledger_roster::TestIdentityVerifier,
    ledger_test_store::{self, signing_wallet, SavedSigner, Status},
};

const REFUSED: Reply = Reply(0x6982);
const FAILED: Reply = Reply(0x6f00);

enum Nonces {
    Zcash(OrchardAttempt),
    Solana(SolanaAttempt),
}

pub struct Active {
    nonces: Nonces,
    journal: TestJournal,
    identity: ECPrivateKey<32, 'E'>,
    scope_hash: [u8; 32],
    generation: u64,
    seat: u8,
    peer: u8,
    commitment: [u8; 69],
}

struct Request {
    suite: Suite,
    peer: u8,
    generation: u64,
    signature: [u8; 64],
}

impl Request {
    fn parse(bytes: &[u8]) -> Result<Self, ()> {
        Ok(Self {
            suite: suite(bytes[0])?,
            peer: bytes[1],
            generation: u64::from_be_bytes(bytes[2..10].try_into().map_err(|_| ())?),
            signature: bytes[10..].try_into().map_err(|_| ())?,
        })
    }
}

fn suite(value: u8) -> Result<Suite, ()> {
    match value {
        1 => Ok(Suite::Zcash),
        2 => Ok(Suite::Solana),
        _ => Err(()),
    }
}

fn signing_status(selected: Suite) -> Result<[u8; 41], ()> {
    let Status::Present(wallet_hash) = ledger_test_store::status() else {
        return Err(());
    };
    let journal = TestJournal::resume(selected, wallet_hash).map_err(|_| ())?;
    let record = Record::read(&journal).map_err(|_| ())?;
    let mut result = [0; 41];
    result[..32].copy_from_slice(&wallet_hash);
    result[32..40].copy_from_slice(&record.generation.to_be_bytes());
    result[40] = record.status as u8;
    Ok(result)
}

pub fn status(command: Command) {
    match suite(command.get_data()[0]).and_then(signing_status) {
        Ok(result) => {
            let _ = command.reply(&result, StatusWords::Ok);
        }
        Err(()) => {
            let _ = command.reply(&[], REFUSED);
        }
    }
}

fn digest(parts: &[&[u8]]) -> Result<[u8; 32], ()> {
    LedgerPublicCrypto.sha256(parts).map_err(|_| ())
}

fn sign(identity: &ECPrivateKey<32, 'E'>, bytes: &[u8]) -> Result<[u8; 64], ()> {
    let (signature, length) = identity.sign(bytes).map_err(|_| ())?;
    (length == 64).then_some(signature).ok_or(())
}

#[inline(never)]
fn verify_zcash_receiving_scope(wallet: &SavedSigner, group: &[u8]) -> Result<(), ()> {
    zigs_ledger::zcash_review::restore_viewing_key(
        group.try_into().map_err(|_| ())?,
        *wallet.viewing_seed,
        &wallet.addresses_hash,
        &LedgerViewingCrypto,
    )
    .map_err(|_| ())?;
    Ok(())
}

#[inline(never)]
fn open<C: Ciphersuite>(
    wallet: &SavedSigner,
    request: &Request,
    authorize: &mut dyn FnMut(u8) -> bool,
    start: impl FnOnce(
        &AuthenticatedProposal<'_>,
        &KeyPackage<C>,
        &[u8; 32],
        &mut TestJournal,
    ) -> Result<Nonces, ()>,
) -> Result<Option<(Active, [u8; 165])>, ()> {
    let roster = Roster::decode(&wallet.roster).map_err(|_| ())?;
    let own = roster
        .seats()
        .find(|member| member.hardware)
        .ok_or(())?
        .number;
    let software = roster
        .seats()
        .any(|member| !member.hardware && member.number == request.peer);
    if !software {
        return Err(());
    }
    let mut pair = [own, request.peer];
    pair.sort_unstable();
    let key =
        Zeroizing::new(KeyPackage::<C>::deserialize(wallet.key_package.as_ref()).map_err(|_| ())?);
    let group_bytes = key.verifying_key().serialize().map_err(|_| ())?;
    let group = digest(&[&group_bytes])?;
    let roster_hash = digest(&[roster.encoded()])?;
    let transaction =
        test_signing::scope_digest(&LedgerPublicCrypto, request.suite).map_err(|_| ())?;
    let bytes = test_signing::scope(
        &LedgerPublicCrypto,
        request.suite,
        pair,
        request.generation,
        [&roster_hash, &group, &transaction],
    )
    .map_err(|_| ())?;
    let scope = ProposalScope::decode(&bytes).map_err(|_| ())?;
    let review = TrustedReview {
        roster_hash: &roster_hash,
        group_key_hash: &group,
        transaction_digest: &transaction,
        path: scope.path,
        local_seat: own,
    };
    let proposal = AuthenticatedProposal::authenticate_fixed_test(
        &scope,
        review,
        &roster,
        request.generation,
        (request.peer, &request.signature),
        &TestIdentityVerifier,
        &LedgerPublicCrypto,
    )
    .map_err(|_| ())?;
    let mut journal = TestJournal::resume(request.suite, wallet.wallet_hash).map_err(|_| ())?;
    let previous = Record::read(&journal).map_err(|_| ())?;
    if previous.generation.checked_add(1) != Some(request.generation) {
        return Err(());
    }
    if request.suite == Suite::Zcash {
        verify_zcash_receiving_scope(wallet, &group_bytes)?;
    }
    if !authorize(own) {
        return Ok(None);
    }
    let nonces = start(&proposal, &key, &transaction, &mut journal)?;
    let commitments = match &nonces {
        Nonces::Zcash(attempt) => attempt.commitments(),
        Nonces::Solana(attempt) => attempt.commitments(),
    }
    .map_err(|_| ())?;
    let [commitment] = commitments.as_slice() else {
        return Err(());
    };
    let scope_hash = digest(&[scope.encoded()])?;
    let identity = Ed25519::from(wallet.identity.as_ref());
    let record =
        commitment_message(&scope_hash, own, request.generation, &commitments).map_err(|_| ())?;
    let signature = sign(&identity, &record)?;
    let mut result = [0; 165];
    result[..32].copy_from_slice(&scope_hash);
    result[32..101].copy_from_slice(commitment);
    result[101..].copy_from_slice(&signature);
    Ok(Some((
        Active {
            nonces,
            journal,
            identity,
            scope_hash,
            seat: own,
            peer: request.peer,
            generation: request.generation,
            commitment: *commitment,
        },
        result,
    )))
}

fn open_zcash(
    proposal: &AuthenticatedProposal<'_>,
    key: &KeyPackage<Orchard>,
    _: &[u8; 32],
    journal: &mut TestJournal,
) -> Result<Nonces, ()> {
    OrchardAttempt::start_fixed_test(proposal, key, &LedgerPublicCrypto, journal, &mut LedgerRng)
        .map(Nonces::Zcash)
        .map_err(|_| ())
}

fn open_solana(
    proposal: &AuthenticatedProposal<'_>,
    key: &KeyPackage<Solana>,
    _: &[u8; 32],
    journal: &mut TestJournal,
) -> Result<Nonces, ()> {
    SolanaAttempt::start(
        proposal,
        key,
        test_signing::SOLANA_TEST_MESSAGE,
        &LedgerPublicCrypto,
        journal,
        &mut LedgerRng,
    )
    .map(Nonces::Solana)
    .map_err(|_| ())
}

#[inline(never)]
pub fn begin(command: Command, home: &mut NbglHomeAndSettings, active: &mut Option<Active>) {
    *active = None;
    let Ok(request) = Request::parse(command.get_data()) else {
        let _ = command.reply(&[], REFUSED);
        return;
    };
    let Ok(wallet) = signing_wallet(request.suite) else {
        let _ = command.reply(&[], REFUSED);
        return;
    };
    let comm = command.into_comm();
    let mut shown = false;
    let mut authorize = |own| {
        shown = true;
        let network = match request.suite {
            Suite::Zcash => "Zcash Testnet",
            Suite::Solana => "Solana Devnet",
        };
        let mut label = *b"Device 0 + software 0";
        label[7] += own;
        label[20] += request.peer;
        let pair = core::str::from_utf8(&label).unwrap_or("Two test seats");
        NbglReview::new()
            .titles("Run signing test?", "Uses fixed test data.", "Run test")
            .show(
                comm,
                &[
                    Field {
                        name: "Test network",
                        value: network,
                    },
                    Field {
                        name: "Signing pair",
                        value: pair,
                    },
                ],
            )
    };
    let result = match request.suite {
        Suite::Zcash => open(&wallet, &request, &mut authorize, open_zcash),
        Suite::Solana => open(&wallet, &request, &mut authorize, open_solana),
    };
    match result {
        Ok(Some((session, result))) => {
            if comm.send(&result, StatusWords::Ok).is_ok() {
                *active = Some(session);
            }
        }
        Ok(None) => {
            let _ = comm.send(&[], StatusWords::UserCancelled);
        }
        Err(()) => {
            let _ = comm.send(&[], if shown { FAILED } else { REFUSED });
        }
    }
    if shown {
        home.show_and_return();
    }
}

impl Active {
    #[inline(never)]
    fn finish(mut self, bytes: &[u8]) -> Result<[u8; 96], ()> {
        let generation = u64::from_be_bytes(bytes[..8].try_into().map_err(|_| ())?);
        let commitments = [bytes[8..77].try_into().map_err(|_| ())?];
        let peer = SignedCommitments {
            seat: self.peer,
            generation,
            items: &commitments,
            signature: bytes[77..].try_into().map_err(|_| ())?,
        };
        let shares = match self.nonces {
            Nonces::Zcash(attempt) => {
                attempt.finish(&mut self.journal, peer, &TestIdentityVerifier)
            }
            Nonces::Solana(attempt) => {
                attempt.finish(&mut self.journal, peer, &TestIdentityVerifier)
            }
        }
        .map_err(|_| ())?;
        let [share] = shares.as_slice() else {
            return Err(());
        };
        let mut pair = [self.commitment, commitments[0]];
        if self.seat > self.peer {
            pair.swap(0, 1);
        }
        let message =
            test_signing::share_message(&self.scope_hash, self.seat, self.generation, &pair, share);
        let signature = sign(&self.identity, &message)?;
        let mut result = [0; 96];
        result[..32].copy_from_slice(share);
        result[32..].copy_from_slice(&signature);
        Ok(result)
    }
}

pub fn finish(command: Command, active: &mut Option<Active>) {
    let result = active
        .take()
        .ok_or(())
        .and_then(|state| state.finish(command.get_data()));
    match result {
        Ok(result) => {
            let _ = command.reply(&result, StatusWords::Ok);
        }
        Err(()) => {
            let _ = command.reply(&[], REFUSED);
        }
    }
}
