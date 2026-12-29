//! Project a canonical PCZT into the device's single-pool review format.

extern crate alloc;

use alloc::vec::Vec;
use ff::PrimeField;
use orchard::pczt::{Action, Bundle};
use pczt::{
    roles::verifier::{OrchardError, Verifier},
    Pczt,
};
use zcash_protocol::{
    consensus::{BranchId, OrchardProtocolRevision},
    constants::{V5_VERSION_GROUP_ID, V6_VERSION_GROUP_ID},
};
use zeroize::Zeroizing;

pub const MAX_PCZT_BYTES: usize = 64 * 1024;
const MAX_PROJECTION_BYTES: usize = 4_608;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    Unsupported,
    MissingOpening,
}

fn profile(pczt: &Pczt) -> Result<[u8; 2], Refusal> {
    let global = pczt.global();
    if *global.coin_type() != 1
        || !global.proprietary().is_empty()
        || global.fallback_lock_time().is_some_and(|time| time != 0)
        || *global.expiry_height() == 0
        || !pczt.transparent().inputs().is_empty()
        || !pczt.transparent().outputs().is_empty()
        || !pczt.sapling().spends().is_empty()
        || !pczt.sapling().outputs().is_empty()
    {
        return Err(Refusal::Unsupported);
    }
    let revision = BranchId::try_from(*global.consensus_branch_id())
        .ok()
        .and_then(|branch| branch.orchard_protocol_revision())
        .ok_or(Refusal::Unsupported)?;
    let actions = (
        pczt.orchard().actions().len(),
        pczt.ironwood().actions().len(),
    );
    match (*global.tx_version(), *global.version_group_id(), actions) {
        (5, V5_VERSION_GROUP_ID, (2..=4, 0)) => Ok([5, 1]),
        (6, V6_VERSION_GROUP_ID, (2..=4, 0)) if revision >= OrchardProtocolRevision::V3 => {
            Ok([6, 1])
        }
        (6, V6_VERSION_GROUP_ID, (0, 2..=4)) if revision >= OrchardProtocolRevision::V3 => {
            Ok([6, 2])
        }
        _ => Err(Refusal::Unsupported),
    }
}

fn append_spend(bytes: &mut Vec<u8>, action: &Action, value: u64) -> Result<(), Refusal> {
    let spend = action.spend();
    let missing = Refusal::MissingOpening;
    if value == 0 {
        let sig = spend.spend_auth_sig().as_ref().ok_or(missing)?;
        bytes.extend(<[u8; 64]>::from(sig));
    } else {
        bytes.extend(spend.rho().ok_or(missing)?.to_bytes());
        bytes.extend(spend.recipient().ok_or(missing)?.to_raw_address_bytes());
        bytes.extend(spend.rseed().as_ref().ok_or(missing)?.as_bytes());
        bytes.extend(spend.alpha().ok_or(missing)?.to_repr());
    }
    Ok(())
}

fn append_action(bytes: &mut Vec<u8>, action: &Action) -> Result<(), Refusal> {
    let spend = action.spend();
    let output = action.output();
    let cipher = output.encrypted_note();
    let missing = Refusal::MissingOpening;
    let input_value = spend.value().ok_or(missing)?.inner();
    bytes.extend(action.cv_net().to_bytes());
    bytes.extend(spend.nullifier().to_bytes());
    bytes.extend(<[u8; 32]>::from(spend.rk()));
    bytes.extend(output.cmx().to_bytes());
    bytes.extend(cipher.epk_bytes);
    bytes.extend(cipher.enc_ciphertext.0);
    bytes.extend(cipher.out_ciphertext);
    bytes.extend(input_value.to_le_bytes());
    bytes.extend(output.value().ok_or(missing)?.inner().to_le_bytes());
    bytes.extend(action.rcv().as_ref().ok_or(missing)?.to_bytes());
    append_spend(bytes, action, input_value)?;
    bytes.extend(output.recipient().ok_or(missing)?.to_raw_address_bytes());
    bytes.extend(output.rseed().as_ref().ok_or(missing)?.as_bytes());
    Ok(())
}

fn append_bundle(bytes: &mut Vec<u8>, bundle: &Bundle) -> Result<(), Refusal> {
    let flags = bundle.flags();
    if !flags.spends_enabled() || !flags.outputs_enabled() || !flags.cross_address_enabled() {
        return Err(Refusal::Unsupported);
    }
    let value_sum = i64::try_from(*bundle.value_sum()).map_err(|_| Refusal::Encoding)?;
    bytes.push(bundle.flag_byte());
    bytes.extend(value_sum.to_le_bytes());
    bytes.extend(bundle.anchor().to_bytes());
    bytes.push(u8::try_from(bundle.actions().len()).map_err(|_| Refusal::Encoding)?);
    for action in bundle.actions() {
        append_action(bytes, action)?;
    }
    Ok(())
}

/// Carries only payment effects and note openings. The device independently validates them
/// against its enrolled key and chain state before it renders a review or authorizes signing.
pub fn project(serialized: &[u8]) -> Result<Zeroizing<Vec<u8>>, Refusal> {
    if serialized.is_empty() || serialized.len() > MAX_PCZT_BYTES {
        return Err(Refusal::Encoding);
    }
    let pczt = Pczt::parse(serialized).map_err(|_| Refusal::Encoding)?;
    let canonical = Zeroizing::new(pczt.clone().serialize().map_err(|_| Refusal::Encoding)?);
    if canonical.as_slice() != serialized {
        return Err(Refusal::Encoding);
    }
    drop(canonical);
    let profile = profile(&pczt)?;
    let mut bytes = Zeroizing::new(Vec::with_capacity(MAX_PROJECTION_BYTES));
    bytes.extend(b"ZRV1");
    bytes.extend(profile);
    bytes.extend(pczt.global().consensus_branch_id().to_le_bytes());
    bytes.extend(pczt.global().expiry_height().to_le_bytes());
    let verifier = Verifier::new(pczt);
    let append = |bundle: &Bundle| append_bundle(&mut bytes, bundle).map_err(OrchardError::Custom);
    let parsed = if profile[1] == 2 {
        verifier.with_ironwood(append)
    } else {
        verifier.with_orchard(append)
    };
    parsed.map_err(|error| match error {
        OrchardError::Custom(refusal) => refusal,
        _ => Refusal::Encoding,
    })?;
    if bytes.len() > MAX_PROJECTION_BYTES {
        return Err(Refusal::Encoding);
    }
    Ok(bytes)
}
