//! Native adapter for the Solana ceremonies and transaction verifier used by the web.

use std::ffi::{c_char, CStr, CString};

use frost_ed25519::keys::{KeyPackage, PublicKeyPackage};
use serde_json::{json, Value};

use crate::bytes::hex;
use crate::codec::{from_json, unhex, unhex_array};
use crate::consts::{
    ATA_PROGRAM, BPF_LOADER_UPGRADEABLE, POOL_DEVNET, SYSTEM_PROGRAM, TOKEN_PROGRAM, USDC_MAINNET,
};
use crate::pda::find_program_address;
use crate::plain::{PlainIntent, PlainPins, Wallet};
use crate::plain_chain::{parse_nonce, parse_token, required, Account, PlainChain, Rents, Seen};
use crate::plain_check::PlainCheck;
use crate::plain_display::base58;
use crate::{fee, frost, plain_sign, plain_template, program, roles, sign, wasm};

mod deposit;
mod private_payment;

type BridgeResult<T> = Result<T, String>;

fn text(args: &[Value], i: usize) -> BridgeResult<&str> {
    args.get(i)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("argument {i} must be a string"))
}

fn device_fee_key(key_package: &str, fee_seed: Option<&Value>) -> BridgeResult<Value> {
    let Some(value) = fee_seed.filter(|value| !value.is_null()) else {
        return from_json(&fee::derive(key_package)?, "device fee key");
    };
    let secret = value.as_str().ok_or("Invalid independent fee key.")?;
    let package: KeyPackage = from_json(key_package, "Solana key package")?;
    if *package.min_signers() != 1 || !frost::share_fits(key_package) {
        return Err("The independent fee key does not fit the wallet rule.".into());
    }
    Ok(json!({ "secret": secret, "public": fee::public(secret)? }))
}

fn seat(args: &[Value], i: usize) -> BridgeResult<u16> {
    args.get(i)
        .and_then(Value::as_u64)
        .and_then(|value| u16::try_from(value).ok())
        .ok_or_else(|| format!("argument {i} must be a small whole number"))
}

fn public_config(args: &[Value]) -> BridgeResult<String> {
    let wallet = Wallet::from_names(optional_cluster(args, 0), "plain")?;
    Ok(json!({
        "label": wallet.label(),
        "program": wallet.program_label(),
        "genesis": base58(&wallet.genesis()),
        "usdcMint": base58(&wallet.mints()[0].key),
        "tokenProgram": base58(&TOKEN_PROGRAM),
        "systemProgram": base58(&SYSTEM_PROGRAM),
    })
    .to_string())
}

fn checked_group_key(args: &[Value]) -> BridgeResult<[u8; 32]> {
    let secret = text(args, 0)?;
    let local: KeyPackage = from_json(secret, "Solana key package")?;
    let public: PublicKeyPackage = from_json(text(args, 1)?, "Solana public package")?;
    let group = frost::key_bytes(public.verifying_key())?;
    let count = seat(args, 3)?;
    let approvals = seat(args, 4)?;
    let expected_seats: Vec<_> = (1..=count).collect();
    let mut actual_seats = public
        .verifying_shares()
        .keys()
        .map(frost::seat_of)
        .collect::<Result<Vec<_>, _>>()?;
    actual_seats.sort_unstable();
    if frost::seat_of(local.identifier())? != seat(args, 2)?
        || actual_seats != expected_seats
        || *local.min_signers() != approvals
        || local.verifying_key() != public.verifying_key()
        || public.verifying_shares().get(local.identifier()) != Some(local.verifying_share())
        || !frost::share_fits(secret)
    {
        return Err("The Solana signing share does not fit the agreed wallet.".into());
    }
    Ok(group)
}

fn public_address(args: &[Value]) -> BridgeResult<String> {
    let group = checked_group_key(args)?;
    let wallet = Wallet::from_names(optional_cluster(args, 5), "plain")?;
    let seeds: [&[u8]; 3] = [&group, &TOKEN_PROGRAM, &wallet.mints()[0].key];
    let (usdc, _) = find_program_address(&seeds, &ATA_PROGRAM)
        .ok_or_else(|| "No associated USDC account address.".to_string())?;
    Ok(json!({ "groupKey": hex(&group), "address": base58(&group), "usdcAddress": base58(&usdc) })
        .to_string())
}

fn private_config(args: &[Value]) -> BridgeResult<String> {
    let row = program::pool_row(text(args, 0)?)?;
    Ok(json!({
        "label": row.label,
        "program": row.program_label,
        "genesis": base58(&row.genesis),
        "approvalProgram": base58(&row.program),
        "poolProgram": base58(&POOL_DEVNET),
        "loader": base58(&BPF_LOADER_UPGRADEABLE),
        "cap": row.cap.map(|value| value.to_string()),
    }).to_string())
}

fn private_identity(args: &[Value]) -> BridgeResult<String> {
    let group = checked_group_key(args)?;
    let row = frost::check_cluster(text(args, 5)?)?;
    let seed = unhex_array(text(args, 6)?, "solSeed")?;
    let group_roles = roles::derive(&seed, &group)?;
    let pda_roles = roles::derive_pda(row, &seed, &group)?;
    Ok(json!({
        "groupKey": hex(&group),
        "nullifierPk": hex(&group_roles.nullifier_pk),
        "viewingPk": hex(&group_roles.viewing_pk),
        "address": hex(&group_roles.address),
        "pda": hex(&pda_roles.pda),
        "pdaNullifierPk": hex(&pda_roles.nullifier_pk),
        "pdaOwnerHash": hex(&pda_roles.owner_hash),
        "pdaAddress": hex(&pda_roles.address),
    }).to_string())
}

fn same_public_package(args: &[Value]) -> BridgeResult<String> {
    let first: PublicKeyPackage = from_json(text(args, 0)?, "Solana public package")?;
    let second: PublicKeyPackage = from_json(text(args, 1)?, "Solana public package")?;
    Ok((first == second).to_string())
}

fn usdc_balance(args: &[Value]) -> BridgeResult<String> {
    let account = parse_token(&unhex(text(args, 0)?, "USDC account")?)?;
    let group = unhex_array::<32>(text(args, 1)?, "group key")?;
    let wallet = Wallet::from_names(optional_cluster(args, 2), "plain")?;
    if account.mint != wallet.mints()[0].key || account.owner != group {
        return Err("The Solana USDC account did not match this wallet.".into());
    }
    Ok(account.amount.to_string())
}

fn compile_payment(args: &[Value]) -> BridgeResult<String> {
    let intent = PlainIntent::decode(&unhex(text(args, 0)?, "intent")?)?;
    let pins = PlainPins::decode(&unhex(text(args, 1)?, "pins")?)?;
    let compiled = plain_template::compile(&intent, &pins)?;
    Ok(hex(&plain_template::message_bytes(&compiled.message)?))
}

fn bytes(args: &[Value], i: usize, name: &str) -> BridgeResult<Vec<u8>> {
    unhex(text(args, i)?, name)
}

fn key(args: &[Value], i: usize) -> BridgeResult<[u8; 32]> {
    unhex_array(text(args, i)?, "Solana key")
}

fn number(args: &[Value], i: usize) -> BridgeResult<u64> {
    text(args, i)?.parse().map_err(|_| "Invalid Solana amount.".into())
}

fn index(args: &[Value], i: usize) -> BridgeResult<u32> {
    args.get(i)
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .ok_or_else(|| "Invalid Solana nonce account index.".into())
}

fn public_pins(args: &[Value]) -> BridgeResult<String> {
    let private_nk = if args.len() > 3 { Some(key(args, 3)?) } else { None };
    let pins = PlainPins {
        wallet: Wallet::from_names(optional_cluster(args, 2), if private_nk.is_some() { "shared" } else { "plain" })?,
        group: key(args, 0)?,
        payer: key(args, 1)?,
        private_nk,
    };
    Ok(hex(&pins.wire()))
}

fn optional_cluster(args: &[Value], at: usize) -> &str {
    args.get(at).and_then(Value::as_str).unwrap_or("mainnet")
}

fn payment_intent(args: &[Value]) -> BridgeResult<String> {
    let intent = match text(args, 0)? {
        "create-nonce" => PlainIntent::CreateNonce { k: index(args, 1)?, blockhash: key(args, 2)? },
        "enable-token" => PlainIntent::EnableToken { token: 0, blockhash: key(args, 2)? },
        "send-sol" => PlainIntent::SendSol {
            k: index(args, 1)?,
            nonce: key(args, 2)?,
            recipient: key(args, 3)?,
            lamports: number(args, 4)?,
        },
        "send-token" => PlainIntent::SendToken {
            k: index(args, 1)?,
            nonce: key(args, 2)?,
            token: 0,
            recipient: key(args, 3)?,
            amount: number(args, 4)?,
        },
        "shield-sol" => PlainIntent::ShieldSol {
            k: index(args, 1)?, nonce: key(args, 2)?, lamports: number(args, 3)?,
        },
        _ => return Err("Unsupported public Solana payment.".into()),
    };
    Ok(hex(&intent.encode()))
}

fn read_account(raw: &Value) -> BridgeResult<Option<Account>> {
    if raw.is_null() {
        return Ok(None);
    }
    let lamports = raw.get("lamports").and_then(Value::as_u64).ok_or("Missing account balance.")?;
    let owner = raw.get("owner").and_then(Value::as_str).ok_or("Missing account owner.")?;
    let executable = raw.get("executable").and_then(Value::as_bool).ok_or("Missing account type.")?;
    let data = raw.get("data").and_then(Value::as_str).ok_or("Missing account data.")?;
    Ok(Some(Account {
        lamports,
        owner: unhex_array(owner, "account owner")?,
        executable,
        data: unhex(data, "account data")?,
    }))
}

fn chain_bundle(args: &[Value]) -> BridgeResult<String> {
    let intent = PlainIntent::decode(&bytes(args, 0, "intent")?)?;
    let pins = PlainPins::decode(&bytes(args, 1, "pins")?)?;
    let genesis = key(args, 2)?;
    let rents = Rents { zero: number(args, 3)?, nonce: number(args, 4)?, token: number(args, 5)? };
    let accounts: Vec<Value> = from_json(text(args, 6)?, "Solana account reads")?;
    let expected = required(&intent, &pins, &plain_template::addresses(&intent, &pins)?);
    if accounts.len() != expected.len() {
        return Err("The number of Solana account reads did not match.".into());
    }
    let reads = expected.into_iter().zip(&accounts).map(|((role, key), raw)| {
        Ok((role, Seen { key, account: read_account(raw)? }))
    }).collect::<BridgeResult<_>>()?;
    Ok(hex(&PlainChain { genesis, rents, reads }.encode()))
}

fn checked_signature(args: &[Value], group: bool) -> BridgeResult<String> {
    let message = bytes(args, 0, "message")?;
    let intent = bytes(args, 1, "intent")?;
    let pins = bytes(args, 2, "pins")?;
    let chain = bytes(args, 3, "chain")?;
    let check = PlainCheck { intent: &intent, pins: &pins, chain: &chain };
    if group {
        plain_sign::sign_share(&message, &check, text(args, 4)?)
    } else {
        fee::sign_plain(&message, &check, text(args, 4)?)
    }
}

fn verified_payer(
    intent: &PlainIntent, pins: &PlainPins, message: &[u8], signature: &str,
) -> BridgeResult<[u8; 64]> {
    let compiled = plain_template::compile(intent, pins)?;
    if plain_template::message_bytes(&compiled.message)? != message {
        return Err("The signed Solana message does not match the payment.".into());
    }
    let payer = unhex_array::<64>(signature, "fee signature")?;
    sign::verify_strict(&pins.payer, message, &payer)?;
    Ok(payer)
}

fn wire_transaction(args: &[Value]) -> BridgeResult<String> {
    let intent = PlainIntent::decode(&bytes(args, 0, "intent")?)?;
    let pins = PlainPins::decode(&bytes(args, 1, "pins")?)?;
    let message = bytes(args, 2, "message")?;
    let payer = verified_payer(&intent, &pins, &message, text(args, 3)?)?;
    let group = if intent.signer_count() == 2 {
        let group = unhex_array::<64>(text(args, 4)?, "wallet signature")?;
        sign::verify_strict(&pins.group, &message, &group)?;
        Some(group)
    } else {
        None
    };
    let mut transaction = message;
    transaction.extend_from_slice(&payer);
    if let Some(group) = group {
        transaction.extend_from_slice(&group);
    }
    Ok(json!({ "txId": base58(&payer), "transaction": hex(&transaction) }).to_string())
}

// Read the signed terms even after the current nonce has been spent. This evidence is for
// history only. Signing and submission still require a fresh, accepted chain check.
fn activity_terms(args: &[Value]) -> BridgeResult<String> {
    let intent = PlainIntent::decode(&bytes(args, 0, "intent")?)?;
    let pins = PlainPins::decode(&bytes(args, 1, "pins")?)?;
    let message = bytes(args, 2, "message")?;
    let payer = verified_payer(&intent, &pins, &message, text(args, 3)?)?;
    let signature = text(args, 4)?;
    let tx_id = if signature.is_empty() {
        None
    } else {
        let group = unhex_array::<64>(signature, "wallet signature")?;
        sign::verify_strict(&pins.group, &message, &group)?;
        Some(base58(&payer))
    };
    let (recipient, amount) = match intent {
        PlainIntent::SendSol { recipient, lamports, .. } => (recipient, lamports),
        PlainIntent::SendToken { token: 0, recipient, amount, .. } => (recipient, amount),
        PlainIntent::ShieldSol { lamports, .. } => (plain_template::private_identity(&pins)?.0, lamports),
        _ => return Err("Unsupported Solana activity record.".into()),
    };
    Ok(json!({ "recipient": base58(&recipient), "amount": amount.to_string(), "txId": tx_id }).to_string())
}

fn invoke(method: &str, args: &[Value]) -> BridgeResult<String> {
    match method {
        "publicConfig" => public_config(args),
        "publicAddress" => public_address(args),
        "cardsUsdcAccount" => {
            let owner = key(args, 0)?;
            let (address, _) = find_program_address(&[&owner, &TOKEN_PROGRAM, &USDC_MAINNET], &ATA_PROGRAM)
                .ok_or_else(|| "No associated USDC account address.".to_string())?;
            Ok(base58(&address))
        },
        "privateConfig" => private_config(args),
        "privateIdentity" => private_identity(args),
        "reviewPrivateDeposit" => deposit::deposit(args, false),
        "signPrivateDeposit" => deposit::deposit(args, true),
        "readPrivatePayment" => private_payment::read(args),
        "privatePaymentWire" => private_payment::wire(args),
        "readPrivateDraft" => private_payment::draft_reads(args),
        "reviewPrivateDraft" => private_payment::create(args, false),
        "signPrivateCreation" => private_payment::create(args, true),
        "signPrivateExecution" => private_payment::execute(args),
        "privatePaymentPair" => private_payment::pair(args),
        "reviewPrivatePayment" => private_payment::check(args, false),
        "signPrivatePayment" => private_payment::check(args, true),
        "verifyPrivateApproval" => private_payment::verify(args),
        "verifyPrivateExecutionReceipt" => private_payment::receipt(args),
        "samePublicPackage" => same_public_package(args),
        "publicUsdcBalance" => usdc_balance(args),
        "addressFromKey" => Ok(base58(&unhex_array::<32>(text(args, 0)?, "public key")?)),
        "signatureAddress" => Ok(base58(&unhex_array::<64>(text(args, 0)?, "signature")?)),
        "sol_dkg1" => frost::dkg1(seat(args, 0)?, seat(args, 1)?, seat(args, 2)?),
        "sol_dkg2" => frost::dkg2(text(args, 0)?, text(args, 1)?),
        "sol_dkg3" => frost::dkg3(text(args, 0)?, text(args, 1)?, text(args, 2)?, text(args, 3)?),
        "sol_commit" => frost::commit(
            text(args, 0)?,
            seat(args, 1)?,
            text(args, 2)?,
            text(args, 3)?,
            text(args, 4)?,
        ),
        "sol_echo" => frost::echo(text(args, 0)?, text(args, 1)?, text(args, 2)?, text(args, 3)?),
        "sol_fee_key" => Ok(device_fee_key(text(args, 0)?, args.get(1))?.to_string()),
        "publicPins" => public_pins(args),
        "publicIntent" => payment_intent(args),
        "publicChain" => chain_bundle(args),
        "publicNonceAddress" => Ok(base58(&plain_template::nonce_account(&key(args, 0)?, index(args, 1)?))),
        "publicNonceValue" => {
            let nonce = parse_nonce(&bytes(args, 0, "nonce account")?)?;
            if nonce.authority != key(args, 1)? {
                return Err("The nonce account is controlled by another wallet.".into());
            }
            Ok(hex(&nonce.value))
        }
        "plainDigest" => {
            let pins = PlainPins::decode(&bytes(args, 0, "pins")?)?;
            plain_sign::digest(&pins.wallet, &bytes(args, 1, "message")?)
        }
        "plainFeeSign" => checked_signature(args, false),
        "plainSignShare" => checked_signature(args, true),
        "plainFeeVerified" => Ok(fee::verify(text(args, 0)?, &bytes(args, 1, "message")?, text(args, 2)?).is_ok().to_string()),
        "sol_nonces" => sign::nonces(text(args, 0)?, text(args, 1)?),
        "sol_aggregate" => sign::aggregate(&bytes(args, 0, "message")?, text(args, 1)?, text(args, 2)?, text(args, 3)?),
        "plainWireTransaction" => wire_transaction(args),
        "plainActivityTerms" => activity_terms(args),
        "plain_reads" => Ok(wasm::plain_reads(
            &unhex(text(args, 0)?, "intent")?,
            &unhex(text(args, 1)?, "pins")?,
        )),
        "plain_compile_message" => compile_payment(args),
        "plain_check_message" => Ok(wasm::plain_check_message(
            &unhex(text(args, 0)?, "message")?,
            &unhex(text(args, 1)?, "intent")?,
            &unhex(text(args, 2)?, "pins")?,
            &unhex(text(args, 3)?, "chain")?,
        )),
        _ => Err("Unknown Solana engine method.".into()),
    }
}

fn decode(input: &CStr) -> BridgeResult<&str> {
    input.to_str().map_err(|_| "Invalid UTF-8 input.".into())
}

/// # Safety
/// Both pointers must reference readable NUL-terminated UTF-8 strings for the duration of this call.
/// Never unwinds across the FFI boundary: a panic becomes an `err` result.
#[no_mangle]
pub unsafe extern "C" fn zigs_sol_call(method: *const c_char, args: *const c_char) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if method.is_null() || args.is_null() {
            Err("Missing Solana engine input.".into())
        } else {
            let method = decode(unsafe { CStr::from_ptr(method) })?;
            let args: Vec<Value> =
                from_json(decode(unsafe { CStr::from_ptr(args) })?, "arguments")?;
            invoke(method, &args)
        }
    })
    .unwrap_or_else(|_| Err("Solana engine panicked.".into()));
    let result = match result {
        Ok(value) => json!({ "ok": value }),
        Err(error) => json!({ "err": error }),
    };
    CString::new(result.to_string()).expect("JSON has no NUL").into_raw()
}

/// # Safety
/// The pointer must be null or a previously unfreed result of `zigs_sol_call`.
#[no_mangle]
pub unsafe extern "C" fn zigs_sol_free(result: *mut c_char) {
    if !result.is_null() {
        drop(unsafe { CString::from_raw(result) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(method: &str, args: Value) -> Value {
        let m = CString::new(method).unwrap();
        let a = CString::new(args.to_string()).unwrap();
        let p = unsafe { zigs_sol_call(m.as_ptr(), a.as_ptr()) };
        let out = unsafe { CStr::from_ptr(p) }.to_str().unwrap().to_owned();
        unsafe { zigs_sol_free(p) };
        serde_json::from_str(&out).unwrap()
    }

    #[test]
    fn null_pointers_return_error() {
        let p = unsafe { zigs_sol_call(std::ptr::null(), std::ptr::null()) };
        let out = unsafe { CStr::from_ptr(p) }.to_str().unwrap().to_owned();
        unsafe { zigs_sol_free(p) };
        let parsed: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["err"], "Missing Solana engine input.");
    }

    #[test]
    fn unknown_method_and_public_config_round_trip() {
        assert_eq!(call("noSuchMethod", json!([]))["err"], "Unknown Solana engine method.");
        let ok = call("publicConfig", json!(["mainnet"]))["ok"].as_str().unwrap().to_owned();
        let cfg: Value = serde_json::from_str(&ok).unwrap();
        assert!(cfg["genesis"].as_str().is_some_and(|s| !s.is_empty()));
    }
}
