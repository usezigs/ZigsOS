//! Wire compatibility with the wallet engines. The device test app has no wallet DKG APDU.
//!
//! The caller must authenticate both round-one packages and decrypt/authenticate both round-two
//! packages against the same roster before passing them here.
extern crate alloc;

use alloc::{collections::BTreeMap, vec::Vec};
use frost_core::{
    keys::{dkg, KeyPackage, PublicKeyPackage},
    Ciphersuite, Identifier,
};
use rand_core::{CryptoRng, RngCore};
use zeroize::Zeroizing;

pub type Orchard = reddsa::frost::redpallas::PallasBlake2b512;
pub type Solana = frost_ed25519::Ed25519Sha512;

const SEATS: u16 = 3;
const THRESHOLD: u16 = 2;
const HEADER_BYTES: usize = 5;
const POINT_BYTES: usize = 32;
const SIGNATURE_BYTES: usize = 64;
const PROOF_LENGTH_OFFSET: usize = HEADER_BYTES + 1 + 2 * POINT_BYTES;
const ROUND_ONE_BYTES: usize = PROOF_LENGTH_OFFSET + 1 + SIGNATURE_BYTES;
const ROUND_TWO_BYTES: usize = HEADER_BYTES + 32;

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Seat,
    RoundOne,
    RoundTwo,
    FailingProof,
}

pub type PeerPackages<'a> = [(u16, &'a [u8]); 2];
pub type Outgoing = [(u16, Zeroizing<Vec<u8>>); 2];

pub struct RoundOne<C: Ciphersuite> {
    seat: u16,
    secret: dkg::round1::SecretPackage<C>,
}

pub struct RoundTwo<C: Ciphersuite> {
    seat: u16,
    secret: dkg::round2::SecretPackage<C>,
    round_one: BTreeMap<Identifier<C>, dkg::round1::Package<C>>,
}

pub struct Keys<C: Ciphersuite> {
    pub key_package: Zeroizing<KeyPackage<C>>,
    pub public_package: PublicKeyPackage<C>,
}

fn peer_ids<C: Ciphersuite>(
    seat: u16,
    peer: PeerPackages<'_>,
) -> Result<[Identifier<C>; 2], Refusal> {
    let [(first, _), (second, _)] = peer;
    if first < 1 || second > SEATS || first >= second || [first, second].contains(&seat) {
        return Err(Refusal::Seat);
    }
    Ok([
        Identifier::try_from(first).map_err(|_| Refusal::Seat)?,
        Identifier::try_from(second).map_err(|_| Refusal::Seat)?,
    ])
}

fn read_round_one<C: Ciphersuite>(bytes: &[u8]) -> Result<dkg::round1::Package<C>, Refusal> {
    // At most two commitments may be allocated by the pinned postcard decoder.
    if bytes.len() != ROUND_ONE_BYTES
        || bytes[HEADER_BYTES] != THRESHOLD as u8
        || bytes[PROOF_LENGTH_OFFSET] != SIGNATURE_BYTES as u8
    {
        return Err(Refusal::RoundOne);
    }
    let package = dkg::round1::Package::deserialize(bytes).map_err(|_| Refusal::RoundOne)?;
    if package.serialize().as_deref() != Ok(bytes) {
        return Err(Refusal::RoundOne);
    }
    Ok(package)
}

fn read_round_two<C: Ciphersuite>(bytes: &[u8]) -> Result<dkg::round2::Package<C>, Refusal> {
    if bytes.len() != ROUND_TWO_BYTES {
        return Err(Refusal::RoundTwo);
    }
    dkg::round2::Package::deserialize(bytes).map_err(|_| Refusal::RoundTwo)
}

impl<C: Ciphersuite> RoundOne<C> {
    pub fn begin<R: CryptoRng + RngCore>(seat: u16, rng: R) -> Result<(Self, Vec<u8>), Refusal> {
        if !(1..=SEATS).contains(&seat) {
            return Err(Refusal::Seat);
        }
        let id = Identifier::try_from(seat).map_err(|_| Refusal::Seat)?;
        let (secret, package) =
            dkg::part1(id, SEATS, THRESHOLD, rng).map_err(|_| Refusal::RoundOne)?;
        let state = Self { seat, secret };
        let broadcast = package.serialize().map_err(|_| Refusal::RoundOne)?;
        Ok((state, broadcast))
    }

    pub fn accept(self, peer: PeerPackages<'_>) -> Result<(RoundTwo<C>, Outgoing), Refusal> {
        let [first, second] = peer_ids(self.seat, peer)?;
        let round_one = BTreeMap::from([
            (first, read_round_one(peer[0].1)?),
            (second, read_round_one(peer[1].1)?),
        ]);
        let (secret, mut packages) =
            dkg::part2(self.secret, &round_one).map_err(|_| Refusal::FailingProof)?;
        let state = RoundTwo {
            seat: self.seat,
            secret,
            round_one,
        };
        let mut take = |index: usize, id: Identifier<C>| {
            let bytes = packages
                .remove(&id)
                .ok_or(Refusal::RoundTwo)?
                .serialize()
                .map_err(|_| Refusal::RoundTwo)?;
            Ok((peer[index].0, Zeroizing::new(bytes)))
        };
        Ok((state, [take(0, first)?, take(1, second)?]))
    }
}

impl<C: Ciphersuite> RoundTwo<C> {
    fn incoming(
        &self,
        peer: PeerPackages<'_>,
    ) -> Result<BTreeMap<Identifier<C>, dkg::round2::Package<C>>, Refusal> {
        let [first, second] = peer_ids(self.seat, peer)?;
        Ok(BTreeMap::from([
            (first, read_round_two(peer[0].1)?),
            (second, read_round_two(peer[1].1)?),
        ]))
    }
}

impl RoundTwo<Orchard> {
    pub fn finish(self, peer: PeerPackages<'_>) -> Result<Keys<Orchard>, Refusal> {
        // The engine normalizes the group and shares to even y for an Orchard spending key.
        let (key, public_package) = reddsa::frost::redpallas::keys::dkg::part3(
            &self.secret,
            &self.round_one,
            &self.incoming(peer)?,
        )
        .map_err(|_| Refusal::FailingProof)?;
        Ok(Keys {
            key_package: Zeroizing::new(key),
            public_package,
        })
    }
}

impl RoundTwo<Solana> {
    pub fn finish(self, peer: PeerPackages<'_>) -> Result<Keys<Solana>, Refusal> {
        let (key, public_package) =
            dkg::part3(&self.secret, &self.round_one, &self.incoming(peer)?)
                .map_err(|_| Refusal::FailingProof)?;
        Ok(Keys {
            key_package: Zeroizing::new(key),
            public_package,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use frost_core::{round1, SigningPackage};
    use rand_chacha::ChaCha20Rng;
    use rand_core::SeedableRng;
    use reddsa::frost::redpallas::{self, RandomizedParams, Randomizer};

    fn rng(seed: u8) -> ChaCha20Rng {
        ChaCha20Rng::from_seed([seed; 32])
    }

    fn from_software<C: Ciphersuite>(
        seat: u16,
    ) -> (dkg::round1::SecretPackage<C>, dkg::round1::Package<C>) {
        dkg::part1(
            Identifier::try_from(seat).unwrap(),
            SEATS,
            THRESHOLD,
            rng(seat as u8),
        )
        .unwrap()
    }

    fn finish<C: Ciphersuite>(
        receiver: impl FnOnce(RoundTwo<C>, PeerPackages<'_>) -> Result<Keys<C>, Refusal>,
    ) -> [Keys<C>; 3] {
        let one = Identifier::try_from(1u16).unwrap();
        let two = Identifier::try_from(2u16).unwrap();
        let three = Identifier::try_from(3u16).unwrap();
        let (secret_one, broadcast_one) = from_software::<C>(1);
        let (hardware, broadcast_two) = RoundOne::<C>::begin(2, rng(2)).unwrap();
        let (secret_three, broadcast_three) = from_software::<C>(3);
        let hardware_package = dkg::round1::Package::deserialize(&broadcast_two).unwrap();
        let accepted_one = BTreeMap::from([
            (two, hardware_package.clone()),
            (three, broadcast_three.clone()),
        ]);
        let accepted_three =
            BTreeMap::from([(one, broadcast_one.clone()), (two, hardware_package)]);

        let (device, [to_one, to_three]) = hardware
            .accept([
                (1, &broadcast_one.serialize().unwrap()),
                (3, &broadcast_three.serialize().unwrap()),
            ])
            .unwrap();
        assert_eq!((to_one.0, to_three.0), (1, 3));
        let (secret_one, round_two_one) = dkg::part2(secret_one, &accepted_one).unwrap();
        let (secret_three, round_two_three) = dkg::part2(secret_three, &accepted_three).unwrap();

        let local = receiver(
            device,
            [
                (1, &round_two_one[&two].serialize().unwrap()),
                (3, &round_two_three[&two].serialize().unwrap()),
            ],
        )
        .unwrap();
        let incoming_one = BTreeMap::from([
            (two, dkg::round2::Package::deserialize(&to_one.1).unwrap()),
            (three, round_two_three[&one].clone()),
        ]);
        let incoming_three = BTreeMap::from([
            (one, round_two_one[&three].clone()),
            (two, dkg::round2::Package::deserialize(&to_three.1).unwrap()),
        ]);
        let (key_one, public_one) = dkg::part3(&secret_one, &accepted_one, &incoming_one).unwrap();
        let (key_three, public_three) =
            dkg::part3(&secret_three, &accepted_three, &incoming_three).unwrap();
        [
            Keys {
                key_package: Zeroizing::new(key_one),
                public_package: public_one,
            },
            local,
            Keys {
                key_package: Zeroizing::new(key_three),
                public_package: public_three,
            },
        ]
    }

    #[test]
    fn solana_device_rounds_interoperate_with_software_and_every_pair() {
        let keys = finish(RoundTwo::<Solana>::finish);
        let public = &keys[1].public_package;
        assert_eq!(*public, keys[0].public_package);
        assert_eq!(*public, keys[2].public_package);
        for seat in &keys {
            let encoded = Zeroizing::new(seat.key_package.serialize().unwrap());
            assert_eq!(encoded.len(), 134);
        }
        let message = b"Zigs public Solana firmware vector";
        for (index, pair) in [[0, 1], [0, 2], [1, 2]].into_iter().enumerate() {
            let [a, b] = pair.map(|index| &keys[index].key_package);
            let (nonce_a, commit_a) =
                round1::commit(a.signing_share(), &mut rng(10 + 2 * index as u8));
            let (nonce_b, commit_b) =
                round1::commit(b.signing_share(), &mut rng(11 + 2 * index as u8));
            let package = SigningPackage::new(
                BTreeMap::from([(*a.identifier(), commit_a), (*b.identifier(), commit_b)]),
                message,
            );
            let shares = BTreeMap::from([
                (
                    *a.identifier(),
                    frost_ed25519::round2::sign(&package, &nonce_a, a).unwrap(),
                ),
                (
                    *b.identifier(),
                    frost_ed25519::round2::sign(&package, &nonce_b, b).unwrap(),
                ),
            ]);
            let signature = frost_ed25519::aggregate(&package, &shares, public).unwrap();
            let key: [u8; 32] = public
                .verifying_key()
                .serialize()
                .unwrap()
                .try_into()
                .unwrap();
            let signature: [u8; 64] = signature.serialize().unwrap().try_into().unwrap();
            ed25519_dalek::VerifyingKey::from_bytes(&key)
                .unwrap()
                .verify_strict(message, &ed25519_dalek::Signature::from_bytes(&signature))
                .unwrap();
        }
    }

    #[test]
    fn orchard_device_rounds_normalize_and_sign_with_every_pair() {
        use redpallas::keys::EvenY;

        let mut keys = finish(RoundTwo::<Orchard>::finish);
        assert!(keys[1].public_package.has_even_y());
        for index in [0, 2] {
            let even_y = keys[index].public_package.has_even_y();
            let normalized = (*keys[index].key_package).clone().into_even_y(Some(even_y));
            keys[index].key_package = Zeroizing::new(normalized);
            keys[index].public_package =
                keys[index].public_package.clone().into_even_y(Some(even_y));
            assert_eq!(keys[1].public_package, keys[index].public_package);
        }
        let public = &keys[1].public_package;
        for seat in &keys {
            let encoded = Zeroizing::new(seat.key_package.serialize().unwrap());
            assert_eq!(encoded.len(), 134);
        }
        let message = [0x93; 32];
        let mut alpha = [0; 32];
        alpha[0] = 9;
        let randomizer = Randomizer::deserialize(&alpha).unwrap();
        let params = RandomizedParams::from_randomizer(public.verifying_key(), randomizer);
        for (index, pair) in [[0, 1], [0, 2], [1, 2]].into_iter().enumerate() {
            let [a, b] = pair.map(|index| &keys[index].key_package);
            let (nonce_a, commit_a) =
                round1::commit(a.signing_share(), &mut rng(30 + 2 * index as u8));
            let (nonce_b, commit_b) =
                round1::commit(b.signing_share(), &mut rng(31 + 2 * index as u8));
            let package = SigningPackage::new(
                BTreeMap::from([(*a.identifier(), commit_a), (*b.identifier(), commit_b)]),
                &message,
            );
            let shares = BTreeMap::from([
                (
                    *a.identifier(),
                    redpallas::round2::sign(&package, &nonce_a, a, randomizer).unwrap(),
                ),
                (
                    *b.identifier(),
                    redpallas::round2::sign(&package, &nonce_b, b, randomizer).unwrap(),
                ),
            ]);
            let signature = redpallas::aggregate(&package, &shares, public, &params).unwrap();
            params
                .randomized_verifying_key()
                .verify(&message, &signature)
                .unwrap();
        }
    }

    #[test]
    fn rejects_wrong_seats_malformed_packages_and_the_other_chain() {
        assert_eq!(
            RoundOne::<Solana>::begin(4, rng(4)).err(),
            Some(Refusal::Seat)
        );
        let (_, solana) = RoundOne::<Solana>::begin(1, rng(1)).unwrap();
        let (_, orchard) = RoundOne::<Orchard>::begin(3, rng(3)).unwrap();
        assert_eq!(
            read_round_one::<Solana>(&orchard).err(),
            Some(Refusal::RoundOne)
        );
        let mut extra = solana.clone();
        extra.push(0);
        assert_eq!(
            read_round_one::<Solana>(&extra).err(),
            Some(Refusal::RoundOne)
        );
        let (device, _) = RoundOne::<Solana>::begin(2, rng(2)).unwrap();
        assert_eq!(
            device.accept([(1, &solana), (1, &solana)]).err(),
            Some(Refusal::Seat)
        );
        let (device, _) = RoundOne::<Solana>::begin(2, rng(2)).unwrap();
        assert_eq!(
            device.accept([(1, &solana), (3, &solana)]).err(),
            Some(Refusal::FailingProof)
        );
    }
}
