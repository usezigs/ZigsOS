//! Published Ironwood reference PCZT used with the isolated review fixture image.

use orchard::keys::FullViewingKey;

use crate::{
    solana_private::PublicCrypto,
    zcash_review::{Pool, Refusal, Review},
    zcash_review_compact,
};

const VECTOR: &[u8] = include_bytes!("../vectors/zcash-ironwood-review.bin");

#[cfg(any(not(feature = "all-review-fixtures"), test))]
pub fn review_fixture() -> Result<Review, Refusal> {
    review_vector(VECTOR)
}

/// The fixture image accepts only the known public review payload.
pub fn review_uploaded_fixture(
    payload: &[u8],
    _crypto: &impl PublicCrypto,
) -> Result<Review, Refusal> {
    #[cfg(feature = "all-review-fixtures")]
    let metadata = {
        const DIGEST: [u8; 32] = [
            0x20, 0xd2, 0xf8, 0xb1, 0xe3, 0x60, 0x27, 0xda, 0x19, 0x7d, 0x6a, 0x54, 0x01, 0xb5,
            0x81, 0x7d, 0x67, 0xcd, 0xfd, 0xe6, 0xf7, 0x19, 0xdd, 0x0e, 0xf2, 0x9f, 0xc7, 0xb4,
            0x8a, 0x86, 0x83, 0x2b,
        ];
        let hash = _crypto.sha256(&[payload]).map_err(|_| Refusal::Encoding)?;
        if hash != DIGEST {
            return Err(Refusal::Encoding);
        }
        // Copy just the public fixture metadata into flash for the upload-only image.
        const METADATA: [u8; 132] = {
            let mut metadata = [0; 132];
            metadata.copy_from_slice(VECTOR.split_at(132).0);
            metadata
        };
        &METADATA[..]
    };
    #[cfg(not(feature = "all-review-fixtures"))]
    let metadata = {
        let (metadata, expected) = VECTOR.split_at(132);
        if payload != expected {
            return Err(Refusal::Encoding);
        }
        metadata
    };
    review_projection(metadata, payload)
}

#[cfg(any(not(feature = "all-review-fixtures"), test))]
#[inline(never)]
fn review_vector(bytes: &[u8]) -> Result<Review, Refusal> {
    let (metadata, payload) = bytes.split_at_checked(132).ok_or(Refusal::Encoding)?;
    review_projection(metadata, payload)
}

#[inline(never)]
fn review_projection(metadata: &[u8], payload: &[u8]) -> Result<Review, Refusal> {
    let tip = u32::from_le_bytes(metadata[..4].try_into().map_err(|_| Refusal::Encoding)?);
    let fvk =
        FullViewingKey::from_bytes(metadata[4..100].try_into().map_err(|_| Refusal::Encoding)?)
            .ok_or(Refusal::Spend)?;
    let reviewed = zcash_review_compact::inspect(payload, &fvk, tip)?;
    if reviewed.sighash != metadata[100..] || reviewed.pool != Pool::Ironwood {
        return Err(Refusal::Encoding);
    }
    Ok(reviewed)
}

#[cfg(test)]
#[path = "../../../wasm/src/hardware_zcash_review.rs"]
pub(crate) mod projection;

#[cfg(test)]
mod tests {
    extern crate alloc;

    use alloc::vec::Vec;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::Value;

    fn compact_vector(vector: &Value) -> Vec<u8> {
        let expiry = u32::try_from(vector["expiry_height"].as_u64().unwrap()).unwrap();
        let mut bytes = (expiry - 20).to_le_bytes().to_vec();
        bytes.extend(hex::decode(vector["fvk"].as_str().unwrap()).unwrap());
        bytes.extend(hex::decode(vector["sighash"].as_str().unwrap()).unwrap());
        let serialized = STANDARD.decode(vector["pczt"].as_str().unwrap()).unwrap();
        bytes.extend(super::projection::project(&serialized).unwrap().as_slice());
        bytes
    }

    #[test]
    fn embedded_fixture_matches_the_browser_engine_vector() {
        let cases: Vec<Value> = serde_json::from_str(include_str!(
            "../../../wasm/src/testdata/sighash-vectors.json"
        ))
        .unwrap();
        let vector = cases
            .iter()
            .find(|row| row["name"] == "ironwood v6, test network after NU7")
            .unwrap();
        let bytes = compact_vector(vector);
        assert_eq!(super::VECTOR, bytes);
        let review = super::review_fixture().unwrap();
        assert_eq!(review.amount, 100_000);
        assert_eq!(review.change, 890_000);
        assert_eq!(review.fee, 10_000);
        assert!(review.memo.is_none());

        let serialized = STANDARD.decode(vector["pczt"].as_str().unwrap()).unwrap();
        let fvk = orchard::keys::FullViewingKey::from_bytes(
            &hex::decode(vector["fvk"].as_str().unwrap())
                .unwrap()
                .try_into()
                .unwrap(),
        )
        .unwrap();
        let reference =
            crate::zcash_review::inspect(&serialized, &fvk, review.expiry - 20).unwrap();
        assert_eq!(review.recipient, reference.recipient);
        assert_eq!(review.spends, reference.spends);
        assert_eq!(review.sighash, reference.sighash);
    }

    #[test]
    fn rejects_changed_review_bytes_before_producing_a_signed_target() {
        let saved = super::VECTOR;
        let mut tampered = saved.to_vec();
        // Mutate the enrolled key, reviewed effects, and authorized ZIP-244 digest independently.
        for offset in [4, 100, 132 + 56 + 2 * 32, saved.len() - 1] {
            tampered[offset] ^= 1;
            assert!(super::review_vector(&tampered).is_err());
            tampered[offset] ^= 1;
        }
        assert!(super::review_vector(&saved[..saved.len() - 1]).is_err());
        tampered.push(0);
        assert!(super::review_vector(&tampered).is_err());
    }
}
