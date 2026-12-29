//! Viewing-key inputs are independent of spend shares. Authenticate the three commitments and
//! decrypt each reveal in the ceremony before deriving any chain address.

use zeroize::Zeroizing;

use crate::dkg_box::Suite;

const COMMIT: &[u8] = b"Zigs_HardwareViewShare_v1\0";
const SEED: &[u8] = b"Zigs_HardwareViewSeed_v1\0";
const MAX_ADDRESS_BYTES: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Scope,
    Commitment,
    Address,
    Crypto,
}

pub trait ViewingCrypto {
    fn sha256(&self, parts: &[&[u8]]) -> Result<[u8; 32], Refusal>;
    fn hkdf(
        &self,
        salt: &[u8; 32],
        secret: &[u8; 96],
        info: &[&[u8]],
    ) -> Result<Zeroizing<[u8; 32]>, Refusal>;
}

pub struct ViewingContext<'a> {
    pub suite: Suite,
    pub roster_hash: &'a [u8; 32],
    pub ceremony_id: &'a [u8; 32],
    pub dkg_transcript: &'a [u8; 32],
}

impl ViewingContext<'_> {
    fn check(&self) -> Result<(), Refusal> {
        if [self.roster_hash, self.ceremony_id, self.dkg_transcript].contains(&&[0; 32]) {
            return Err(Refusal::Scope);
        }
        Ok(())
    }

    pub fn commitment(
        &self,
        crypto: &impl ViewingCrypto,
        seat: u8,
        secret: &[u8; 32],
    ) -> Result<[u8; 32], Refusal> {
        self.check()?;
        if !(1..=3).contains(&seat) || *secret == [0; 32] {
            return Err(Refusal::Commitment);
        }
        crypto.sha256(&[
            COMMIT,
            &[self.suite as u8],
            self.roster_hash,
            self.ceremony_id,
            self.dkg_transcript,
            &[seat],
            secret,
        ])
    }

    /// The caller verifies the three commit signatures before opening any reveals.
    pub fn seed(
        &self,
        crypto: &impl ViewingCrypto,
        commitments: &[[u8; 32]; 3],
        secrets: &[&[u8; 32]; 3],
    ) -> Result<Zeroizing<[u8; 32]>, Refusal> {
        let mut input = Zeroizing::new([0; 96]);
        for (index, secret) in secrets.iter().enumerate() {
            if self.commitment(crypto, index as u8 + 1, secret)? != commitments[index] {
                return Err(Refusal::Commitment);
            }
            input[index * 32..(index + 1) * 32].copy_from_slice(*secret);
        }
        let suite = [self.suite as u8];
        let info = self.seed_domain(&suite, commitments);
        let salt = crypto.sha256(&info)?;
        crypto.hkdf(&salt, &input, &info)
    }

    fn seed_domain<'a>(
        &'a self,
        suite: &'a [u8; 1],
        commitments: &'a [[u8; 32]; 3],
    ) -> [&'a [u8]; 8] {
        [
            SEED,
            suite,
            self.roster_hash,
            self.ceremony_id,
            self.dkg_transcript,
            &commitments[0],
            &commitments[1],
            &commitments[2],
        ]
    }

    pub fn transcript(
        &self,
        crypto: &impl ViewingCrypto,
        commitments: &[[u8; 32]; 3],
    ) -> Result<[u8; 32], Refusal> {
        self.check()?;
        if commitments.contains(&[0; 32]) {
            return Err(Refusal::Commitment);
        }
        crypto.sha256(&self.seed_domain(&[self.suite as u8], commitments))
    }
}

/// The caller derives canonical address strings using its validated chain engines.
pub fn addresses_hash(
    crypto: &impl ViewingCrypto,
    suite: Suite,
    addresses: &[&str],
) -> Result<[u8; 32], Refusal> {
    let count = match suite {
        Suite::Zcash => 1,
        Suite::Solana => 2,
    };
    if addresses.len() != count {
        return Err(Refusal::Address);
    }
    let mut lengths = [[0; 2]; 2];
    for (index, address) in addresses.iter().enumerate() {
        let bytes = address.as_bytes();
        if bytes.is_empty()
            || bytes.len() > MAX_ADDRESS_BYTES
            || bytes.iter().any(|byte| !(0x21..=0x7e).contains(byte))
        {
            return Err(Refusal::Address);
        }
        lengths[index] = (bytes.len() as u16).to_be_bytes();
    }
    match addresses {
        [one] => crypto.sha256(&[&lengths[0], one.as_bytes()]),
        [one, two] => crypto.sha256(&[&lengths[0], one.as_bytes(), &lengths[1], two.as_bytes()]),
        _ => Err(Refusal::Address),
    }
}

/// Only published synthetic inputs are used. The result reports the local KDF compatibility.
pub fn fixed_viewing_vector(crypto: &impl ViewingCrypto) -> bool {
    let context = ViewingContext {
        suite: Suite::Zcash,
        roster_hash: &[0x42; 32],
        ceremony_id: &[0x43; 32],
        dkg_transcript: &[0x44; 32],
    };
    let secrets = [&[1; 32], &[2; 32], &[3; 32]];
    let known = [
        0x45, 0xf8, 0x35, 0x97, 0xa2, 0x77, 0x66, 0xfd, 0x0e, 0x65, 0x86, 0x85, 0x39, 0x9d, 0xbf,
        0x60, 0xae, 0x01, 0xba, 0x11, 0xb3, 0xdf, 0x0d, 0x0e, 0x98, 0x93, 0x47, 0x55, 0xad, 0xd2,
        0x7f, 0x19,
    ];
    let mut commitments = [[0; 32]; 3];
    for (index, secret) in secrets.iter().enumerate() {
        let Ok(value) = context.commitment(crypto, index as u8 + 1, secret) else {
            return false;
        };
        commitments[index] = value;
    }
    context
        .seed(crypto, &commitments, &secrets)
        .is_ok_and(|derived| *derived == known)
}

#[cfg(test)]
mod tests {
    use super::*;
    use hkdf::Hkdf;
    use sha2::{Digest, Sha256};

    struct HostCrypto;

    impl ViewingCrypto for HostCrypto {
        fn sha256(&self, parts: &[&[u8]]) -> Result<[u8; 32], Refusal> {
            let mut hash = Sha256::new();
            for part in parts {
                hash.update(part);
            }
            Ok(hash.finalize().into())
        }

        fn hkdf(
            &self,
            salt: &[u8; 32],
            input: &[u8; 96],
            info: &[&[u8]],
        ) -> Result<Zeroizing<[u8; 32]>, Refusal> {
            let mut seed = Zeroizing::new([0; 32]);
            Hkdf::<Sha256>::new(Some(salt), input)
                .expand_multi_info(info, seed.as_mut())
                .map_err(|_| Refusal::Crypto)?;
            Ok(seed)
        }
    }

    #[test]
    fn verifies_the_browser_viewing_kdf_vector() {
        assert!(fixed_viewing_vector(&HostCrypto));
    }

    #[cfg(feature = "zcash-review")]
    #[test]
    fn saved_zcash_address_receipt_binds_the_review_viewing_key() {
        use crate::zcash_review::{receiving_address, restore_viewing_key};

        let fixtures: serde_json::Value = serde_json::from_str(include_str!(
            "../../../wasm/test-vectors/zip2005_use_qsk.json"
        ))
        .unwrap();
        let vector = &fixtures["vectors"][0];
        let field = |key| {
            hex::decode(vector[key].as_str().unwrap())
                .unwrap()
                .try_into()
                .unwrap()
        };
        let group = field("ak");
        let seed = field("sk");
        let (expected, address) = receiving_address(group, seed).unwrap();
        let digest = addresses_hash(&HostCrypto, Suite::Zcash, &[&address]).unwrap();
        let restored = restore_viewing_key(group, seed, &digest, &HostCrypto).unwrap();
        assert_eq!(restored.to_bytes(), expected.to_bytes());
        assert!(restore_viewing_key(group, [1; 32], &digest, &HostCrypto).is_err());
        assert!(restore_viewing_key(group, seed, &[1; 32], &HostCrypto).is_err());
    }

    #[test]
    fn checks_order_and_scope_before_deriving_a_viewing_key() {
        let zcash = ViewingContext {
            suite: Suite::Zcash,
            roster_hash: &[0x42; 32],
            ceremony_id: &[0x43; 32],
            dkg_transcript: &[0x44; 32],
        };
        let solana = ViewingContext {
            suite: Suite::Solana,
            ..zcash
        };
        let seeds = [&[1; 32], &[2; 32], &[3; 32]];
        let commits = [0, 1, 2].map(|index| {
            zcash
                .commitment(&HostCrypto, index as u8 + 1, seeds[index])
                .unwrap()
        });
        assert_eq!(
            solana.seed(&HostCrypto, &commits, &seeds).err(),
            Some(Refusal::Commitment)
        );
        assert_eq!(
            zcash
                .seed(&HostCrypto, &commits, &[seeds[1], seeds[0], seeds[2]])
                .err(),
            Some(Refusal::Commitment)
        );
    }

    #[test]
    fn verifies_the_browser_address_order_vector() {
        let addresses = ["TestPublic", "TestPrivate"];
        let expected = [
            0xe6, 0xb6, 0x3b, 0x6c, 0xa7, 0x84, 0x80, 0x81, 0x7e, 0x92, 0xd0, 0x00, 0x5d, 0xa3,
            0xda, 0x41, 0x8a, 0x2f, 0xa1, 0xf8, 0x4e, 0xae, 0x60, 0xf0, 0x9b, 0x0c, 0x0c, 0x6a,
            0x92, 0xf2, 0x69, 0xa8,
        ];
        assert_eq!(
            addresses_hash(&HostCrypto, Suite::Solana, &addresses),
            Ok(expected)
        );
        assert_ne!(
            addresses_hash(&HostCrypto, Suite::Solana, &["TestPrivate", "TestPublic"]),
            Ok(expected)
        );
        assert_eq!(
            addresses_hash(&HostCrypto, Suite::Zcash, &addresses),
            Err(Refusal::Address)
        );
    }
}
