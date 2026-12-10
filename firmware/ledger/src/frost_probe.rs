//! Test application only. A host cannot choose keys, signing bytes, or receive any contribution.
extern crate alloc;

use alloc::collections::BTreeMap;
use frost_core::{round1, Ciphersuite, SigningPackage};
use rand_core::{CryptoRng, RngCore};
use zeroize::Zeroizing;

use crate::frost_dkg::{Keys, Orchard, PeerPackages, Refusal, RoundOne, RoundTwo, Solana};

type Finish<C> = fn(RoundTwo<C>, PeerPackages<'_>) -> Result<Keys<C>, Refusal>;

fn exchange<C: Ciphersuite, R: CryptoRng + RngCore>(
    rng: &mut R,
    finish: Finish<C>,
) -> Result<[Keys<C>; 3], Refusal> {
    let (a, pa) = RoundOne::<C>::begin(1, &mut *rng)?;
    let (b, pb) = RoundOne::<C>::begin(2, &mut *rng)?;
    let (c, pc) = RoundOne::<C>::begin(3, &mut *rng)?;
    let (a, [(_, ab), (_, ac)]) = a.accept([(2, &pb), (3, &pc)])?;
    let (b, [(_, ba), (_, bc)]) = b.accept([(1, &pa), (3, &pc)])?;
    let (c, [(_, ca), (_, cb)]) = c.accept([(1, &pa), (2, &pb)])?;
    Ok([
        finish(a, [(2, &ba), (3, &ca)])?,
        finish(b, [(1, &ab), (3, &cb)])?,
        finish(c, [(1, &ac), (2, &bc)])?,
    ])
}

type PrivatePair<C> = [Zeroizing<round1::SigningNonces<C>>; 2];

fn package<C: Ciphersuite, R: CryptoRng + RngCore>(
    [first, second]: [&Keys<C>; 2],
    rng: &mut R,
    message: &[u8],
) -> (SigningPackage<C>, PrivatePair<C>) {
    let a = &first.key_package;
    let b = &second.key_package;
    let (r_a, c_a) = round1::commit(a.signing_share(), rng);
    let (r_b, c_b) = round1::commit(b.signing_share(), rng);
    let package = SigningPackage::new(
        BTreeMap::from([(*a.identifier(), c_a), (*b.identifier(), c_b)]),
        message,
    );
    (package, [Zeroizing::new(r_a), Zeroizing::new(r_b)])
}

fn orchard<R: CryptoRng + RngCore>(rng: &mut R) -> Result<(), ()> {
    use reddsa::frost::redpallas::{self, keys::EvenY, RandomizedParams, Randomizer};

    let [a, b, c] = exchange(rng, RoundTwo::<Orchard>::finish).map_err(|_| ())?;
    let public = &a.public_package;
    if !public.has_even_y() || *public != b.public_package || *public != c.public_package {
        return Err(());
    }

    let message = [0x93; 32];
    let mut alpha = [0; 32];
    alpha[0] = 9;
    let randomizer = Randomizer::deserialize(&alpha).map_err(|_| ())?;
    let params = RandomizedParams::from_randomizer(public.verifying_key(), randomizer);
    let (package, [na, nc]) = package([&a, &c], rng, &message);
    let a = &a.key_package;
    let c = &c.key_package;
    let sa = redpallas::round2::sign(&package, &na, a, randomizer).map_err(|_| ())?;
    let sc = redpallas::round2::sign(&package, &nc, c, randomizer).map_err(|_| ())?;
    let shares = BTreeMap::from([(*a.identifier(), sa), (*c.identifier(), sc)]);
    let signature = redpallas::aggregate(&package, &shares, public, &params).map_err(|_| ())?;
    params
        .randomized_verifying_key()
        .verify(&message, &signature)
        .map_err(|_| ())
}

fn solana<R: CryptoRng + RngCore>(rng: &mut R) -> Result<(), ()> {
    let [a, b, c] = exchange(rng, RoundTwo::<Solana>::finish).map_err(|_| ())?;
    let public = &a.public_package;
    if *public != b.public_package || *public != c.public_package {
        return Err(());
    }

    let message = b"Zigs public Solana firmware vector";
    let (package, [na, nc]) = package([&a, &c], rng, message);
    let a = &a.key_package;
    let c = &c.key_package;
    let sa = frost_ed25519::round2::sign(&package, &na, a).map_err(|_| ())?;
    let sc = frost_ed25519::round2::sign(&package, &nc, c).map_err(|_| ())?;
    let shares = BTreeMap::from([(*a.identifier(), sa), (*c.identifier(), sc)]);
    let signature = frost_ed25519::aggregate(&package, &shares, public).map_err(|_| ())?;
    public
        .verifying_key()
        .verify(message, &signature)
        .map_err(|_| ())
}

pub fn fixed_frost_probe<R: CryptoRng + RngCore>(mut rng: R) -> [u8; 2] {
    [
        orchard(&mut rng).is_ok() as u8,
        solana(&mut rng).is_ok() as u8,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand_chacha::{rand_core::SeedableRng, ChaCha20Rng};

    #[test]
    fn both_probe_suites_finish_with_the_local_test_keys() {
        assert_eq!(fixed_frost_probe(ChaCha20Rng::from_seed([42; 32])), [1, 1]);
    }
}
