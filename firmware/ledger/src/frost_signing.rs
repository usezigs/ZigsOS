//! Reference signing state. Device code must authenticate the proposal and obtain on-screen
//! approval before opening an attempt.
extern crate alloc;

use alloc::{collections::BTreeMap, vec::Vec};
use frost_core::{
    keys::KeyPackage,
    round1::{self, SigningCommitments, SigningNonces},
    round2::SignatureShare,
    Ciphersuite, Identifier, SigningPackage,
};
use rand_core::{CryptoRng, RngCore};
use zeroize::Zeroizing;

use crate::{
    attempt::{Attempt, AttemptError, Journal},
    dkg_records::VerifyIdentity,
    frost_dkg::Solana,
    proposal::{Path, ProposalScope, TrustedReview},
    roster::Roster,
    solana_private::PublicCrypto,
};

const DOMAIN: &[u8] = b"Zigs_HardwareFrostRound_v1\0";
const COMMITMENT_BYTES: usize = 69;
const SIGNATURE_BYTES: usize = 32;
const MAX_ACTIONS: usize = 4;
const MAX_MESSAGE: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Scope,
    Package,
    Journal(AttemptError),
    Authentication,
    Signing,
}

impl From<AttemptError> for Refusal {
    fn from(error: AttemptError) -> Self {
        Self::Journal(error)
    }
}

pub struct AuthenticatedProposal<'a> {
    scope: &'a ProposalScope<'a>,
    review: TrustedReview<'a>,
    roster: &'a Roster<'a>,
    generation: u64,
}

impl<'a> AuthenticatedProposal<'a> {
    pub fn authenticate(
        scope: &'a ProposalScope<'a>,
        review: TrustedReview<'a>,
        roster: &'a Roster<'a>,
        generation: u64,
        author: (u8, &[u8; 64]),
        verifier: &impl VerifyIdentity,
    ) -> Result<Self, Refusal> {
        scope
            .verify_payment_author(roster, generation, author, verifier)
            .map_err(|_| Refusal::Authentication)?;
        Self::reviewed(scope, review, roster, generation)
    }

    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    pub fn authenticate_fixed_test(
        scope: &'a ProposalScope<'a>,
        review: TrustedReview<'a>,
        roster: &'a Roster<'a>,
        generation: u64,
        author: (u8, &[u8; 64]),
        verifier: &impl VerifyIdentity,
        crypto: &impl PublicCrypto,
    ) -> Result<Self, Refusal> {
        let suite = match scope.path {
            Path::ShieldedZcash => crate::dkg_box::Suite::Zcash,
            Path::PublicSolana => crate::dkg_box::Suite::Solana,
            _ => return Err(Refusal::Scope),
        };
        let digest =
            crate::test_signing::scope_digest(crypto, suite).map_err(|_| Refusal::Scope)?;
        if roster.wallet_id() != &[0x42; 10] || review.transaction_digest != &digest {
            return Err(Refusal::Scope);
        }
        scope
            .verify_fixed_test_author(roster, author, verifier)
            .map_err(|_| Refusal::Authentication)?;
        Self::reviewed(scope, review, roster, generation)
    }

    fn reviewed(
        scope: &'a ProposalScope<'a>,
        review: TrustedReview<'a>,
        roster: &'a Roster<'a>,
        generation: u64,
    ) -> Result<Self, Refusal> {
        scope.verify_review(&review).map_err(|_| Refusal::Scope)?;
        Ok(Self {
            scope,
            review,
            roster,
            generation,
        })
    }
}

pub struct SignedCommitments<'a> {
    pub seat: u8,
    pub generation: u64,
    pub items: &'a [[u8; COMMITMENT_BYTES]],
    pub signature: &'a [u8; 64],
}

fn round_message(kind: u8, seat: u8, generation: u64, scope_hash: &[u8; 32]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(DOMAIN);
    bytes.extend_from_slice(scope_hash);
    bytes.extend_from_slice(&[kind, seat]);
    bytes.extend_from_slice(&generation.to_be_bytes());
    bytes
}

/// The order of commitments is the verified action order. Solana has exactly one item.
pub fn commitment_message(
    scope_hash: &[u8; 32],
    seat: u8,
    generation: u64,
    commitments: &[[u8; COMMITMENT_BYTES]],
) -> Result<Vec<u8>, Refusal> {
    if !(1..=MAX_ACTIONS).contains(&commitments.len()) || generation == 0 {
        return Err(Refusal::Scope);
    }
    let mut bytes = round_message(1, seat, generation, scope_hash);
    bytes.push(commitments.len() as u8);
    for commitments in commitments {
        bytes.extend_from_slice(commitments);
    }
    Ok(bytes)
}

/// A payment share record covers the full two-seat signing package in action order.
pub fn payment_share_message(
    scope_hash: &[u8; 32],
    seat: u8,
    generation: u64,
    commitments: [(u8, &[[u8; COMMITMENT_BYTES]]); 2],
    shares: &[[u8; SIGNATURE_BYTES]],
) -> Result<Vec<u8>, Refusal> {
    let [(first, left), (second, right)] = commitments;
    let count = shares.len();
    if !(1..=MAX_ACTIONS).contains(&count)
        || generation == 0
        || first < 1
        || first >= second
        || second > 3
        || ![first, second].contains(&seat)
        || left.len() != count
        || right.len() != count
    {
        return Err(Refusal::Scope);
    }
    let mut bytes = round_message(2, seat, generation, scope_hash);
    bytes.push(count as u8);
    for (member, items) in commitments {
        bytes.push(member);
        for item in items {
            bytes.extend_from_slice(item);
        }
    }
    for share in shares {
        bytes.extend_from_slice(share);
    }
    Ok(bytes)
}

struct Session<C: Ciphersuite> {
    scope_hash: [u8; 32],
    local_seat: u8,
    peer_seat: u8,
    peer_identity: [u8; 32],
    key: Zeroizing<KeyPackage<C>>,
    ticket: Attempt,
    message: Zeroizing<Vec<u8>>,
    nonces: Vec<Zeroizing<SigningNonces<C>>>,
}

#[inline(never)]
fn verify_peer_commitments(
    scope_hash: &[u8; 32],
    peer_seat: u8,
    expected_generation: u64,
    expected_len: usize,
    peer_identity: &[u8; 32],
    peer: &SignedCommitments<'_>,
    crypto: &impl VerifyIdentity,
) -> Result<(), Refusal> {
    if peer.seat != peer_seat
        || peer.generation != expected_generation
        || peer.items.len() != expected_len
    {
        return Err(Refusal::Scope);
    }
    let bytes = commitment_message(scope_hash, peer.seat, peer.generation, peer.items)?;
    if !crypto.verify(peer_identity, &bytes, peer.signature) {
        return Err(Refusal::Authentication);
    }
    Ok(())
}

impl<C: Ciphersuite> Session<C> {
    fn start<R: CryptoRng + RngCore>(
        proposal: &AuthenticatedProposal<'_>,
        key: &KeyPackage<C>,
        message: &[u8],
        actions: usize,
        crypto: &impl PublicCrypto,
        journal: &mut impl Journal,
        rng: &mut R,
    ) -> Result<Self, Refusal> {
        let local_seat = proposal.review.local_seat;
        let local_id = Identifier::try_from(u16::from(local_seat)).map_err(|_| Refusal::Scope)?;
        if *key.identifier() != local_id || *key.min_signers() != 2 {
            return Err(Refusal::Scope);
        }
        let peer_seat = proposal
            .scope
            .selected_pair()
            .into_iter()
            .find(|seat| *seat != local_seat)
            .ok_or(Refusal::Scope)?;
        let group = key
            .verifying_key()
            .serialize()
            .map_err(|_| Refusal::Scope)?;
        let group_hash = crypto.sha256(&[&group]).map_err(|_| Refusal::Scope)?;
        let roster_hash = crypto
            .sha256(&[proposal.roster.encoded()])
            .map_err(|_| Refusal::Scope)?;
        if &group_hash != proposal.review.group_key_hash
            || &roster_hash != proposal.review.roster_hash
        {
            return Err(Refusal::Scope);
        }
        let peer_identity = proposal
            .roster
            .seats()
            .find(|member| member.number == peer_seat)
            .ok_or(Refusal::Scope)?
            .identity
            .try_into()
            .map_err(|_| Refusal::Scope)?;
        let scope_hash = crypto
            .sha256(&[proposal.scope.encoded()])
            .map_err(|_| Refusal::Scope)?;
        let ticket = Attempt::begin(journal, proposal.generation, scope_hash)?;
        let mut nonces = Vec::with_capacity(actions);
        for _ in 0..actions {
            let (secret, _) = round1::commit(key.signing_share(), rng);
            nonces.push(Zeroizing::new(secret));
        }
        Ok(Self {
            scope_hash,
            local_seat,
            peer_seat,
            peer_identity,
            key: Zeroizing::new(key.clone()),
            ticket,
            nonces,
            message: Zeroizing::new(message.to_vec()),
        })
    }

    fn commitments(&self) -> Result<Vec<[u8; COMMITMENT_BYTES]>, Refusal> {
        self.nonces
            .iter()
            .map(|nonce| {
                nonce
                    .commitments()
                    .serialize()
                    .map_err(|_| Refusal::Package)?
                    .try_into()
                    .map_err(|_| Refusal::Package)
            })
            .collect()
    }

    fn validate_peer(
        &self,
        peer: &SignedCommitments<'_>,
        crypto: &impl VerifyIdentity,
    ) -> Result<(Identifier<C>, Identifier<C>), Refusal> {
        verify_peer_commitments(
            &self.scope_hash,
            self.peer_seat,
            self.ticket.generation(),
            self.nonces.len(),
            &self.peer_identity,
            peer,
            crypto,
        )?;
        let own = Identifier::try_from(u16::from(self.local_seat)).map_err(|_| Refusal::Scope)?;
        let other = Identifier::try_from(u16::from(peer.seat)).map_err(|_| Refusal::Scope)?;
        for commitment in peer.items {
            SigningCommitments::<C>::deserialize(commitment).map_err(|_| Refusal::Package)?;
        }
        Ok((own, other))
    }

    #[inline(never)]
    fn consume(
        self,
        journal: &mut impl Journal,
        peer: SignedCommitments<'_>,
        crypto: &impl VerifyIdentity,
        mut sign: impl FnMut(
            usize,
            &SigningPackage<C>,
            &SigningNonces<C>,
            &KeyPackage<C>,
        ) -> Result<SignatureShare<C>, Refusal>,
    ) -> Result<Vec<[u8; SIGNATURE_BYTES]>, Refusal> {
        let valid = self.validate_peer(&peer, crypto);
        // Any finish request consumes this attempt. Ambiguous writes never allow share release.
        self.ticket.burn(journal)?;
        let (own, other) = valid?;
        let mut shares = Vec::with_capacity(self.nonces.len());
        for (index, (nonce, commitment)) in self.nonces.iter().zip(peer.items).enumerate() {
            let remote =
                SigningCommitments::deserialize(commitment).map_err(|_| Refusal::Package)?;
            let commitments = BTreeMap::from([(own, *nonce.commitments()), (other, remote)]);
            let package = SigningPackage::new(commitments, &self.message);
            let share = sign(index, &package, nonce, &self.key)?.serialize();
            shares.push(share.try_into().map_err(|_| Refusal::Signing)?);
        }
        Ok(shares)
    }
}

pub struct SolanaAttempt(Session<Solana>);

impl SolanaAttempt {
    /// Public signing takes the reviewed canonical message. Private signing takes the verified
    /// program approval digest. The caller must enforce their distinct chain verification paths.
    pub fn start<R: CryptoRng + RngCore>(
        proposal: &AuthenticatedProposal<'_>,
        key: &KeyPackage<Solana>,
        message: &[u8],
        crypto: &impl PublicCrypto,
        journal: &mut impl Journal,
        rng: &mut R,
    ) -> Result<Self, Refusal> {
        let valid_size = match proposal.scope.path {
            Path::PublicSolana => {
                (1..=MAX_MESSAGE).contains(&message.len())
                    && crypto.sha256(&[message]).as_ref() == Ok(proposal.review.transaction_digest)
            }
            Path::PrivateSolana => message == proposal.review.transaction_digest,
            _ => false,
        };
        if !valid_size {
            return Err(Refusal::Scope);
        }
        Ok(Self(Session::start(
            proposal, key, message, 1, crypto, journal, rng,
        )?))
    }

    pub fn commitments(&self) -> Result<Vec<[u8; COMMITMENT_BYTES]>, Refusal> {
        self.0.commitments()
    }

    pub fn finish(
        self,
        journal: &mut impl Journal,
        peer: SignedCommitments<'_>,
        crypto: &impl VerifyIdentity,
    ) -> Result<Vec<[u8; SIGNATURE_BYTES]>, Refusal> {
        let valid = self.0.validate_peer(&peer, crypto);
        // Any finish request consumes this attempt. Ambiguous writes never allow share release.
        self.0.ticket.burn(journal)?;
        let (own, other) = valid?;
        let nonce = self.0.nonces.first().ok_or(Refusal::Signing)?;
        let commitment = peer.items.first().ok_or(Refusal::Package)?;
        let remote = SigningCommitments::<Solana>::deserialize(commitment)
            .map_err(|_| Refusal::Package)?;
        let share = sign_solana_pair(
            own,
            other,
            nonce,
            &remote,
            &self.0.key,
            &self.0.message,
        )?;
        Ok(alloc::vec![share])
    }
}

/// Computes a 2-of-3 FROST Ed25519 signature share without allocating `BTreeMap` nodes or cloning
/// `SigningPackage`, keeping peak heap well below Ledger Flex's 12 KiB budget.
#[inline(never)]
fn sign_solana_pair(
    own: Identifier<Solana>,
    other: Identifier<Solana>,
    nonce: &SigningNonces<Solana>,
    remote: &SigningCommitments<Solana>,
    key: &KeyPackage<Solana>,
    message: &[u8],
) -> Result<[u8; SIGNATURE_BYTES], Refusal> {
    use frost_core::{Ciphersuite, Field, Group};
    type EdGroup = <Solana as Ciphersuite>::Group;
    type EdField = <EdGroup as Group>::Field;

    if own == other {
        return Err(Refusal::Scope);
    }
    let mut entries = [(own, *nonce.commitments()), (other, *remote)];
    if entries[0].0 > entries[1].0 {
        entries.swap(0, 1);
    }

    let mut encoded = [0u8; 192];
    for (idx, (id, comm)) in entries.iter().enumerate() {
        let base = idx * 96;
        let id_bytes = id.serialize();
        let hiding = comm.hiding().serialize().map_err(|_| Refusal::Signing)?;
        let binding = comm.binding().serialize().map_err(|_| Refusal::Signing)?;
        encoded[base..base + 32].copy_from_slice(id_bytes.as_ref());
        encoded[base + 32..base + 64].copy_from_slice(hiding.as_ref());
        encoded[base + 64..base + 96].copy_from_slice(binding.as_ref());
    }

    let vk_bytes = key
        .verifying_key()
        .serialize()
        .map_err(|_| Refusal::Signing)?;
    let msg_hash = Solana::H4(message);
    let comm_hash = Solana::H5(&encoded);
    let mut preimage = [0u8; 192];
    preimage[0..32].copy_from_slice(vk_bytes.as_ref());
    preimage[32..96].copy_from_slice(msg_hash.as_ref());
    preimage[96..160].copy_from_slice(comm_hash.as_ref());

    let mut group_commitment = EdGroup::identity();
    let mut own_rho = EdField::zero();
    for (id, comm) in &entries {
        preimage[160..192].copy_from_slice(id.serialize().as_ref());
        let rho = Solana::H1(&preimage);
        let hiding_bytes: [u8; 32] = comm
            .hiding()
            .serialize()
            .map_err(|_| Refusal::Signing)?
            .try_into()
            .map_err(|_| Refusal::Signing)?;
        let binding_bytes: [u8; 32] = comm
            .binding()
            .serialize()
            .map_err(|_| Refusal::Signing)?
            .try_into()
            .map_err(|_| Refusal::Signing)?;
        let hiding_el = EdGroup::deserialize(&hiding_bytes).map_err(|_| Refusal::Signing)?;
        let binding_el = EdGroup::deserialize(&binding_bytes).map_err(|_| Refusal::Signing)?;
        group_commitment = group_commitment + hiding_el + (binding_el * rho);
        if *id == own {
            own_rho = rho;
        }
    }

    let own_s = EdField::deserialize(
        &own.serialize()
            .try_into()
            .map_err(|_| Refusal::Signing)?,
    )
    .map_err(|_| Refusal::Signing)?;
    let other_s = EdField::deserialize(
        &other
            .serialize()
            .try_into()
            .map_err(|_| Refusal::Signing)?,
    )
    .map_err(|_| Refusal::Signing)?;
    let lambda = other_s * EdField::invert(&(other_s - own_s)).map_err(|_| Refusal::Scope)?;

    let challenge = Solana::challenge(&group_commitment, key.verifying_key(), message)
        .map_err(|_| Refusal::Signing)?;
    let hiding_s = EdField::deserialize(
        &nonce
            .hiding()
            .serialize()
            .try_into()
            .map_err(|_| Refusal::Signing)?,
    )
    .map_err(|_| Refusal::Signing)?;
    let binding_s = EdField::deserialize(
        &nonce
            .binding()
            .serialize()
            .try_into()
            .map_err(|_| Refusal::Signing)?,
    )
    .map_err(|_| Refusal::Signing)?;
    let secret_s = EdField::deserialize(
        &key.signing_share()
            .serialize()
            .try_into()
            .map_err(|_| Refusal::Signing)?,
    )
    .map_err(|_| Refusal::Signing)?;
    let z = hiding_s + (binding_s * own_rho) + (lambda * secret_s * challenge.to_scalar());
    let serialized = EdField::serialize(&z);
    Ok(serialized)
}

#[cfg(feature = "zcash-review")]
pub use zcash::OrchardAttempt;

#[cfg(feature = "zcash-review")]
mod zcash {
    use super::*;
    use crate::{
        frost_dkg::Orchard,
        zcash_review::{Review, SpendTarget},
    };
    use reddsa::frost::redpallas::{self, RandomizedParams, Randomizer};

    pub struct OrchardAttempt {
        session: Session<Orchard>,
        randomizers: Vec<Randomizer>,
    }

    impl OrchardAttempt {
        pub fn start<R: CryptoRng + RngCore>(
            proposal: &AuthenticatedProposal<'_>,
            key: &KeyPackage<Orchard>,
            reviewed: &Review,
            crypto: &impl PublicCrypto,
            journal: &mut impl Journal,
            rng: &mut R,
        ) -> Result<Self, Refusal> {
            if proposal.scope.path != Path::ShieldedZcash
                || &reviewed.sighash != proposal.review.transaction_digest
                || !(1..=MAX_ACTIONS).contains(&reviewed.spends.len())
                || reviewed
                    .spends
                    .iter()
                    .any(|spend| spend.action >= MAX_ACTIONS)
                || reviewed
                    .spends
                    .windows(2)
                    .any(|spends| spends[0].action >= spends[1].action)
            {
                return Err(Refusal::Scope);
            }
            let randomizers = reviewed
                .spends
                .iter()
                .map(|spend| checked_randomizer(key, spend))
                .collect::<Result<Vec<_>, _>>()?;
            let session = Session::start(
                proposal,
                key,
                &reviewed.sighash,
                randomizers.len(),
                crypto,
                journal,
                rng,
            )?;
            Ok(Self {
                session,
                randomizers,
            })
        }

        /// This separate entry point permits only the reserved non-transaction probe.
        #[cfg(feature = "solana-viewing")]
        pub fn start_fixed_test<R: CryptoRng + RngCore>(
            proposal: &AuthenticatedProposal<'_>,
            key: &KeyPackage<Orchard>,
            crypto: &impl PublicCrypto,
            journal: &mut impl Journal,
            rng: &mut R,
        ) -> Result<Self, Refusal> {
            use crate::{dkg_box::Suite, test_signing};

            let digest =
                test_signing::scope_digest(crypto, Suite::Zcash).map_err(|_| Refusal::Scope)?;
            if proposal.scope.path != Path::ShieldedZcash
                || proposal.roster.wallet_id() != &[0x42; 10]
                || proposal.review.transaction_digest != &digest
            {
                return Err(Refusal::Scope);
            }
            let randomizer = Randomizer::deserialize(&test_signing::ZCASH_TEST_ALPHA)
                .map_err(|_| Refusal::Scope)?;
            let session = Session::start(proposal, key, &digest, 1, crypto, journal, rng)?;
            Ok(Self {
                session,
                randomizers: alloc::vec![randomizer],
            })
        }

        pub fn commitments(&self) -> Result<Vec<[u8; COMMITMENT_BYTES]>, Refusal> {
            self.session.commitments()
        }

        pub fn finish(
            self,
            journal: &mut impl Journal,
            peer: SignedCommitments<'_>,
            crypto: &impl VerifyIdentity,
        ) -> Result<Vec<[u8; SIGNATURE_BYTES]>, Refusal> {
            let randomizers = self.randomizers;
            self.session
                .consume(journal, peer, crypto, |index, package, nonce, key| {
                    redpallas::round2::sign(package, nonce, key, randomizers[index])
                        .map_err(|_| Refusal::Signing)
                })
        }
    }

    fn checked_randomizer(
        key: &KeyPackage<Orchard>,
        spend: &SpendTarget,
    ) -> Result<Randomizer, Refusal> {
        let randomizer = Randomizer::deserialize(&spend.alpha).map_err(|_| Refusal::Scope)?;
        let binding = RandomizedParams::from_randomizer(key.verifying_key(), randomizer);
        if binding.randomized_verifying_key().serialize().as_deref() != Ok(&spend.randomized_key) {
            return Err(Refusal::Scope);
        }
        Ok(randomizer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        attempt::{Record, Status, JOURNAL_SIZE},
        proposal::PROPOSAL_SCOPE_SIZE,
        roster::ROSTER_SIZE,
    };
    use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
    use frost_ed25519::keys::{generate_with_dealer, IdentifierList};
    use rand_chacha::{rand_core::SeedableRng, ChaCha20Rng};
    use sha2::{Digest, Sha256};

    struct HostCrypto;

    impl PublicCrypto for HostCrypto {
        fn sha256(&self, parts: &[&[u8]]) -> Result<[u8; 32], crate::solana_private::Refusal> {
            let mut hash = Sha256::new();
            for bytes in parts {
                hash.update(bytes);
            }
            Ok(hash.finalize().into())
        }

        fn program_address(
            &self,
            _: &[u8; 32],
            _: &[&[u8]],
        ) -> Result<([u8; 32], u8), crate::solana_private::Refusal> {
            Err(crate::solana_private::Refusal::Crypto)
        }
    }

    impl VerifyIdentity for HostCrypto {
        fn verify(&self, identity: &[u8], message: &[u8], signature: &[u8; 64]) -> bool {
            let Ok(key_bytes) = identity.try_into() else {
                return false;
            };
            VerifyingKey::from_bytes(key_bytes).is_ok_and(|key| {
                key.verify_strict(message, &Signature::from_bytes(signature))
                    .is_ok()
            })
        }
    }

    struct Memory {
        bytes: [u8; JOURNAL_SIZE],
        uncertain: bool,
    }

    impl Journal for Memory {
        fn read(&self) -> Result<[u8; JOURNAL_SIZE], AttemptError> {
            Ok(self.bytes)
        }

        fn write(&mut self, next: &[u8; JOURNAL_SIZE]) -> Result<(), AttemptError> {
            self.bytes = *next;
            if self.uncertain {
                return Err(AttemptError::Storage);
            }
            Ok(())
        }
    }

    fn roster(identities: &[SigningKey; 3]) -> [u8; ROSTER_SIZE] {
        let domain = b"Zigs_HardwareRoster_v1\0";
        let mut bytes = [0; ROSTER_SIZE];
        bytes[..domain.len()].copy_from_slice(domain);
        let fields = &mut bytes[domain.len()..];
        fields[..3].copy_from_slice(&[1, 2, 3]);
        fields[3..13].fill(0x20);
        fields[13..45].fill(0x21);
        fields[45..77].fill(0x22);
        for (index, seat) in fields[77..].chunks_exact_mut(98).enumerate() {
            seat[0] = index as u8 + 1;
            seat[1] = if index == 2 { 2 } else { 1 };
            seat[2..34].copy_from_slice(identities[index].verifying_key().as_bytes());
            seat[34..66].fill(4 + index as u8);
            seat[66..98].fill(7 + index as u8);
        }
        bytes
    }

    fn proposal(review: &TrustedReview<'_>, attempt: u8) -> [u8; PROPOSAL_SCOPE_SIZE] {
        let domain = b"Zigs_HardwareProposal_v1\0";
        let mut bytes = [0; PROPOSAL_SCOPE_SIZE];
        bytes[..domain.len()].copy_from_slice(domain);
        let fields = &mut bytes[domain.len()..];
        fields[..32].copy_from_slice(review.roster_hash);
        fields[32] = review.path as u8;
        fields[33..65].fill(0x43);
        fields[65..97].fill(attempt);
        fields[97..129].copy_from_slice(review.group_key_hash);
        fields[129..161].copy_from_slice(review.transaction_digest);
        fields[161..].copy_from_slice(&[1, 3]);
        bytes
    }

    #[test]
    fn payment_shares_bind_every_commitment_in_action_and_seat_order() {
        let scope_hash = [0x11; 32];
        let generation = (1 << 53) + 1;
        let one = [[0x22; 69], [0x33; 69]];
        let three = [[0x44; 69], [0x55; 69]];
        let shares = [[0x66; 32], [0x77; 32]];
        let bytes = payment_share_message(
            &scope_hash,
            3,
            generation,
            [(1, &one), (3, &three)],
            &shares,
        )
        .unwrap();
        assert_eq!(
            hex::encode(HostCrypto.sha256(&[&bytes]).unwrap()),
            "abaf138b5858981a974e620d0918b4dfa3dc8db0919b66d958eb48a971335afd"
        );
        assert_eq!(
            payment_share_message(
                &scope_hash,
                3,
                generation,
                [(3, &three), (1, &one)],
                &shares
            ),
            Err(Refusal::Scope)
        );
        assert_eq!(
            payment_share_message(
                &scope_hash,
                3,
                generation,
                [(1, &one), (3, &three)],
                &shares[..1]
            ),
            Err(Refusal::Scope)
        );
    }

    #[cfg(feature = "zcash-review-fixture")]
    mod zcash_transaction;

    #[test]
    fn commits_to_the_reviewed_message_and_releases_a_share_only_after_burn() {
        let identities = [1, 2, 3].map(|seat| SigningKey::from_bytes(&[seat; 32]));
        let bytes = roster(&identities);
        let roster = Roster::decode(&bytes).unwrap();
        let roster_hash = HostCrypto.sha256(&[&bytes]).unwrap();
        let own = Identifier::try_from(3u16).unwrap();
        let other = Identifier::try_from(1u16).unwrap();
        let mut rng = ChaCha20Rng::from_seed([42; 32]);
        let (shares, public) =
            generate_with_dealer(3, 2, IdentifierList::Default, &mut rng).unwrap();
        let own_key = KeyPackage::try_from(shares[&own].clone()).unwrap();
        let remote_key = KeyPackage::try_from(shares[&other].clone()).unwrap();
        let group = public.verifying_key().serialize().unwrap();
        let group_hash = HostCrypto.sha256(&[&group]).unwrap();
        let message = b"fixed reviewed software-side fixture";
        let digest = HostCrypto.sha256(&[message]).unwrap();
        let mut journal = Memory {
            bytes: [0; JOURNAL_SIZE],
            uncertain: false,
        };
        for generation in 1..=4 {
            let review = TrustedReview {
                path: Path::PublicSolana,
                local_seat: 3,
                roster_hash: &roster_hash,
                group_key_hash: &group_hash,
                transaction_digest: &digest,
            };
            let encoded = proposal(&review, generation as u8);
            let scope = ProposalScope::decode(&encoded).unwrap();
            let approval = identities[0]
                .sign(&scope.payment_author_message(1, generation).unwrap())
                .to_bytes();
            for wrong_generation in [generation + 1, 0] {
                assert!(scope
                    .verify_payment_author(&roster, wrong_generation, (1, &approval), &HostCrypto)
                    .is_err());
            }
            assert_eq!(
                scope.verify_payment_author(&roster, generation, (2, &approval), &HostCrypto),
                Err(crate::proposal::ScopeError::Unauthenticated)
            );
            let mut other_pair = encoded;
            other_pair[PROPOSAL_SCOPE_SIZE - 2..].copy_from_slice(&[2, 3]);
            assert_eq!(
                ProposalScope::decode(&other_pair)
                    .unwrap()
                    .verify_payment_author(&roster, generation, (1, &approval), &HostCrypto),
                Err(crate::proposal::ScopeError::Unauthenticated)
            );
            let request = AuthenticatedProposal::authenticate(
                &scope,
                review,
                &roster,
                generation,
                (1, &approval),
                &HostCrypto,
            )
            .unwrap();
            assert_eq!(
                SolanaAttempt::start(
                    &request,
                    &own_key,
                    b"different fixture",
                    &HostCrypto,
                    &mut journal,
                    &mut rng,
                )
                .err(),
                Some(Refusal::Scope)
            );
            let session = SolanaAttempt::start(
                &request,
                &own_key,
                message,
                &HostCrypto,
                &mut journal,
                &mut rng,
            )
            .unwrap();
            let own_commitment =
                SigningCommitments::deserialize(&session.commitments().unwrap()[0]).unwrap();
            let (nonce, commitment) = round1::commit(remote_key.signing_share(), &mut rng);
            let items = [commitment.serialize().unwrap().try_into().unwrap()];
            let sender = if generation == 2 { 2 } else { 1 };
            let scope_hash = HostCrypto.sha256(&[&encoded]).unwrap();
            let signed_generation = if generation == 4 {
                generation - 1
            } else {
                generation
            };
            let record =
                commitment_message(&scope_hash, sender, signed_generation, &items).unwrap();
            let signature = identities[sender as usize - 1].sign(&record).to_bytes();
            let commitments = SignedCommitments {
                seat: sender,
                generation: signed_generation,
                items: &items,
                signature: &signature,
            };
            journal.uncertain = generation == 3;
            let share = session.finish(&mut journal, commitments, &HostCrypto);
            assert_eq!(Record::read(&journal).unwrap().status, Status::Consumed);
            if generation == 2 || generation == 4 {
                assert_eq!(share, Err(Refusal::Scope));
                continue;
            }
            if generation == 3 {
                assert_eq!(share, Err(Refusal::Journal(AttemptError::Storage)));
                journal.uncertain = false;
                continue;
            }
            let package = SigningPackage::new(
                BTreeMap::from([(own, own_commitment), (other, commitment)]),
                message,
            );
            let remote = frost_ed25519::round2::sign(&package, &nonce, &remote_key).unwrap();
            let own_share = SignatureShare::deserialize(&share.unwrap()[0]).unwrap();
            let shares = BTreeMap::from([(own, own_share), (other, remote)]);
            let signature = frost_ed25519::aggregate(&package, &shares, &public).unwrap();
            public.verifying_key().verify(message, &signature).unwrap();
        }
    }
}
