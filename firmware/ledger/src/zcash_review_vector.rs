//! Published Ironwood reference PCZT used with the isolated review fixture image.

use orchard::keys::FullViewingKey;

use crate::{
    zcash_review::{Pool, Refusal, Review},
    zcash_review_compact,
};

const VECTOR: &[u8] = include_bytes!("../vectors/zcash-ironwood-review.bin");

pub fn review_fixture() -> Result<Review, Refusal> {
    review_vector(VECTOR)
}

/// The fixture image accepts only the known public review payload.
pub fn review_uploaded_fixture(payload: &[u8]) -> Result<Review, Refusal> {
    let (metadata, expected) = VECTOR.split_at(132);
    if payload != expected {
        return Err(Refusal::Encoding);
    }
    review_projection(metadata, payload)
}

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
mod tests {
    extern crate alloc;

    use alloc::vec::Vec;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use ff::PrimeField;
    use orchard::pczt::{Action, Bundle};
    use pczt::{roles::verifier::Verifier, Pczt};
    use serde_json::Value;

    fn append_spend(bytes: &mut Vec<u8>, action: &Action) {
        let spend = action.spend();
        if spend.value().unwrap().inner() == 0 {
            bytes.extend(<[u8; 64]>::from(spend.spend_auth_sig().as_ref().unwrap()));
            return;
        }
        bytes.extend(spend.rho().unwrap().to_bytes());
        bytes.extend(spend.recipient().unwrap().to_raw_address_bytes());
        bytes.extend(spend.rseed().as_ref().unwrap().as_bytes());
        bytes.extend(spend.alpha().unwrap().to_repr());
    }

    fn append_action(bytes: &mut Vec<u8>, action: &Action) {
        let spend = action.spend();
        let output = action.output();
        let cipher = output.encrypted_note();
        bytes.extend(action.cv_net().to_bytes());
        bytes.extend(spend.nullifier().to_bytes());
        bytes.extend(<[u8; 32]>::from(spend.rk()));
        bytes.extend(output.cmx().to_bytes());
        bytes.extend(cipher.epk_bytes);
        bytes.extend(cipher.enc_ciphertext.0);
        bytes.extend(cipher.out_ciphertext);
        bytes.extend(spend.value().unwrap().inner().to_le_bytes());
        bytes.extend(output.value().unwrap().inner().to_le_bytes());
        bytes.extend(action.rcv().as_ref().unwrap().to_bytes());
        append_spend(bytes, action);
        bytes.extend(output.recipient().unwrap().to_raw_address_bytes());
        bytes.extend(output.rseed().as_ref().unwrap().as_bytes());
    }

    fn append_bundle(bytes: &mut Vec<u8>, bundle: &Bundle) {
        bytes.push(bundle.flag_byte());
        bytes.extend(i64::try_from(*bundle.value_sum()).unwrap().to_le_bytes());
        bytes.extend(bundle.anchor().to_bytes());
        bytes.push(u8::try_from(bundle.actions().len()).unwrap());
        for action in bundle.actions() {
            append_action(bytes, action);
        }
    }

    fn compact_vector(vector: &Value) -> Vec<u8> {
        let expiry = u32::try_from(vector["expiry_height"].as_u64().unwrap()).unwrap();
        let mut bytes = (expiry - 20).to_le_bytes().to_vec();
        bytes.extend(hex::decode(vector["fvk"].as_str().unwrap()).unwrap());
        bytes.extend(hex::decode(vector["sighash"].as_str().unwrap()).unwrap());
        let serialized = STANDARD.decode(vector["pczt"].as_str().unwrap()).unwrap();
        let pczt = Pczt::parse(&serialized).unwrap();
        bytes.extend(b"ZRV1");
        bytes.extend([6, 2]);
        bytes.extend(pczt.global().consensus_branch_id().to_le_bytes());
        bytes.extend(expiry.to_le_bytes());
        Verifier::new(pczt)
            .with_ironwood::<(), _>(|bundle| {
                append_bundle(&mut bytes, bundle);
                Ok(())
            })
            .unwrap();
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
