use serde_json::{json, Value};

use super::{checked_group_key, device_fee_key, key, number, text, BridgeResult};
use crate::{
    approve::Device,
    beta::{self, Signer},
    bytes::hex,
    fee, frost,
    intent::Intent,
    pins::Pins,
    plain_display::base58,
    plan::Proposal,
    roles,
    sign::Check,
    snapshot::Snapshot,
    wasm,
};

pub(super) fn deposit(args: &[Value], sign: bool) -> BridgeResult<String> {
    let group = checked_group_key(args)?;
    let row = frost::check_cluster(text(args, 5)?)?;
    let seed = key(args, 6)?;
    let genesis = key(args, 7)?;
    if genesis != row.genesis {
        return Err("The Solana service is on a different network.".into());
    }

    let blockhash = key(args, 8)?;
    let amount = number(args, 9)?;
    if amount == 0 {
        return Err("Enter a positive amount of SOL.".into());
    }
    let intent = Intent::Shield {
        blockhash,
        amount,
        held: number(args, 10)?,
    }
    .encode();
    let now = args
        .get(11)
        .and_then(Value::as_u64)
        .ok_or("Missing deposit review time.")?;
    let fee_key = device_fee_key(text(args, 0)?, args.get(15))?;
    let public = fee_key["public"]
        .as_str()
        .ok_or("Missing fee public key.")?;
    let payer = crate::codec::unhex_array(public, "fee public key")?;
    let legacy = roles::derive(&seed, &group)?;
    let private = roles::derive_pda(row, &seed, &group)?;
    let pins = Pins::devnet(
        group,
        legacy.nullifier_pk,
        legacy.viewing_pk,
        payer,
        private.nullifier_pk,
    )?
    .on_deployment(row, genesis)?;
    let pins_wire = pins.wire();
    let snapshot = Snapshot {
        nullifier_secret: private.nullifier_secret,
        viewing_sk: legacy.viewing_sk,
        fee_per_tree: 0,
        inputs: Vec::new(),
        used_salts: Vec::new(),
    };
    let message = wasm::compile_proposal(&intent, &pins_wire, &[])?;
    let check = Check {
        intent: &intent,
        pins: &pins_wire,
        snapshot: &snapshot.encode()?,
    };
    let pda_address = hex(&private.address);
    if pda_address != text(args, 12)? || public != text(args, 13)? {
        return Err("The deposit addresses do not match the verified wallet.".into());
    }

    let message_hex = hex(&message);
    if !sign {
        let proposal = Proposal::decode(&intent)?;
        let device = Device {
            pins: &pins,
            snapshot: &snapshot,
            now,
        };
        beta::approve_message(&message, &proposal, &device, Signer::Fee)
            .map_err(|_| "The Solana wallet refused the deposit terms.")?;
        return Ok(json!({ "message": message_hex }).to_string());
    }

    if message_hex != text(args, 14)? {
        return Err("The deposit message changed after review.".into());
    }
    let signature = fee::sign(
        &message,
        &check,
        &json!({ "now": now, "secret": fee_key["secret"] }).to_string(),
    )?;
    let signature = crate::codec::unhex_array::<64>(&signature, "deposit fee signature")?;
    crate::sign::verify_strict(&payer, &message, &signature)?;
    let mut transaction = message;
    transaction.extend_from_slice(&signature);
    Ok(json!({ "txId": base58(&signature), "transaction": hex(&transaction) }).to_string())
}
