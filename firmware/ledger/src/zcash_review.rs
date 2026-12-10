//! Ledger review for the bounded shielded Zcash Testnet payment profile.

extern crate alloc;

use alloc::{collections::BTreeSet, string::String, vec::Vec};
use ff::PrimeField;
use orchard::{
    keys::{FullViewingKey, Scope},
    pczt::Bundle,
    Address,
};
use pczt::{
    roles::verifier::{OrchardError, Verifier},
    Pczt,
};
use zcash_keys::address::UnifiedAddress;
use zcash_primitives::transaction::{
    sighash::{PrecomputedSighashData, SignableInput},
    TxVersion,
};
use zcash_protocol::{
    consensus::{BlockHeight, BranchId, Network},
    memo::{Memo, MemoBytes},
};

const MAX_BYTES: usize = 8_192;
const MAX_ACTIONS: usize = 4;
const MAX_MEMO_BYTES: usize = 96;
const ZIP_317_MARGINAL_FEE: u64 = 5_000;
const MINIMUM_ACTIONS: usize = 2;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    Unsupported,
    Network,
    Expiry,
    Spend,
    Output,
    Fee,
    Memo,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pool {
    Orchard,
    Ironwood,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpendTarget {
    pub action: usize,
    pub alpha: [u8; 32],
    pub randomized_key: [u8; 32],
}

pub struct Review {
    pub pool: Pool,
    pub recipient: String,
    pub amount: u64,
    pub change: u64,
    pub fee: u64,
    pub expiry: u32,
    pub memo: Option<String>,
    pub sighash: [u8; 32],
    pub spends: Vec<SpendTarget>,
}

struct Output {
    index: usize,
    address: Address,
    value: u64,
}

#[derive(Default)]
struct Checked {
    inputs: u64,
    actions: usize,
    spends: Vec<SpendTarget>,
    outputs: Vec<Output>,
}

/// Use the enrolled viewing key and a height authenticated to the device's network policy.
pub fn inspect(bytes: &[u8], fvk: &FullViewingKey, tip: u32) -> Result<Review, Refusal> {
    let (pczt, pool) = shielded_pczt(bytes)?;
    check_expiry(&pczt, tip)?;
    inspect_verified_profile(pczt, pool, fvk)
}

fn shielded_pczt(bytes: &[u8]) -> Result<(Pczt, Pool), Refusal> {
    if bytes.len() > MAX_BYTES {
        return Err(Refusal::Encoding);
    }
    let pczt = Pczt::parse(bytes).map_err(|_| Refusal::Encoding)?;
    if pczt.clone().serialize().map_err(|_| Refusal::Encoding)? != bytes {
        return Err(Refusal::Encoding);
    }
    if *pczt.global().coin_type() != 1 {
        return Err(Refusal::Network);
    }
    if !pczt.transparent().inputs().is_empty()
        || !pczt.transparent().outputs().is_empty()
        || !pczt.sapling().spends().is_empty()
        || !pczt.sapling().outputs().is_empty()
        || !pczt.global().proprietary().is_empty()
        || pczt
            .global()
            .fallback_lock_time()
            .is_some_and(|height| height != 0)
    {
        return Err(Refusal::Unsupported);
    }
    let orchard = pczt.orchard().actions().len();
    let ironwood = pczt.ironwood().actions().len();
    let pool = match (*pczt.global().tx_version(), orchard, ironwood) {
        (5 | 6, 1..=MAX_ACTIONS, 0) => Pool::Orchard,
        (6, 0, 1..=MAX_ACTIONS) => Pool::Ironwood,
        _ => return Err(Refusal::Unsupported),
    };
    Ok((pczt, pool))
}

fn check_expiry(pczt: &Pczt, tip: u32) -> Result<(), Refusal> {
    let expiry = *pczt.global().expiry_height();
    let next = tip.checked_add(1).ok_or(Refusal::Expiry)?;
    if expiry < next.saturating_add(3) {
        return Err(Refusal::Expiry);
    }
    let network = Network::TestNetwork;
    let branch = BranchId::for_height(&network, BlockHeight::from_u32(next));
    let end_branch = BranchId::for_height(&network, BlockHeight::from_u32(expiry));
    if u32::from(branch) != *pczt.global().consensus_branch_id() || branch != end_branch {
        return Err(Refusal::Expiry);
    }
    // Maximum two days from the authenticated tip, as in the software approval window.
    let fast = branch == BranchId::Nu7;
    let block_seconds = if fast { 25 } else { 75 };
    if expiry - next > 2 * 24 * 3_600 / block_seconds {
        return Err(Refusal::Expiry);
    }
    Ok(())
}

fn inspect_verified_profile(
    pczt: Pczt,
    pool: Pool,
    fvk: &FullViewingKey,
) -> Result<Review, Refusal> {
    let expiry = *pczt.global().expiry_height();
    let mut checked = Checked::default();
    let check = |bundle: &Bundle| -> Result<(), OrchardError<Refusal>> {
        check_actions(bundle, fvk, &mut checked).map_err(OrchardError::Custom)
    };
    let verifier = Verifier::new(pczt);
    let verified = match pool {
        Pool::Orchard => verifier.with_orchard(check),
        Pool::Ironwood => verifier.with_ironwood(check),
    }
    .map_err(|failure| match failure {
        OrchardError::Custom(reason) => reason,
        _ => Refusal::Encoding,
    })?;
    let tx = verified
        .finish()
        .into_effects()
        .map_err(|_| Refusal::Encoding)?;
    if !matches!(tx.version(), TxVersion::V5 | TxVersion::V6) {
        return Err(Refusal::Unsupported);
    }
    let bundle = match pool {
        Pool::Orchard => tx.orchard_bundle(),
        Pool::Ironwood => tx.ironwood_bundle(),
    }
    .ok_or(Refusal::Unsupported)?;
    let (payment, change, memo) = recover_outputs(bundle, fvk, &checked)?;
    let fee = checked
        .inputs
        .checked_sub(payment.value.checked_add(change).ok_or(Refusal::Fee)?)
        .ok_or(Refusal::Fee)?;
    let standard = ZIP_317_MARGINAL_FEE * checked.actions.max(MINIMUM_ACTIONS) as u64;
    if fee != standard {
        return Err(Refusal::Fee);
    }
    let address = UnifiedAddress::from_receivers(Some(payment.address), None, None, None)
        .ok_or(Refusal::Output)?
        .encode(&Network::TestNetwork);
    let pre = PrecomputedSighashData::new_zip244(tx).map_err(|_| Refusal::Encoding)?;
    Ok(Review {
        pool,
        recipient: address,
        amount: payment.value,
        change,
        fee,
        expiry,
        memo,
        sighash: *pre.signature_hash(&SignableInput::Shielded).as_ref(),
        spends: checked.spends,
    })
}

fn check_actions(
    bundle: &Bundle,
    fvk: &FullViewingKey,
    checked: &mut Checked,
) -> Result<(), Refusal> {
    let mut nullifiers = BTreeSet::new();
    checked.actions = bundle.actions().len();
    for (index, action) in bundle.actions().iter().enumerate() {
        action.verify_cv_net().map_err(|_| Refusal::Encoding)?;
        let spend = action.spend();
        let value = spend.value().ok_or(Refusal::Spend)?.inner();
        if !nullifiers.insert(spend.nullifier().to_bytes()) {
            return Err(Refusal::Spend);
        }
        if value > 0 {
            if spend.spend_auth_sig().is_some() {
                return Err(Refusal::Spend);
            }
            spend.verify_rk(Some(fvk)).map_err(|_| Refusal::Spend)?;
            spend
                .verify_nullifier(Some(fvk))
                .map_err(|_| Refusal::Spend)?;
            let alpha = spend.alpha().ok_or(Refusal::Spend)?;
            checked.spends.push(SpendTarget {
                action: index,
                alpha: alpha.to_repr(),
                randomized_key: spend.rk().into(),
            });
            checked.inputs = checked.inputs.checked_add(value).ok_or(Refusal::Spend)?;
        } else if spend.spend_auth_sig().is_none() {
            return Err(Refusal::Spend);
        }
        let output = action.output();
        let value = output.value().ok_or(Refusal::Output)?.inner();
        if value > 0 {
            output
                .verify_note_commitment(spend)
                .map_err(|_| Refusal::Output)?;
            let address = *output.recipient().as_ref().ok_or(Refusal::Output)?;
            checked.outputs.push(Output {
                index,
                address,
                value,
            });
        }
    }
    if checked.spends.is_empty() || checked.outputs.is_empty() || checked.outputs.len() > 2 {
        return Err(Refusal::Unsupported);
    }
    Ok(())
}

fn recover_outputs<'a, A: orchard::bundle::Authorization, V>(
    bundle: &orchard::Bundle<A, V>,
    fvk: &FullViewingKey,
    checked: &'a Checked,
) -> Result<(&'a Output, u64, Option<String>), Refusal> {
    let external = fvk.address_at(0u32, Scope::External);
    let change_address = fvk.address_at(0u32, Scope::Internal);
    let ovks = [fvk.to_ovk(Scope::External), fvk.to_ovk(Scope::Internal)];
    let found = bundle.recover_outputs_with_ovks(&ovks);
    let mut payment = None;
    let mut change = 0;
    for output in &checked.outputs {
        let (_, _, note, address, field) = found
            .iter()
            .find(|(index, ..)| *index == output.index)
            .ok_or(Refusal::Output)?;
        if *address != output.address || note.value().inner() != output.value {
            return Err(Refusal::Output);
        }
        let memo = decode_memo(field)?;
        if output.address == change_address && change == 0 && memo.is_none() {
            change = output.value;
        } else if output.address != external
            && output.address != change_address
            && payment.is_none()
        {
            payment = Some((output, memo));
        } else {
            return Err(Refusal::Output);
        }
    }
    let (output, memo) = payment.ok_or(Refusal::Output)?;
    Ok((output, change, memo))
}

fn decode_memo(field: &[u8; 512]) -> Result<Option<String>, Refusal> {
    let field = MemoBytes::from_bytes(field).map_err(|_| Refusal::Memo)?;
    match Memo::try_from(&field).map_err(|_| Refusal::Memo)? {
        Memo::Empty => Ok(None),
        Memo::Text(text) if text.is_empty() => Ok(None),
        Memo::Text(text) if text.len() <= MAX_MEMO_BYTES => Ok(Some(String::from(text))),
        _ => Err(Refusal::Memo),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::Value;

    fn vector(label: &str) -> (Value, Vec<u8>, FullViewingKey) {
        let cases: Vec<Value> = serde_json::from_str(include_str!(
            "../../../wasm/src/testdata/sighash-vectors.json"
        ))
        .unwrap();
        let vector = cases.into_iter().find(|row| row["name"] == label).unwrap();
        let bytes = STANDARD.decode(vector["pczt"].as_str().unwrap()).unwrap();
        let fvk_hex = vector["fvk"].as_str().unwrap();
        let fvk_bytes =
            core::array::from_fn(|i| u8::from_str_radix(&fvk_hex[2 * i..2 * i + 2], 16).unwrap());
        let fvk = FullViewingKey::from_bytes(&fvk_bytes).unwrap();
        (vector, bytes, fvk)
    }

    fn hex32(json: &Value) -> [u8; 32] {
        let value = json.as_str().unwrap();
        core::array::from_fn(|i| u8::from_str_radix(&value[2 * i..2 * i + 2], 16).unwrap())
    }

    #[test]
    fn ironwood_testnet_review_matches_the_existing_engine_sighash() {
        let (vector, bytes, fvk) = vector("ironwood v6, test network after NU7");
        let expiry = u32::try_from(vector["expiry_height"].as_u64().unwrap()).unwrap();
        let review = inspect(&bytes, &fvk, expiry - 20).unwrap_or_else(|e| panic!("{e:?}"));
        assert_eq!(review.sighash, hex32(&vector["sighash"]));
        assert_eq!(review.pool, Pool::Ironwood);
        assert!(review.recipient.starts_with("utest"));
        assert!(review.amount > 0);
        assert_eq!(review.fee, 10_000);
        assert_eq!(review.spends.len(), 1);
    }

    #[test]
    fn orchard_reference_has_the_same_action_target_as_the_engine() {
        let (vector, bytes, fvk) = vector("orchard v5, test chain");
        // This is a local consensus fixture. Its height must pass the separate policy
        // check before the public review entry point can accept it.
        let (pczt, pool) = shielded_pczt(&bytes).unwrap();
        let review = inspect_verified_profile(pczt, pool, &fvk).unwrap_or_else(|e| panic!("{e:?}"));
        assert_eq!(review.sighash, hex32(&vector["sighash"]));
        assert_eq!(review.pool, Pool::Orchard);
    }

    #[test]
    fn refuses_expired_wrong_network_and_multiple_recipients() {
        let (fixture, bytes, fvk) = vector("ironwood v6, test network after NU7");
        let expiry = u32::try_from(fixture["expiry_height"].as_u64().unwrap()).unwrap();
        assert_eq!(inspect(&bytes, &fvk, expiry).err(), Some(Refusal::Expiry));

        let (_, bytes, fvk) = vector("ironwood v6, mainnet before NU7");
        assert_eq!(
            inspect(&bytes, &fvk, expiry - 20).err(),
            Some(Refusal::Network)
        );

        let (_, bytes, fvk) = vector("ironwood v6, 4 recipients, test chain");
        assert_eq!(
            inspect(&bytes, &fvk, expiry - 20).err(),
            Some(Refusal::Encoding)
        );
    }
}
