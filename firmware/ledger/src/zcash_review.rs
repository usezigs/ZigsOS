//! Ledger review for the bounded shielded Zcash Testnet payment profile.

extern crate alloc;

use alloc::{collections::BTreeSet, string::String, vec::Vec};
use ff::PrimeField;
use orchard::{
    keys::{FullViewingKey, OutgoingViewingKey, Scope},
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
pub(crate) const MAX_ACTIONS: usize = 4;
const MAX_MEMO_BYTES: usize = 96;
pub(crate) const ZIP_317_MARGINAL_FEE: u64 = 5_000;
pub(crate) const MINIMUM_ACTIONS: usize = 2;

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

pub(crate) struct Output {
    pub(crate) index: usize,
    pub(crate) address: Address,
    pub(crate) value: u64,
}

#[derive(Default)]
struct Checked {
    inputs: u64,
    actions: usize,
    spends: Vec<SpendTarget>,
    outputs: Vec<Output>,
}

/// Derive locally from the committed viewing seed and the verified RedPallas group.
pub fn receiving_address(
    group: [u8; 32],
    seed: [u8; 32],
) -> Result<(FullViewingKey, String), Refusal> {
    let viewing_key = crate::zip2005::fvk_v2(group, seed).map_err(|_| Refusal::Output)?;
    let address = viewing_key.address_at(0u32, Scope::External);
    let canonical = UnifiedAddress::from_receivers(Some(address), None, None, None)
        .ok_or(Refusal::Output)?
        .encode(&Network::TestNetwork);
    Ok((viewing_key, canonical))
}

/// Recover the review key from the saved wallet and verify its original receiving receipt.
#[cfg(feature = "frost-reference")]
pub fn restore_viewing_key(
    group: [u8; 32],
    seed: [u8; 32],
    saved_addresses_hash: &[u8; 32],
    crypto: &impl crate::viewing_seed::ViewingCrypto,
) -> Result<FullViewingKey, Refusal> {
    use crate::{dkg_box::Suite, viewing_seed::addresses_hash};

    let (key, address) = receiving_address(group, seed)?;
    let derived = addresses_hash(crypto, Suite::Zcash, &[&address]).map_err(|_| Refusal::Output)?;
    if &derived != saved_addresses_hash {
        return Err(Refusal::Output);
    }
    Ok(key)
}

/// Check one published ZIP 2005 viewing-key fixture in the test app.
pub fn fixed_receive_vector() -> bool {
    let group = [
        0x26, 0x24, 0x73, 0xba, 0xab, 0x7c, 0x8f, 0xbf, 0x24, 0xc3, 0x9e, 0x0b, 0x2d, 0x2d, 0xd4,
        0x73, 0x6f, 0x7b, 0x74, 0xd7, 0xf3, 0xb6, 0xd3, 0x2d, 0x1e, 0x8c, 0x62, 0x42, 0x13, 0x68,
        0xad, 0x0e,
    ];
    let seed = [
        0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e,
        0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d,
        0x1e, 0x1f,
    ];
    let expected = [
        0xd9, 0xe7, 0x7e, 0x6b, 0xe6, 0x19, 0xc9, 0x25, 0x4c, 0x62, 0x99, 0xb5, 0x6a, 0x43, 0x82,
        0xdb, 0x1f, 0xa9, 0x63, 0x25, 0xc8, 0x72, 0xf4, 0xe5, 0x1f, 0x15, 0x42, 0xcd, 0xdf, 0xa2,
        0xe0, 0xad, 0xac, 0x84, 0x5a, 0x65, 0xe1, 0x41, 0xea, 0x98, 0xa9, 0xa1, 0x1a,
    ];
    receiving_address(group, seed).is_ok_and(|(key, address)| {
        address.starts_with("utest1")
            && key.address_at(0u32, Scope::External).to_raw_address_bytes() == expected
    })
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
    let branch =
        BranchId::try_from(*pczt.global().consensus_branch_id()).map_err(|_| Refusal::Network)?;
    check_review_height(branch, expiry, tip)
}

pub(crate) fn check_review_height(branch: BranchId, expiry: u32, tip: u32) -> Result<(), Refusal> {
    let next = tip.checked_add(1).ok_or(Refusal::Expiry)?;
    if expiry < next.saturating_add(3) {
        return Err(Refusal::Expiry);
    }
    let network = Network::TestNetwork;
    let start_branch = BranchId::for_height(&network, BlockHeight::from_u32(next));
    let end_branch = BranchId::for_height(&network, BlockHeight::from_u32(expiry));
    if branch != start_branch || branch != end_branch {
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
    let (payment, change, memo) = recover_outputs(bundle, fvk, &checked.outputs)?;
    let fee = checked
        .inputs
        .checked_sub(payment.value.checked_add(change).ok_or(Refusal::Fee)?)
        .ok_or(Refusal::Fee)?;
    let standard = ZIP_317_MARGINAL_FEE * checked.actions.max(MINIMUM_ACTIONS) as u64;
    if fee != standard || i64::from(*bundle.value_balance()) != fee as i64 {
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

// Trial decryption uses sizeable crypto and plaintext temporaries. Keep only the
// approved memo alive when checking the output against the payment shape.
#[inline(never)]
fn recover_memo<A: orchard::bundle::Authorization, V>(
    bundle: &orchard::Bundle<A, V>,
    ovks: &[OutgoingViewingKey; 2],
    output: &Output,
) -> Result<Option<String>, Refusal> {
    for key in ovks {
        if let Some((note, address, field)) = bundle.recover_output_with_ovk(output.index, key) {
            if address != output.address || note.value().inner() != output.value {
                return Err(Refusal::Output);
            }
            return decode_memo(&field);
        }
    }
    Err(Refusal::Output)
}

#[inline(never)]
pub(crate) fn recover_outputs<'a, A: orchard::bundle::Authorization, V>(
    bundle: &orchard::Bundle<A, V>,
    fvk: &FullViewingKey,
    outputs: &'a [Output],
) -> Result<(&'a Output, u64, Option<String>), Refusal> {
    let external = fvk.address_at(0u32, Scope::External);
    let change_address = fvk.address_at(0u32, Scope::Internal);
    let ovks = [fvk.to_ovk(Scope::External), fvk.to_ovk(Scope::Internal)];
    let mut payment = None;
    let mut change = 0;
    for output in outputs.iter().filter(|output| output.value != 0) {
        let memo = recover_memo(bundle, &ovks, output)?;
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
        Memo::Text(text)
            if text.len() <= MAX_MEMO_BYTES
                && text.bytes().all(|byte| matches!(byte, b' '..=b'~')) =>
        {
            Ok(Some(String::from(text)))
        }
        _ => Err(Refusal::Memo),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn receiving_key_matches_the_software_zip2005_vectors() {
        let file: serde_json::Value = serde_json::from_str(include_str!(
            "../../../wasm/test-vectors/zip2005_use_qsk.json"
        ))
        .unwrap();
        let vectors = file["vectors"].as_array().unwrap();
        assert_eq!(vectors.len(), 8);
        for vector in vectors {
            let at = |field: &str| vector[field].as_str().unwrap();
            let ak = hex::decode(at("ak")).unwrap().try_into().unwrap();
            let sk = hex::decode(at("sk")).unwrap().try_into().unwrap();
            let (viewing, address) = receiving_address(ak, sk).unwrap();
            assert_eq!(hex::encode(viewing.to_bytes()), at("fvk"));
            let decoded = UnifiedAddress::decode(&Network::TestNetwork, &address).unwrap();
            let raw = decoded.orchard().unwrap().to_raw_address_bytes();
            assert_eq!(hex::encode(raw), at("default_address_raw"));
        }
    }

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
    fn memo_text_must_be_safe_to_read_on_the_device() {
        let mut field = [0; 512];
        field[..10].copy_from_slice(b"Rent split");
        assert_eq!(decode_memo(&field).unwrap().as_deref(), Some("Rent split"));
        field[4] = 0;
        assert_eq!(decode_memo(&field), Err(Refusal::Memo));
        field[4] = b'\n';
        assert_eq!(decode_memo(&field), Err(Refusal::Memo));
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
