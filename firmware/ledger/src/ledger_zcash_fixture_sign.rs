//! Review and sign the synthetic Ironwood note held by the saved disposable test wallet.

use alloc::boxed::Box;
use frost_core::keys::KeyPackage;
use ledger_device_sdk::{
    ecc::{edwards::Ed25519, ECPrivateKey},
    io::{Command, Reply, StatusWords},
    nbgl::NbglHomeAndSettings,
    random::LedgerRng,
};
use orchard::keys::FullViewingKey;
use zeroize::Zeroizing;
use zigs_ledger::{
    attempt::Record,
    dkg_box::Suite,
    frost_dkg::Orchard,
    frost_signing::{
        commitment_message, payment_share_message, AuthenticatedProposal, OrchardAttempt,
        SignedCommitments,
    },
    proposal::{Path, ProposalScope, TrustedReview, PROPOSAL_SCOPE_SIZE},
    review_stream::VerifiedUpload,
    roster::Roster,
    solana_private::PublicCrypto,
    zcash_review::{restore_viewing_key, Review},
    zcash_review_compact::prepare_synthetic,
};

use crate::{
    ledger_attempt::TestJournal,
    ledger_dkg_crypto::LedgerViewingCrypto,
    ledger_public_crypto::LedgerPublicCrypto,
    ledger_roster::TestIdentityVerifier,
    ledger_test_store::{signing_wallet, SavedSigner},
    ledger_zcash_review::confirm_review,
};

const REFUSED: Reply = Reply(0x6982);
const REQUEST_PREFIX: usize = PROPOSAL_SCOPE_SIZE + 1 + 8 + 64;

struct Request<'a> {
    scope: ProposalScope<'a>,
    author: u8,
    generation: u64,
    signature: &'a [u8; 64],
}

impl<'a> Request<'a> {
    fn parse(prefix: &'a [u8; REQUEST_PREFIX]) -> Result<Self, ()> {
        let scope = ProposalScope::decode(&prefix[..PROPOSAL_SCOPE_SIZE]).map_err(|_| ())?;
        if scope.path != Path::ShieldedZcash {
            return Err(());
        }
        let author = prefix[PROPOSAL_SCOPE_SIZE];
        let generation = u64::from_be_bytes(
            prefix[PROPOSAL_SCOPE_SIZE + 1..PROPOSAL_SCOPE_SIZE + 9]
                .try_into()
                .map_err(|_| ())?,
        );
        let signature = prefix[PROPOSAL_SCOPE_SIZE + 9..]
            .try_into()
            .map_err(|_| ())?;
        Ok(Self {
            scope,
            author,
            generation,
            signature,
        })
    }
}

pub type Session = Option<Box<Active>>;

pub struct Active {
    attempt: OrchardAttempt,
    journal: TestJournal,
    identity: ECPrivateKey<32, 'E'>,
    scope_hash: [u8; 32],
    generation: u64,
    seat: u8,
    peer: u8,
    commitment: [u8; 69],
}

fn attest(identity: &ECPrivateKey<32, 'E'>, bytes: &[u8]) -> Result<[u8; 64], ()> {
    let (signature, length) = identity.sign(bytes).map_err(|_| ())?;
    (length == 64).then_some(signature).ok_or(())
}

#[inline(never)]
fn fixture_wallet(wallet: &SavedSigner) -> Result<([u8; 32], FullViewingKey), ()> {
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
fn inspect_upload(transfer: VerifiedUpload, wallet: &SavedSigner) -> Result<([u8; 32], Review), ()> {
    let (group, fvk) = fixture_wallet(wallet)?;
    let (_, projection) = transfer
        .bytes()
        .split_at_checked(REQUEST_PREFIX)
        .ok_or(())?;
    let prepared = prepare_synthetic(projection, &fvk).map_err(|_| ())?;
    drop(transfer);
    let payment = prepared.finish(&fvk).map_err(|_| ())?;
    Ok((group, payment))
}

#[inline(never)]
fn saved_zcash_signer() -> Result<Box<SavedSigner>, ()> {
    Ok(Box::new(signing_wallet(Suite::Zcash)?))
}

#[inline(never)]
fn open(
    transfer: VerifiedUpload,
    authorize: &mut dyn FnMut(&Review, u8, u8) -> bool,
) -> Result<Option<(Box<Active>, [u8; 165])>, ()> {
    let crypto = LedgerPublicCrypto;
    let (prefix, _) = transfer
        .bytes()
        .split_at_checked(REQUEST_PREFIX)
        .ok_or(())?;
    let prefix = prefix.try_into().map_err(|_| ())?;
    let request = Request::parse(&prefix)?;
    let wallet = saved_zcash_signer()?;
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
    // Check the author's proof before doing expensive note reconstruction.
    request
        .scope
        .verify_payment_author(
            &roster,
            request.generation,
            (request.author, request.signature),
            &TestIdentityVerifier,
        )
        .map_err(|_| ())?;
    let (group, payment) = inspect_upload(transfer, &wallet)?;
    if payment.spends.len() != 1 {
        return Err(());
    }
    let review = TrustedReview {
        roster_hash: &crypto.sha256(&[roster.encoded()]).map_err(|_| ())?,
        group_key_hash: &crypto.sha256(&[&group]).map_err(|_| ())?,
        transaction_digest: &payment.sighash,
        path: Path::ShieldedZcash,
        local_seat: seat,
    };
    let proposal = AuthenticatedProposal::authenticate(
        &request.scope,
        review,
        &roster,
        request.generation,
        (request.author, request.signature),
        &TestIdentityVerifier,
    )
    .map_err(|_| ())?;
    let journal = TestJournal::resume(Suite::Zcash, wallet.wallet_hash).map_err(|_| ())?;
    let current = Record::read(&journal).map_err(|_| ())?;
    if current.generation.checked_add(1) != Some(request.generation) {
        return Err(());
    }
    if !authorize(&payment, seat, peer) {
        return Ok(None);
    }
    commit_review(
        &proposal,
        wallet.key_package.as_ref(),
        &payment,
        journal,
        wallet.identity.as_ref(),
        (seat, peer, request.generation),
        &request.scope,
    )
    .map(Some)
}

#[inline(never)]
fn commit_review(
    proposal: &AuthenticatedProposal<'_>,
    key_bytes: &[u8],
    payment: &Review,
    mut journal: TestJournal,
    identity: &[u8],
    (seat, peer, generation): (u8, u8, u64),
    scope: &ProposalScope<'_>,
) -> Result<(Box<Active>, [u8; 165]), ()> {
    let key = Zeroizing::new(KeyPackage::<Orchard>::deserialize(key_bytes).map_err(|_| ())?);
    let crypto = LedgerPublicCrypto;
    let attempt = OrchardAttempt::start(
        proposal,
        &key,
        payment,
        &crypto,
        &mut journal,
        &mut LedgerRng,
    )
    .map_err(|_| ())?;
    let [commitment] = attempt
        .commitments()
        .map_err(|_| ())?
        .try_into()
        .map_err(|_| ())?;
    let scope_hash = crypto.sha256(&[scope.encoded()]).map_err(|_| ())?;
    let identity = Ed25519::from(identity);
    let record =
        commitment_message(&scope_hash, seat, generation, &[commitment]).map_err(|_| ())?;
    let mut reply = [0; 165];
    reply[..32].copy_from_slice(&scope_hash);
    reply[32..101].copy_from_slice(&commitment);
    reply[101..].copy_from_slice(&attest(&identity, &record)?);
    let active = Box::new(Active {
        attempt,
        journal,
        identity,
        scope_hash,
        generation,
        seat,
        peer,
        commitment,
    });
    Ok((active, reply))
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
    let result = open(transfer, &mut |review, seat, peer| {
        shown = true;
        confirm_review(
            comm,
            review,
            [
                "Review simulated Zcash",
                "Uses an artificial test note.",
                "Confirm rehearsal",
            ],
            Some((seat, peer)),
        )
    });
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
    fn finish(mut self, bytes: &[u8]) -> Result<[u8; 96], ()> {
        let generation = u64::from_be_bytes(bytes[..8].try_into().map_err(|_| ())?);
        let commitments = [bytes[8..77].try_into().map_err(|_| ())?];
        let peer = SignedCommitments {
            seat: self.peer,
            generation,
            items: &commitments,
            signature: bytes[77..].try_into().map_err(|_| ())?,
        };
        let shares = self
            .attempt
            .finish(&mut self.journal, peer, &TestIdentityVerifier)
            .map_err(|_| ())?;
        let [share] = shares.as_slice() else {
            return Err(());
        };
        let own = [self.commitment];
        let mut pair = [
            (self.seat, own.as_slice()),
            (self.peer, commitments.as_slice()),
        ];
        pair.sort_unstable_by_key(|item| item.0);
        let record =
            payment_share_message(&self.scope_hash, self.seat, self.generation, pair, &shares)
                .map_err(|_| ())?;
        let mut response = [0; 96];
        response[..32].copy_from_slice(share);
        response[32..].copy_from_slice(&attest(&self.identity, &record)?);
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
