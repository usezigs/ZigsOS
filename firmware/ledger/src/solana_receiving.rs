//! Locally derive the public address and shielded PDA identity of the Devnet wallet.

extern crate alloc;

use alloc::string::String;
use ark_bn254::Fr;
use light_poseidon::{Poseidon, PoseidonBytesHasher};
use zeroize::Zeroizing;

use crate::{
    bytes::{base58, hex},
    consts::{Key, MULTISIG_DEVNET, SEED_OWNER},
    receiving_wire::{pda_address_bytes, INFO_PDA_NULLIFIER, INFO_VIEWING},
    solana_private::PublicCrypto,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Key,
    Crypto,
}

pub trait ReceiveCrypto: PublicCrypto {
    fn seed_key(&self, seed: &Key, info: &[&[u8]]) -> Result<Zeroizing<Key>, Refusal>;
    fn viewing_public_key(&self, viewing_key: &Key) -> Result<Key, Refusal>;
}

pub struct Receiving {
    pub public: String,
    pub shielded: String,
    pub owner: Key,
    pub nullifier_pk: Key,
    pub viewing_pk: [u8; 33],
}

pub struct PrivateKeys {
    pub owner: Key,
    pub nullifier_secret: Zeroizing<[u8; 31]>,
    pub viewing_key: Zeroizing<Key>,
}

pub fn private_keys(
    crypto: &impl ReceiveCrypto,
    group: &Key,
    seed: &Key,
) -> Result<PrivateKeys, Refusal> {
    if *group == [0; 32] || *seed == [0; 32] {
        return Err(Refusal::Key);
    }
    let (owner, _) = crypto
        .program_address(&MULTISIG_DEVNET, &[SEED_OWNER, group])
        .map_err(|_| Refusal::Crypto)?;
    let nullifier = crypto.seed_key(seed, &[INFO_PDA_NULLIFIER, &owner])?;
    let mut nullifier_secret = Zeroizing::new([0; 31]);
    nullifier_secret.copy_from_slice(&nullifier[..31]);
    let viewing_key = crypto.seed_key(seed, &[INFO_VIEWING])?;
    Ok(PrivateKeys {
        owner,
        nullifier_secret,
        viewing_key,
    })
}

pub fn derive(crypto: &impl ReceiveCrypto, group: &Key, seed: &Key) -> Result<Receiving, Refusal> {
    if *group == [0; 32] || *seed == [0; 32] {
        return Err(Refusal::Key);
    }
    let (owner, _) = crypto
        .program_address(&MULTISIG_DEVNET, &[SEED_OWNER, group])
        .map_err(|_| Refusal::Crypto)?;
    let nullifier = crypto.seed_key(seed, &[INFO_PDA_NULLIFIER, &owner])?;
    let mut field = Zeroizing::new([0; 32]);
    field[1..].copy_from_slice(&nullifier[..31]);
    let nullifier_pk = Poseidon::<Fr>::new_circom(1)
        .map_err(|_| Refusal::Crypto)?
        .hash_bytes_be(&[field.as_ref()])
        .map_err(|_| Refusal::Crypto)?;
    let viewing_secret = crypto.seed_key(seed, &[INFO_VIEWING])?;
    let public_bytes = crypto.viewing_public_key(&viewing_secret)?;
    let mut viewing_pk = [0; 33];
    viewing_pk[0] = 4;
    viewing_pk[1..].copy_from_slice(&public_bytes);
    let payload = pda_address_bytes(&owner, &nullifier_pk, &viewing_pk);
    Ok(Receiving {
        owner,
        nullifier_pk,
        viewing_pk,
        public: base58(group),
        shielded: hex(&payload),
    })
}

/// Test fixture from the existing Zigs Wasm roles and the public Devnet address codec.
pub fn fixed_receive_vector(crypto: &impl ReceiveCrypto) -> bool {
    derive(crypto, &[0x66; 32], &[0x55; 32]).is_ok_and(|receive| {
        receive.public == "7tj9biW3KRJ7EEWmVUGigHiouCTXhV2dzcyvwma7Cyu7"
            && receive.shielded
                == concat!(
                    "0214fdf29200fb2e4030bfc53cb439cd8e1cfdf104ae7876364883dd7b80c2b79e00",
                    "0493372dee146ab989de78f7d9a6588a640087c0b4bc7f81575e6f4041bde4bc04",
                    "42b83fb176bb23f64147cacefbed467eea5f6bff2e0efa88927486ba12d2ce59",
                )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solana_private::tests::Reference;
    use curve25519_dalek::constants::X25519_BASEPOINT;
    use hkdf::Hkdf;
    use sha2::Sha256;

    impl ReceiveCrypto for Reference {
        fn seed_key(&self, seed: &Key, info: &[&[u8]]) -> Result<Zeroizing<Key>, Refusal> {
            let mut key = Zeroizing::new([0; 32]);
            Hkdf::<Sha256>::new(None, seed)
                .expand_multi_info(info, key.as_mut())
                .map_err(|_| Refusal::Crypto)?;
            Ok(key)
        }
        fn viewing_public_key(&self, viewing_key: &Key) -> Result<Key, Refusal> {
            Ok(X25519_BASEPOINT.mul_clamped(*viewing_key).to_bytes())
        }
    }

    #[test]
    fn both_receive_addresses_match_the_existing_software_engine() {
        assert!(fixed_receive_vector(&Reference));
        let one = derive(&Reference, &[0x66; 32], &[0x55; 32]).unwrap();
        let other = derive(&Reference, &[0x66; 32], &[0x56; 32]).unwrap();
        assert_eq!(one.public, other.public);
        assert_ne!(one.shielded, other.shielded);
        assert_eq!(
            derive(&Reference, &[0x66; 32], &[0; 32]).err(),
            Some(Refusal::Key)
        );
    }
}
