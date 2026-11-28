use std::collections::BTreeMap;

use frost_ed25519 as frost;
use frost_ed25519::keys::dkg;
use frost_ed25519::Identifier;
use rand_core::OsRng;

fn run_dkg(
    max_signers: u16,
    min_signers: u16,
) -> (
    BTreeMap<Identifier, frost::keys::KeyPackage>,
    frost::keys::PublicKeyPackage,
) {
    let mut rng = OsRng;
    let mut r1_secrets = BTreeMap::new();
    let mut r1_packages = BTreeMap::new();
    for i in 1..=max_signers {
        let id = Identifier::try_from(i).unwrap();
        let (secret, pkg) = dkg::part1(id, max_signers, min_signers, &mut rng).unwrap();
        r1_secrets.insert(id, secret);
        r1_packages.insert(id, pkg);
    }

    let mut r2_secrets = BTreeMap::new();
    let mut r2_packages = BTreeMap::new();
    for (id, secret) in r1_secrets {
        let mut others = r1_packages.clone();
        others.remove(&id);
        let (r2_sec, r2_pkgs) = dkg::part2(secret, &others).unwrap();
        r2_secrets.insert(id, r2_sec);
        r2_packages.insert(id, r2_pkgs);
    }

    let mut key_packages = BTreeMap::new();
    let mut pub_pkg = None;
    for (id, r2_sec) in r2_secrets {
        let mut r1_others = r1_packages.clone();
        r1_others.remove(&id);
        let mut r2_for_me = BTreeMap::new();
        for (sender, pkgs) in &r2_packages {
            if sender != &id {
                r2_for_me.insert(*sender, pkgs[&id].clone());
            }
        }
        let (kp, pp) = dkg::part3(&r2_sec, &r1_others, &r2_for_me).unwrap();
        key_packages.insert(id, kp);
        pub_pkg = Some(pp);
    }
    (key_packages, pub_pkg.unwrap())
}

fn sign_with(
    signers: &[Identifier],
    key_packages: &BTreeMap<Identifier, frost::keys::KeyPackage>,
    pub_pkg: &frost::keys::PublicKeyPackage,
    msg: &[u8],
) -> Result<frost::Signature, frost::Error> {
    let mut rng = OsRng;
    let mut nonces = BTreeMap::new();
    let mut commitments = BTreeMap::new();
    for id in signers {
        let kp = &key_packages[id];
        let (n, c) = frost::round1::commit(kp.signing_share(), &mut rng);
        nonces.insert(*id, n);
        commitments.insert(*id, c);
    }
    let signing_package = frost::SigningPackage::new(commitments, msg);
    let mut shares = BTreeMap::new();
    for id in signers {
        let share = frost::round2::sign(&signing_package, &nonces[id], &key_packages[id])?;
        shares.insert(*id, share);
    }
    frost::aggregate(&signing_package, &shares, pub_pkg)
}

#[test]
fn dkg_rejects_zero_and_inverted_thresholds() {
    let mut rng = OsRng;
    let id = Identifier::try_from(1).unwrap();
    assert!(dkg::part1(id, 2, 0, &mut rng).is_err());
    assert!(dkg::part1(id, 0, 1, &mut rng).is_err());
    assert!(dkg::part1(id, 1, 2, &mut rng).is_err());
    assert!(dkg::part1(id, 2, 3, &mut rng).is_err());
}

#[test]
fn dealer_keygen_still_rejects_threshold_below_two() {
    let mut rng = OsRng;
    assert!(frost::keys::generate_with_dealer(
        2,
        1,
        frost::keys::IdentifierList::Default,
        &mut rng,
    )
    .is_err());
}

#[test]
fn threshold_one_dkg_signs_and_verifies_strictly() {
    for max_signers in [1u16, 2u16] {
        let (kps, pp) = run_dkg(max_signers, 1);
        let msg = b"sec01-threshold-one-check";
        for i in 1..=max_signers {
            let id = Identifier::try_from(i).unwrap();
            let sig = sign_with(&[id], &kps, &pp, msg).unwrap();
            assert!(pp.verifying_key().verify(msg, &sig).is_ok());
            assert!(pp.verifying_key().verify(b"tampered", &sig).is_err());
        }
    }
}

#[test]
fn threshold_two_dkg_rejects_single_signer_and_accepts_quorum() {
    let (kps, pp) = run_dkg(3, 2);
    let msg = b"sec01-threshold-two-check";
    let id1 = Identifier::try_from(1).unwrap();
    let id2 = Identifier::try_from(2).unwrap();

    // A single signer must not be able to produce a valid 2-of-3 signature.
    assert!(sign_with(&[id1], &kps, &pp, msg).is_err());

    // Any two signers produce a strictly valid aggregate signature.
    let sig = sign_with(&[id1, id2], &kps, &pp, msg).unwrap();
    assert!(pp.verifying_key().verify(msg, &sig).is_ok());
    assert!(pp.verifying_key().verify(b"tampered", &sig).is_err());
}
