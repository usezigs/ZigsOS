//! Non-transaction FROST compatibility checks for the disposable hardware ceremony.

use std::collections::BTreeMap;

use crate::hardware_frost_core::{
    keys::{KeyPackage, PublicKeyPackage, VerifyingShare},
    round1::{SigningCommitments, SigningNonces},
    round2::SignatureShare,
    verify_signature_share, Ciphersuite, Identifier, Signature, SigningPackage, VerifyingKey,
};
use zeroize::Zeroizing;

pub type Result<T> = core::result::Result<T, String>;
#[allow(dead_code)]
pub const SOLANA_MESSAGE: &[u8] = b"\xffZigs_Flex_Solana_FROST_Test_v1\0";
#[allow(dead_code)]
pub const ZCASH_MESSAGE: &[u8; 32] = &[
    0x6d, 0x42, 0xf2, 0x94, 0x76, 0x49, 0xa7, 0x57, 0x94, 0xb9, 0x6d, 0x75, 0xb2, 0xbe, 0xb3,
    0x14, 0x57, 0x2d, 0xee, 0xdd, 0xe1, 0xd2, 0x49, 0x67, 0xad, 0xa5, 0x61, 0x55, 0xa2, 0xf4,
    0x0b, 0x7e,
];
#[allow(dead_code)]
pub const ZCASH_ALPHA: [u8; 32] = {
    let mut alpha = [0; 32];
    alpha[0] = 1;
    alpha
};

const COMMITMENT_BYTES: usize = 69;
const PAIR_BYTES: usize = 2 * (1 + COMMITMENT_BYTES);
const MAX_PACKAGE_JSON: usize = 4_096;

pub fn invalid() -> String {
    "Invalid disposable hardware test signing round".into()
}

struct Pair<C: Ciphersuite> {
    ids: [Identifier<C>; 2],
    package: SigningPackage<C>,
}

impl<C: Ciphersuite> Pair<C> {
    fn decode(bytes: &[u8], message: &[u8]) -> Result<Self> {
        let wire: &[u8; PAIR_BYTES] = bytes.try_into().map_err(|_| invalid())?;
        let mut commitments = BTreeMap::new();
        let seats = [wire[0], wire[1 + COMMITMENT_BYTES]];
        if seats[0] < 1 || seats[0] >= seats[1] || seats[1] > 3 {
            return Err(invalid());
        }
        let ids = [
            Identifier::try_from(u16::from(seats[0])).map_err(|_| invalid())?,
            Identifier::try_from(u16::from(seats[1])).map_err(|_| invalid())?,
        ];
        for (id, bytes) in ids.into_iter().zip(wire.chunks_exact(1 + COMMITMENT_BYTES)) {
            let raw = &bytes[1..];
            let commitment = SigningCommitments::deserialize(raw).map_err(|_| invalid())?;
            if commitment.serialize().as_deref() != Ok(raw) {
                return Err(invalid());
            }
            commitments.insert(id, commitment);
        }
        Ok(Self {
            ids,
            package: SigningPackage::new(commitments, message),
        })
    }
}

/// A software seat owns this Rust object. The coordinator receives its commitment only.
pub struct Round<C: Ciphersuite> {
    key: Zeroizing<KeyPackage<C>>,
    nonces: Zeroizing<SigningNonces<C>>,
}

impl<C: Ciphersuite> Round<C> {
    pub fn new(
        key_package: &str,
        seat: u16,
        commit: impl FnOnce(&KeyPackage<C>) -> SigningNonces<C>,
    ) -> Result<Self> {
        if key_package.len() > MAX_PACKAGE_JSON || !(1..=3).contains(&seat) {
            return Err(invalid());
        }
        let key = Zeroizing::new(
            serde_json::from_str::<KeyPackage<C>>(key_package).map_err(|_| invalid())?,
        );
        let signer = Identifier::try_from(seat).map_err(|_| invalid())?;
        if *key.identifier() != signer || *key.min_signers() != 2 {
            return Err(invalid());
        }
        let nonces = Zeroizing::new(commit(&key));
        Ok(Self { key, nonces })
    }

    pub fn commitment(&self) -> Result<Vec<u8>> {
        self.nonces
            .commitments()
            .serialize()
            .map_err(|_| invalid())
    }

    pub fn finish(
        self,
        pair: &[u8],
        message: &[u8],
        sign: impl FnOnce(&SigningPackage<C>, &SigningNonces<C>, &KeyPackage<C>)
            -> Result<SignatureShare<C>>,
    ) -> Result<Vec<u8>> {
        let pair = Pair::<C>::decode(pair, message)?;
        if pair.package.signing_commitment(self.key.identifier()).as_ref()
            != Some(self.nonces.commitments())
        {
            return Err(invalid());
        }
        Ok(sign(&pair.package, &self.nonces, &self.key)?.serialize())
    }
}

/// Verify every selected seat against its own enrolled share before reporting completion.
pub fn verify_shares<C: Ciphersuite>(
    package: &SigningPackage<C>,
    shares: &BTreeMap<Identifier<C>, SignatureShare<C>>,
    public: &PublicKeyPackage<C>,
    effective_key: &VerifyingKey<C>,
) -> Result<()> {
    // Orchard's effective key adds the reviewed randomizer point to the enrolled group.
    // The same point must be added to each verification share. For Solana this is zero.
    let tweak = effective_key.to_element() - public.verifying_key().to_element();
    for (&seat, share) in shares {
        let own = public.verifying_shares().get(&seat).ok_or_else(invalid)?;
        let effective_share = VerifyingShare::<C>::new(own.to_element() + tweak);
        verify_signature_share(seat, &effective_share, share, package, effective_key)
            .map_err(|_| invalid())?;
    }
    Ok(())
}

pub fn aggregate<C: Ciphersuite>(
    public: &str,
    pair: &[u8],
    shares: &[u8],
    message: &[u8],
    aggregate: impl FnOnce(
        &SigningPackage<C>,
        &BTreeMap<Identifier<C>, SignatureShare<C>>,
        &PublicKeyPackage<C>,
    ) -> Result<Signature<C>>,
) -> Result<Vec<u8>> {
    if public.len() > MAX_PACKAGE_JSON || shares.len() != 64 {
        return Err(invalid());
    }
    let public = serde_json::from_str::<PublicKeyPackage<C>>(public).map_err(|_| invalid())?;
    if public.verifying_shares().len() != 3 {
        return Err(invalid());
    }
    let pair = Pair::<C>::decode(pair, message)?;
    let shares = pair.ids.into_iter().zip(shares.chunks_exact(32)).map(|(seat, bytes)| {
        let share = SignatureShare::deserialize(bytes).map_err(|_| invalid())?;
        Ok((seat, share))
    }).collect::<Result<_>>()?;
    aggregate(&pair.package, &shares, &public)?.serialize().map_err(|_| invalid())
}
