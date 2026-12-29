use super::*;
use crate::zcash_synthetic::{self, AMOUNT, CHANGE, FEE, TIP};
use orchard::primitives::redpallas::{Signature as SpendSignature, SpendAuth};
use pczt::{
    roles::low_level_signer::{OrchardParseError, Signer as PcztSigner},
    Pczt,
};
use reddsa::frost::redpallas::{self, keys::IdentifierList};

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
    let canonical = crate::zcash_fixture_builder::build_payment(
        &fvk,
        zcash_synthetic::funded_note(&fvk).unwrap(),
    );
    let bytes = canonical.clone().serialize().unwrap();
    let projection = crate::zcash_review_vector::projection::project(&bytes).unwrap();
    let mut payment = crate::zcash_review_compact::inspect(&projection, &fvk, TIP).unwrap();
    #[cfg(feature = "zcash-transaction-fixture")]
    {
        let simulated = crate::zcash_review_compact::inspect_synthetic(&projection, &fvk).unwrap();
        assert_eq!(payment.sighash, simulated.sighash);
        let mut other_anchor = projection.clone();
        other_anchor[23] ^= 1;
        assert!(matches!(
            crate::zcash_review_compact::inspect_synthetic(&other_anchor, &fvk),
            Err(crate::zcash_review::Refusal::Spend)
        ));
    }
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
