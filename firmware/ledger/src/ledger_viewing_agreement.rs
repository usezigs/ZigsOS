use ledger_device_sdk::{ecc::Secret, random};
use zeroize::Zeroizing;
use zigs_ledger::{
    chain_receipt::ChainReceipt,
    dkg_box::{Scope, Suite},
    dkg_records::{Contribution, VerifyIdentity, VIEW_COMMITMENT_BYTES, VIEW_REVEAL_BYTES},
    viewing_seed::{addresses_hash, ViewingContext},
};

use super::{index, others, packet, peer_key, Box, Roster, Step, TestCeremony, Vec};
use crate::{
    ledger_dkg_crypto::{peer, LedgerViewingCrypto},
    ledger_public_crypto::LedgerPublicCrypto,
    ledger_roster::TestIdentityVerifier,
    ledger_test_store::{PreparedChain, KEY_PACKAGE_BYTES},
};

type Sealed = [u8; VIEW_REVEAL_BYTES + 64];

pub(super) struct Group {
    pub(super) group: [u8; 32],
    pub(super) public_package_hash: [u8; 32],
    pub(super) dkg_transcript: [u8; 32],
    pub(super) key_package: Zeroizing<[u8; KEY_PACKAGE_BYTES]>,
}

pub(super) struct Commitments {
    group: Group,
    local: Secret<32>,
    rows: [Option<[u8; 32]>; 3],
}

pub(super) struct Reveals {
    group: Group,
    transcript: [u8; 32],
    commitments: [[u8; 32]; 3],
    secrets: [Option<Secret<32>>; 3],
    outgoing: [(u8, Sealed); 2],
}

fn context<'a>(
    flow: &'a TestCeremony,
    roster: &'a Roster<'a>,
    group: &'a Group,
) -> Result<ViewingContext<'a>, ()> {
    Ok(ViewingContext {
        suite: flow.suite,
        roster_hash: &flow.roster_hash,
        ceremony_id: roster.ceremonies()[flow.suite as usize - 1]
            .try_into()
            .map_err(|_| ())?,
        dkg_transcript: &group.dkg_transcript,
    })
}

#[inline(never)]
pub(super) fn begin(flow: &TestCeremony, group: Group) -> Result<(Step, Vec<u8>), ()> {
    let seat = flow.candidate.request.seat();
    let mut local = Secret::new();
    random::rand_bytes(local.as_mut());
    let roster = flow.roster()?;
    let context = context(flow, &roster, &group)?;
    let commit = context
        .commitment(
            &LedgerViewingCrypto,
            seat,
            local.as_ref().try_into().map_err(|_| ())?,
        )
        .map_err(|_| ())?;
    let record =
        flow.ceremony(&roster)
            .encode_view_commitment(seat, &group.dkg_transcript, &commit);
    let signature = flow.candidate.sign_record(&record)?;
    let mut rows = [None; 3];
    rows[index(seat)?] = Some(commit);
    let response = [commit.as_slice(), signature.as_slice()].concat();
    Ok((
        Step::ViewCommits(Box::new(Commitments { group, local, rows })),
        response,
    ))
}

#[inline(never)]
pub(super) fn commitment(
    flow: &TestCeremony,
    mut round: Box<Commitments>,
    wire: &[u8],
) -> Result<(Step, Vec<u8>), ()> {
    let (sender, commit, sig) = packet::<VIEW_COMMITMENT_BYTES>(wire)?;
    let slot = &mut round.rows[index(sender)?];
    if slot.is_some() || *commit == [0; 32] {
        return Err(());
    }
    let roster = flow.roster()?;
    let ceremony = flow.ceremony(&roster);
    let bytes = ceremony.encode_view_commitment(sender, &round.group.dkg_transcript, commit);
    ceremony
        .verify_view_commitment(
            sender,
            &round.group.dkg_transcript,
            &bytes,
            sig,
            &TestIdentityVerifier,
        )
        .map_err(|_| ())?;
    *slot = Some(*commit);
    if round.rows.iter().any(Option::is_none) {
        return Ok((Step::ViewCommits(round), [0].into()));
    }
    seal_reveals(flow, &roster, *round)
}

fn view_scope(
    flow: &TestCeremony,
    roster: &Roster<'_>,
    sender: u8,
    recipient: u8,
    transcript: &[u8; 32],
) -> Result<Scope, ()> {
    let mut scope = flow.scope(roster, sender, recipient, transcript)?;
    scope.sequence = 3;
    Ok(scope)
}

fn seal_reveals(
    flow: &TestCeremony,
    roster: &Roster<'_>,
    round: Commitments,
) -> Result<(Step, Vec<u8>), ()> {
    let [a, b, c] = round.rows;
    let commitments = [a.ok_or(())?, b.ok_or(())?, c.ok_or(())?];
    let transcript = context(flow, roster, &round.group)?
        .transcript(&LedgerViewingCrypto, &commitments)
        .map_err(|_| ())?;
    let sender = flow.candidate.request.seat();
    let [first, second] = others(sender);
    let seal = |recipient: u8| -> Result<(u8, Sealed), ()> {
        let scope = view_scope(flow, roster, sender, recipient, &transcript)?;
        let mut plain = Secret::<32>::new();
        plain.as_mut().copy_from_slice(round.local.as_ref());
        let sealed = peer::wrap::<32, VIEW_REVEAL_BYTES>(
            &scope,
            flow.candidate.peer_key(flow.suite),
            peer_key(roster, flow.suite, recipient)?,
            plain.as_mut().try_into().map_err(|_| ())?,
        )?;
        let route = Contribution {
            sender,
            recipient,
            transcript: &transcript,
        };
        let record = flow.ceremony(roster).encode_view_reveal(&route, &sealed);
        let signature = flow.candidate.sign_record(&record)?;
        let mut result = [0; VIEW_REVEAL_BYTES + 64];
        result[..VIEW_REVEAL_BYTES].copy_from_slice(&sealed);
        result[VIEW_REVEAL_BYTES..].copy_from_slice(&signature);
        Ok((recipient, result))
    };
    let outgoing = [seal(first)?, seal(second)?];
    let mut secrets = [None, None, None];
    secrets[index(sender)?] = Some(round.local);
    let view = Reveals {
        group: round.group,
        transcript,
        commitments,
        secrets,
        outgoing,
    };
    Ok((Step::ViewReveals(Box::new(view)), [1].into()))
}

pub(super) fn read(round: Box<Reveals>, payload: &[u8]) -> Result<(Step, Vec<u8>), ()> {
    let [seat] = payload else {
        return Err(());
    };
    let (_, reply) = round
        .outgoing
        .iter()
        .find(|(recipient, _)| recipient == seat)
        .ok_or(())?;
    let response = reply.to_vec();
    Ok((Step::ViewReveals(round), response))
}

#[inline(never)]
pub(super) fn reveal(
    flow: &TestCeremony,
    mut view: Box<Reveals>,
    wire: &[u8],
) -> Result<(Step, Vec<u8>), ()> {
    let (sender, encrypted, signature) = packet::<VIEW_REVEAL_BYTES>(wire)?;
    let position = index(sender)?;
    if view.secrets[position].is_some() {
        return Err(());
    }
    let recipient = flow.candidate.request.seat();
    let roster = flow.roster()?;
    let ceremony = flow.ceremony(&roster);
    let route = Contribution {
        sender,
        recipient,
        transcript: &view.transcript,
    };
    let bytes = ceremony.encode_view_reveal(&route, encrypted);
    ceremony
        .verify_view_reveal(&route, &bytes, signature, &TestIdentityVerifier)
        .map_err(|_| ())?;
    let scope = view_scope(flow, &roster, sender, recipient, &view.transcript)?;
    let secret = peer::unwrap::<32, VIEW_REVEAL_BYTES>(
        &scope,
        flow.candidate.peer_key(flow.suite),
        peer_key(&roster, flow.suite, sender)?,
        encrypted,
    )?;
    let commit = context(flow, &roster, &view.group)?
        .commitment(
            &LedgerViewingCrypto,
            sender,
            secret.as_ref().try_into().map_err(|_| ())?,
        )
        .map_err(|_| ())?;
    if commit != view.commitments[position] {
        return Err(());
    }
    view.secrets[position] = Some(secret);
    Ok((Step::ViewReveals(view), Vec::new()))
}

#[inline(never)]
pub(super) fn finish(flow: &mut TestCeremony, view: Reveals) -> Result<(Step, Vec<u8>), ()> {
    let roster = flow.roster()?;
    let [a, b, c] = view.secrets;
    let one = a.ok_or(())?;
    let two = b.ok_or(())?;
    let three = c.ok_or(())?;
    let secrets = [
        one.as_ref().try_into().map_err(|_| ())?,
        two.as_ref().try_into().map_err(|_| ())?,
        three.as_ref().try_into().map_err(|_| ())?,
    ];
    let seed = context(flow, &roster, &view.group)?
        .seed(&LedgerViewingCrypto, &view.commitments, &secrets)
        .map_err(|_| ())?;
    let digest = match flow.suite {
        Suite::Zcash => {
            let (_, shielded) =
                zigs_ledger::zcash_review::receiving_address(view.group.group, *seed)
                    .map_err(|_| ())?;
            addresses_hash(&LedgerViewingCrypto, flow.suite, &[&shielded]).map_err(|_| ())?
        }
        Suite::Solana => {
            let addresses = zigs_ledger::solana_receiving::derive(
                &LedgerPublicCrypto,
                &view.group.group,
                &seed,
            )
            .map_err(|_| ())?;
            addresses_hash(
                &LedgerViewingCrypto,
                flow.suite,
                &[&addresses.public, &addresses.shielded],
            )
            .map_err(|_| ())?
        }
    };
    let receipt = ChainReceipt {
        roster_hash: &flow.roster_hash,
        suite: flow.suite,
        package_hash: &view.group.public_package_hash,
        addresses_hash: &digest,
        seat: flow.candidate.request.seat(),
    };
    let signature = flow.candidate.sign_record(&receipt.encoded())?;
    let metadata = PreparedChain {
        public_package_hash: view.group.public_package_hash,
        address_hash: digest,
        key_package: view.group.key_package,
        viewing_seed: seed,
    };
    Ok((
        Step::ViewReceipts(Box::new(metadata)),
        [digest.as_slice(), signature.as_slice()].concat(),
    ))
}

pub(super) fn confirm_receipts(
    flow: &mut TestCeremony,
    prepared: PreparedChain,
    signatures: &[u8],
) -> Result<(Step, Vec<u8>), ()> {
    let signatures: &[u8; 3 * 64] = signatures.try_into().map_err(|_| ())?;
    let roster = flow.roster()?;
    for (seat, signed) in roster.seats().zip(signatures.chunks_exact(64)) {
        let receipt = ChainReceipt {
            roster_hash: &flow.roster_hash,
            suite: flow.suite,
            package_hash: &prepared.public_package_hash,
            addresses_hash: &prepared.address_hash,
            seat: seat.number,
        };
        let signature = signed.try_into().map_err(|_| ())?;
        if !TestIdentityVerifier.verify(seat.identity, &receipt.encoded(), signature) {
            return Err(());
        }
    }
    flow.prepared[flow.suite as usize - 1] = Some(prepared);
    Ok((flow.next_chain(), Vec::new()))
}
