//! Binary FROST records shared by the software wallet engines and the Ledger ceremony.

use crate::hardware_frost_core::{
    keys::{dkg, PublicKeyPackage},
    Ciphersuite,
};
use serde::de::DeserializeOwned;
use serde::Serialize;
use zeroize::Zeroizing;

const ROUND_ONE_BYTES: usize = 135;
const ROUND_TWO_BYTES: usize = 37;
const MAX_JSON_BYTES: usize = 4096;

type Result<T> = core::result::Result<T, String>;

fn invalid() -> String {
    "Invalid hardware ceremony package".into()
}

fn json<T: DeserializeOwned>(input: &str) -> Result<T> {
    if input.len() > MAX_JSON_BYTES {
        return Err(invalid());
    }
    serde_json::from_str(input).map_err(|_| invalid())
}

fn encoded<T: Serialize>(value: &T) -> Result<String> {
    serde_json::to_string(value).map_err(|_| invalid())
}

fn inbound(input: &str, expected: usize) -> Result<Vec<u8>> {
    if input.len() != expected * 2 || !input.bytes().all(|digit| {
        digit.is_ascii_digit() || (b'a'..=b'f').contains(&digit)
    }) {
        return Err(invalid());
    }
    hex::decode(input).map_err(|_| invalid())
}

fn broadcast<C: Ciphersuite>(input: &str) -> Result<String> {
    let bytes = inbound(input, ROUND_ONE_BYTES)?;
    // Bound the postcard vector of commitments and proof before deserializing.
    if bytes[5] != 2 || bytes[70] != 64 {
        return Err(invalid());
    }
    let package = dkg::round1::Package::<C>::deserialize(&bytes).map_err(|_| invalid())?;
    if package.serialize().as_deref() != Ok(bytes.as_slice()) {
        return Err(invalid());
    }
    encoded(&package)
}

/// Round-two preimages here belong to the software seat that calls the wallet engine.
pub fn convert<C: Ciphersuite>(operation: &str, input: &str) -> Result<String> {
    match operation {
        "encode-broadcast" => dkg::round1::Package::<C>::serialize(&json(input)?)
            .map(hex::encode).map_err(|_| invalid()),
        "decode-broadcast" => broadcast::<C>(input),
        "encode-contribution" => {
            let bytes = dkg::round2::Package::<C>::serialize(&json(input)?)
                .map(Zeroizing::new).map_err(|_| invalid())?;
            Ok(hex::encode(bytes.as_slice()))
        }
        "decode-contribution" => {
            let bytes = Zeroizing::new(inbound(input, ROUND_TWO_BYTES)?);
            let package = dkg::round2::Package::<C>::deserialize(&bytes).map_err(|_| invalid())?;
            encoded(&package)
        }
        "encode-public-package" => PublicKeyPackage::<C>::serialize(&json(input)?)
            .map(hex::encode).map_err(|_| invalid()),
        _ => Err(invalid()),
    }
}
