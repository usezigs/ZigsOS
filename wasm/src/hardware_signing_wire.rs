//! Canonical hardware signing exchanges use the pinned suite's public commitments and shares.

use crate::hardware_frost_core::{round1::SigningCommitments, round2::SignatureShare, Ciphersuite};
use serde::{de::DeserializeOwned, Serialize};

const MAX_ACTIONS: usize = 4;
const MAX_JSON_BYTES: usize = 4096;
const COMMITMENT_BYTES: usize = 69;
const SHARE_BYTES: usize = 32;

type Result<T> = core::result::Result<T, String>;

fn invalid() -> String {
    "Invalid hardware signing contribution".into()
}

fn decode<T: Serialize>(
    input: &str,
    size: usize,
    parse: impl Fn(&[u8]) -> Result<T>,
) -> Result<String> {
    let count = input.len() / (size * 2);
    if !(1..=MAX_ACTIONS).contains(&count)
        || input.len() != count * size * 2
        || !input
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(invalid());
    }
    let bytes = hex::decode(input).map_err(|_| invalid())?;
    let records = bytes
        .chunks_exact(size)
        .map(parse)
        .collect::<Result<Vec<_>>>()?;
    serde_json::to_string(&records).map_err(|_| invalid())
}

fn encode<T: DeserializeOwned>(
    input: &str,
    size: usize,
    serialize: impl Fn(T) -> Result<Vec<u8>>,
) -> Result<String> {
    if input.len() > MAX_JSON_BYTES {
        return Err(invalid());
    }
    let records = serde_json::from_str::<Vec<T>>(input).map_err(|_| invalid())?;
    if !(1..=MAX_ACTIONS).contains(&records.len()) {
        return Err(invalid());
    }
    let mut bytes = Vec::with_capacity(records.len() * size);
    for record in records {
        let wire = serialize(record)?;
        if wire.len() != size {
            return Err(invalid());
        }
        bytes.extend(wire);
    }
    Ok(hex::encode(bytes))
}

pub(crate) fn commitment<C: Ciphersuite>(raw: &[u8]) -> Result<SigningCommitments<C>> {
    let value = SigningCommitments::deserialize(raw).map_err(|_| invalid())?;
    if value.serialize().as_deref() != Ok(raw) {
        return Err(invalid());
    }
    Ok(value)
}

fn share<C: Ciphersuite>(raw: &[u8]) -> Result<SignatureShare<C>> {
    let value = SignatureShare::deserialize(raw).map_err(|_| invalid())?;
    if value.serialize().as_slice() != raw {
        return Err(invalid());
    }
    Ok(value)
}

pub fn convert<C: Ciphersuite>(operation: &str, input: &str) -> Result<String> {
    match operation {
        "decode-commitments" => decode(input, COMMITMENT_BYTES, commitment::<C>),
        "decode-shares" => decode(input, SHARE_BYTES, share::<C>),
        "encode-commitments" => encode(input, COMMITMENT_BYTES, |value: SigningCommitments<C>| {
            value.serialize().map_err(|_| invalid())
        }),
        "encode-shares" => encode(input, SHARE_BYTES, |value: SignatureShare<C>| {
            Ok(value.serialize())
        }),
        _ => Err(invalid()),
    }
}
