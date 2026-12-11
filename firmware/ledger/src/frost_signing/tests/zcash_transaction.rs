use super::*;
use orchard::{
    keys::{FullViewingKey, Scope, SpendingKey},
    note::{NoteVersion, RandomSeed, Rho},
    primitives::redpallas::{Signature as SpendSignature, SpendAuth},
    tree::{MerkleHashOrchard, MerklePath},
    value::NoteValue,
    Note,
};
use pczt::{
    roles::{
        creator::Creator,
        io_finalizer::IoFinalizer,
        low_level_signer::{OrchardParseError, Signer as PcztSigner},
    },
    Pczt,
};
use rand::{rngs::StdRng, SeedableRng as _};
use reddsa::frost::redpallas::{self, keys::IdentifierList};
use zcash_primitives::transaction::{
    builder::{BuildConfig, Builder, BundlePadding},
    fees::zip317,
};
use zcash_protocol::{consensus::Network, memo::MemoBytes, value::Zatoshis};

const TIP: u32 = 4_500_000;
const NOTE: u64 = 1_000_000;
const AMOUNT: u64 = 100_000;
const FEE: u64 = 10_000;
const CHANGE: u64 = NOTE - AMOUNT - FEE;

fn build_payment(fvk: &FullViewingKey) -> Pczt {
    let mut rng = StdRng::seed_from_u64(44);
    // The test fabricates a note and anchor. Neither exists on a network.
    let rho = Rho::from_bytes(&[6; 32]).unwrap();
    let seed = RandomSeed::from_bytes([7; 32], &rho).unwrap();
    let note = Note::from_parts(
        fvk.address_at(0u32, Scope::External),
        NoteValue::from_raw(NOTE),
        rho,
        seed,
        NoteVersion::V3,
    )
    .unwrap();
    let sibling = MerkleHashOrchard::from_bytes(&[0; 32]).unwrap();
    let path = MerklePath::from_parts(0, [sibling; 32]);
    let anchor = path.root(note.commitment().into());
    let mut builder = Builder::new(
        Network::TestNetwork,
        (TIP + 1).into(),
        BuildConfig::Standard {
            sapling_anchor: None,
            orchard_anchor: None,
            ironwood_anchor: Some(anchor),
            orchard_padding: BundlePadding::DEFAULT,
            ironwood_padding: BundlePadding::DEFAULT,
        },
    )
    .with_expiry_height((TIP + 20).into());
    builder
        .add_ironwood_spend::<zip317::FeeRule>(fvk.clone(), note, path)
        .unwrap();
    let recipient = FullViewingKey::from(&SpendingKey::from_bytes([8; 32]).unwrap());
    for (scope, destination, amount) in [
        (Scope::External, &recipient, AMOUNT),
        (Scope::Internal, fvk, CHANGE),
    ] {
        builder
            .add_ironwood_output::<zip317::FeeRule>(
                Some(fvk.to_ovk(scope)),
                destination.address_at(0u32, scope),
                Zatoshis::from_u64(amount).unwrap(),
                MemoBytes::empty(),
            )
            .unwrap();
    }
    let parts = builder
        .build_for_pczt(&mut rng, &zip317::FeeRule::standard())
        .unwrap()
        .pczt_parts;
    IoFinalizer::new(Creator::build_from_parts(parts).unwrap())
        .finalize_io(&mut rng)
        .unwrap()
}

fn signed_payment() -> (Pczt, crate::zcash_review::Review) {
    let identities = [1, 2, 3].map(|seat| SigningKey::from_bytes(&[seat; 32]));
    let roster_wire = roster(&identities);
    let roster = Roster::decode(&roster_wire).unwrap();
    let roster_hash = HostCrypto.sha256(&[&roster_wire]).unwrap();
    let mut rng = ChaCha20Rng::from_seed([7; 32]);
    let (keys, public) =
        redpallas::keys::generate_with_dealer(3, 2, IdentifierList::Default, &mut rng).unwrap();
    let own = Identifier::try_from(3u16).unwrap();
    let other = Identifier::try_from(1u16).unwrap();
    let own_key = KeyPackage::try_from(keys[&own].clone()).unwrap();
    let peer = KeyPackage::try_from(keys[&other].clone()).unwrap();
    let group: [u8; 32] = public
        .verifying_key()
        .serialize()
        .unwrap()
        .try_into()
        .unwrap();
    let group_key_hash = HostCrypto.sha256(&[&group]).unwrap();
    let (fvk, _) = crate::zcash_review::receiving_address(group, [66; 32]).unwrap();
    let canonical = build_payment(&fvk);
    let bytes = canonical.clone().serialize().unwrap();
    let projection = crate::zcash_review_vector::projection::project(&bytes).unwrap();
    let mut payment = crate::zcash_review_compact::inspect(&projection, &fvk, TIP).unwrap();
    let reference = crate::zcash_review::inspect(&bytes, &fvk, TIP).unwrap();
    assert_eq!(payment.sighash, reference.sighash);
    assert_eq!(payment.spends, reference.spends);
    assert_eq!(
        (payment.amount, payment.change, payment.fee),
        (AMOUNT, CHANGE, FEE)
    );

    let reviewed = TrustedReview {
        path: Path::ShieldedZcash,
        local_seat: 3,
        roster_hash: &roster_hash,
        group_key_hash: &group_key_hash,
        transaction_digest: &payment.sighash,
    };
    let encoded = proposal(&reviewed, 1);
    let scope = ProposalScope::decode(&encoded).unwrap();
    let consent = identities[0]
        .sign(&scope.payment_author_message(1, 1).unwrap())
        .to_bytes();
    let request = AuthenticatedProposal::authenticate(
        &scope,
        reviewed,
        &roster,
        1,
        (1, &consent),
        &HostCrypto,
    )
    .unwrap();
    let mut journal = Memory {
        bytes: [0; JOURNAL_SIZE],
        uncertain: false,
    };
    let reviewed_key = payment.spends[0].randomized_key;
    payment.spends[0].randomized_key = [0; 32];
    assert_eq!(
        OrchardAttempt::start(
            &request,
            &own_key,
            &payment,
            &HostCrypto,
            &mut journal,
            &mut rng
        )
        .err(),
        Some(Refusal::Scope)
    );
    assert_eq!(Record::read(&journal).unwrap().status, Status::Fresh);
    payment.spends[0].randomized_key = reviewed_key;

    let attempt = OrchardAttempt::start(
        &request,
        &own_key,
        &payment,
        &HostCrypto,
        &mut journal,
        &mut rng,
    )
    .unwrap();
    let local = SigningCommitments::deserialize(&attempt.commitments().unwrap()[0]).unwrap();
    let (nonce, commitment) = round1::commit(peer.signing_share(), &mut rng);
    let items = [commitment.serialize().unwrap().try_into().unwrap()];
    let scope_hash = HostCrypto.sha256(&[&encoded]).unwrap();
    let record = commitment_message(&scope_hash, 1, 1, &items).unwrap();
    let signature = identities[0].sign(&record).to_bytes();
    let shares = attempt
        .finish(
            &mut journal,
            SignedCommitments {
                seat: 1,
                generation: 1,
                items: &items,
                signature: &signature,
            },
            &HostCrypto,
        )
        .unwrap();
    assert_eq!(Record::read(&journal).unwrap().status, Status::Consumed);
    let package = SigningPackage::new(
        BTreeMap::from([(own, local), (other, commitment)]),
        &payment.sighash,
    );
    let [spend] = payment.spends.as_slice() else {
        panic!("expected one real spend")
    };
    let alpha = frost_rerandomized::Randomizer::deserialize(&spend.alpha).unwrap();
    let params =
        frost_rerandomized::RandomizedParams::from_randomizer(public.verifying_key(), alpha);
    let remote = redpallas::round2::sign(&package, &nonce, &peer, alpha).unwrap();
    let local = SignatureShare::deserialize(&shares[0]).unwrap();
    let signature = redpallas::aggregate(
        &package,
        &BTreeMap::from([(own, local), (other, remote)]),
        &public,
        &params,
    )
    .unwrap();
    let signature = SpendSignature::<SpendAuth>::from(
        <[u8; 64]>::try_from(signature.serialize().unwrap()).unwrap(),
    );
    let signed = PcztSigner::new(canonical)
        .sign_ironwood_with(|_, bundle, _| {
            bundle.actions_mut()[spend.action]
                .apply_signature(payment.sighash, signature)
                .unwrap();
            Ok::<_, OrchardParseError>(())
        })
        .unwrap()
        .finish();
    (signed, payment)
}

#[test]
fn attaches_the_reviewed_randomized_hardware_signature_to_the_original_pczt() {
    let (signed, reviewed) = signed_payment();
    assert!(signed.ironwood().actions()[reviewed.spends[0].action]
        .spend()
        .spend_auth_sig()
        .is_some());
}
