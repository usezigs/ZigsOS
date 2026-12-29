//! Read-only compact transaction preview for the native lightwalletd transport.

use std::collections::HashSet;

use orchard::{keys::Scope, note_encryption::{CompactAction, IronwoodDomain}};
use zcash_client_backend::proto::{
    compact_formats::CompactTx,
    service::{GetMempoolTxRequest, PoolType},
};
use zcash_note_encryption::try_compact_note_decryption;
use zcash_protocol::TxId;

use super::*;
use crate::{memo::commitment_bytes, snapshot::decode_note};

const ACTION_LIMIT: usize = 20_000;
const MAX_COMPACT_TX: usize = 2_000_000;

pub(super) fn request(_: &[Value]) -> R<String> {
    let request = GetMempoolTxRequest {
        exclude_txid_suffixes: Vec::new(),
        pool_types: vec![PoolType::Ironwood as i32],
    };
    Ok(B64.encode(request.encode_to_vec()))
}

pub(super) fn inspect(a: &[Value]) -> R<String> {
    let (net, key) = chain::decode_ufvk(s(a, 0)?)?;
    ensure(net == network(s(a, 1)?)?, "Different network for incoming preview.")?;
    let ivk = key.orchard().ok_or("The wallet has no shielded viewing key.")?.to_ivk(Scope::External);
    let prepared = ivk.prepare();
    let frames = list(a, 2)?;
    let budget = usize::try_from(u(a, 3)?).map_err(e("preview action budget"))?;
    ensure(frames.len() <= 16 && budget <= ACTION_LIMIT, "Incoming preview limit exceeded.")?;
    let mut remaining = budget;
    let mut matched = Vec::new();
    for frame in frames {
        if remaining == 0 { break; }
        let b64 = frame.as_str().ok_or("Invalid compact transaction.")?;
        ensure(b64.len() <= MAX_COMPACT_TX.div_ceil(3) * 4, "Compact transaction is too large.")?;
        let raw = B64.decode(b64).map_err(e("Compact transaction encoding"))?;
        ensure(raw.len() <= MAX_COMPACT_TX, "Compact transaction is too large.")?;
        let tx = CompactTx::decode(raw.as_slice()).map_err(e("Compact transaction"))?;
        let room = remaining;
        remaining = remaining.saturating_sub(tx.ironwood_actions.len());
        let Ok(txid) = <[u8; 32]>::try_from(tx.txid.as_slice()) else { continue; };
        let txid = TxId::from_bytes(txid).to_string();
        let notes: Vec<Value> = tx.ironwood_actions.iter().take(room).filter_map(|raw| {
            let action = CompactAction::try_from(raw).ok()?;
            let domain = IronwoodDomain::for_compact_action(&action);
            let (note, _) = try_compact_note_decryption(&domain, &prepared, &action)?;
            let value = note.value().inner();
            (value > 0 && value <= MAX_MONEY).then(|| json!({
                "value": value,
                "commitment": hex::encode(commitment_bytes(&note)),
            }))
        }).collect();
        matched.push(json!({"txid": txid, "notes": notes}));
    }
    Ok(json!({"remaining": remaining, "matched": matched}).to_string())
}

pub(super) fn unmined(a: &[Value]) -> R<String> {
    let candidates = list(a, 1)?;
    ensure(candidates.len() <= ACTION_LIMIT, "Incoming preview limit exceeded.")?;
    if candidates.is_empty() { return Ok("[]".into()); }
    let snapshot: Value = from_json(&native::snapshot(s(a, 0)?)?, "wallet snapshot")?;
    let mut mined = HashSet::new();
    let mut held = HashSet::new();
    for row in snapshot["notes"].as_array().ok_or("Missing scanned notes.")? {
        mined.insert(row["txid"].as_str().ok_or("Missing scanned transaction ID.")?);
        let note = decode_note(row["note"].as_str().ok_or("Missing scanned note.")?)?;
        held.insert(hex::encode(commitment_bytes(&note)));
    }
    let mut accepted = Vec::new();
    for row in candidates {
        let txid = row["txid"].as_str().ok_or("Missing candidate transaction ID.")?;
        let commitment = row["commitment"].as_str().ok_or("Missing candidate commitment.")?;
        if !mined.contains(txid) && held.insert(commitment.to_string()) { accepted.push(row); }
    }
    Ok(json!(accepted).to_string())
}
