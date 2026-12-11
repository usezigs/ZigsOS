//! ZIP 2005 viewing authority for an existing threshold RedPallas group.

extern crate alloc;

use alloc::string::String;
use blake2b_simd::Params;
use ff::{FromUniformBytes, PrimeField};
use orchard::{
    keys::{FullViewingKey, SpendValidatingKey, SpendingKey},
    primitives::redpallas::{self, SpendAuth},
};

type R<T> = Result<T, String>;
pub(crate) const QK_CONTEXT: &str = "Zcash ZIP 2005 qk-derivation v1";

/// PRF^expand_k(t) = BLAKE2b-512("Zcash_ExpandSeed", k || t).
pub(crate) fn prf_expand(k: &[u8; 32], t: &[&[u8]]) -> [u8; 64] {
    let mut h = Params::new()
        .hash_length(64)
        .personal(b"Zcash_ExpandSeed")
        .to_state();
    h.update(k);
    for part in t {
        h.update(part);
    }
    h.finalize().as_bytes().try_into().expect("64-byte hash")
}

/// ToScalar^Orchard: 64 bytes as a little-endian integer, reduced modulo r_P, as 32 bytes.
/// orchard exports no field types. `pin` has the Pallas scalar in its signature, so it fixes `S`.
fn to_scalar<S: FromUniformBytes<64> + PrimeField>(
    _pin: fn(&SpendValidatingKey, &S) -> redpallas::VerificationKey<SpendAuth>,
    x: &[u8; 64],
) -> [u8; 32] {
    S::from_uniform_bytes(x)
        .to_repr()
        .as_ref()
        .try_into()
        .expect("32-byte scalar")
}

pub(crate) fn to_scalar_orchard(x: &[u8; 64]) -> [u8; 32] {
    to_scalar(SpendValidatingKey::randomize, x)
}

/// H^nk(sk) = ToBase^Orchard(PRF^expand_sk([0x07])). It does not depend on `use_qsk`, so this
/// takes the value from orchard's own derivation. The ask that orchard also derives is dropped.
pub(crate) fn h_nk(sk: &[u8; 32]) -> R<[u8; 32]> {
    let key = Option::<SpendingKey>::from(SpendingKey::from_bytes(*sk))
        .ok_or("sk is not a valid spending key")?;
    Ok(FullViewingKey::from(&key).to_bytes()[32..64]
        .try_into()
        .expect("32 bytes"))
}

/// H^qsk(sk) = truncate_32(PRF^expand_sk([0x0C])).
pub(crate) fn h_qsk(sk: &[u8; 32]) -> [u8; 32] {
    prf_expand(sk, &[&[0x0C]])[..32]
        .try_into()
        .expect("32 bytes")
}

/// H^qk(qsk) = BLAKE3.derive_key("Zcash ZIP 2005 qk-derivation v1", qsk, 32).
pub(crate) fn h_qk(qsk: &[u8; 32]) -> [u8; 32] {
    blake3::derive_key(QK_CONTEXT, qsk)
}

/// H^rivk_ext_qk(ak, nk) = ToScalar^Orchard(PRF^expand_qk([0x0D] || ak || nk)).
pub(crate) fn h_rivk_ext(qk: &[u8; 32], ak: &[u8; 32], nk: &[u8; 32]) -> [u8; 32] {
    to_scalar_orchard(&prf_expand(qk, &[&[0x0D], ak, nk]))
}

/// The full viewing key for FROST group key `ak` and agreed `sk`. The internal keys follow from
/// orchard's own ZIP 32 derivation (domain 0x83 keyed by rivk_ext).
pub(crate) fn fvk_v2(ak: [u8; 32], sk: [u8; 32]) -> R<FullViewingKey> {
    if ak[31] & 0x80 != 0 {
        return Err("group key does not have even y".into());
    }
    SpendValidatingKey::from_bytes(&ak).ok_or("group key is not a valid ak")?;
    let nk = h_nk(&sk)?;
    let rivk_ext = h_rivk_ext(&h_qk(&h_qsk(&sk)), &ak, &nk);
    let mut raw = [0; 96];
    raw[..32].copy_from_slice(&ak);
    raw[32..64].copy_from_slice(&nk);
    raw[64..].copy_from_slice(&rivk_ext);
    FullViewingKey::from_bytes(&raw).ok_or_else(|| String::from("assembled FVK invalid"))
}
