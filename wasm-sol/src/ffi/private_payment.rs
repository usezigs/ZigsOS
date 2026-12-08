use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{bytes, checked_group_key, device_fee_key, key, text, BridgeResult};
use crate::{
    approve::Device,
    beta,
    bytes::hex,
    codec::{from_json, unhex, unhex_array},
    consts::{Key, POOL_DEVNET, SEED_TREE},
    fee, frost,
    intent::{Intent, Pay, Payee, Program},
    pay::{approve_pay, Account, Chain, Payment, Read, Recipient, RecipientAccount, Seen},
    pda::find_program_address,
    pins::Pins,
    plain_display::base58,
    plan::Proposal,
    program::{approval_digest, proposal_address, Body, KIND_PROPOSAL},
    roles,
    sign::{self, ApprovalCheck, Check},
    snapshot::{InputUtxo, Snapshot},
    template, transact, wasm,
};

const REFUSED: &str = "The private Solana payment could not be verified.";

fn proposal(args: &[Value]) -> BridgeResult<(Vec<u8>, Proposal)> {
    let mut wire = bytes(args, 0, "intent")?;
    let plan = bytes(args, 1, "plan")?;
    let proof = bytes(args, 2, "first proof")?;
    let size = u16::try_from(proof.len()).map_err(|_| REFUSED)?;
    wire.extend(plan);
    wire.extend(size.to_le_bytes());
    wire.extend(proof);
    let parsed = Proposal::decode(&wire)?;
    if parsed.encode()? != wire || parsed.transact.len() != usize::from(size) {
        return Err(REFUSED.into());
    }
    Ok((wire, parsed))
}

fn terms(proposal: &Proposal) -> BridgeResult<&Pay> {
    match &proposal.intent {
        Intent::Program(Program::Approve { pay }) => Ok(pay),
        _ => Err(REFUSED.into()),
    }
}

pub(super) fn wire(args: &[Value]) -> BridgeResult<String> {
    let (wire, parsed) = proposal(args)?;
    terms(&parsed)?;
    Ok(hex(&wire))
}

fn proof_pair(data: &[u8]) -> BridgeResult<String> {
    let proof = transact::parse(data).map_err(|_| REFUSED)?;
    let first = proof.inputs.first().ok_or(REFUSED)?;
    Ok(format!("{}{}", hex(&first.nullifier), hex(&proof.salt)))
}

// Older Devnet migration sessions carried a message. Those published pairs also count.
pub(super) fn pair(args: &[Value]) -> BridgeResult<String> {
    if text(args, 3)? == "message" {
        let message =
            crate::v1::parse(&bytes(args, 0, "migration message")?).map_err(|_| REFUSED)?;
        let mut proofs = message.ixs.iter().filter(|ix| {
            message.program_key(ix) == Some(&POOL_DEVNET)
                && ix.data.first() == Some(&crate::consts::TAG_TRANSACT)
        });
        let proof = proofs.next().ok_or(REFUSED)?;
        if proofs.next().is_some() {
            return Err(REFUSED.into());
        }
        return proof_pair(&proof.data);
    }
    let (_, parsed) = proposal(args)?;
    terms(&parsed)?;
    proof_pair(&parsed.transact)
}

pub(super) fn read(args: &[Value]) -> BridgeResult<String> {
    let (_, parsed) = proposal(args)?;
    let pay = terms(&parsed)?;
    if matches!(pay.payee, Payee::PublicUsdc(_)) {
        return Err("Public USDC withdrawals are not available in this wallet.".into());
    }
    let row = frost::check_cluster(text(args, 5)?)?;
    let address = key(args, 3)?;
    let body = bytes(args, 4, "body")?;
    Body::parse(&body)?;
    let pair = proof_pair(&parsed.transact)?;
    Ok(json!({
        "account": base58(&address),
        "tree": tree()?,
        "recipient": pay.recipient().map(|key| base58(&key)),
        "amount": pay.amount.to_string(),
        "inputCount": pay.inputs,
        "expiry": pay.expiry,
        "pair": pair,
        "digest": hex(&approval_digest(row, &address, &body)),
    })
    .to_string())
}

fn tree() -> BridgeResult<String> {
    let (tree, _) =
        find_program_address(&[SEED_TREE, &0u16.to_le_bytes()], &POOL_DEVNET).ok_or(REFUSED)?;
    Ok(base58(&tree))
}

pub(super) fn draft_reads(args: &[Value]) -> BridgeResult<String> {
    let (_, parsed) = proposal(args)?;
    let pay = terms(&parsed)?;
    if matches!(pay.payee, Payee::PublicUsdc(_)) {
        return Err(REFUSED.into());
    }
    Ok(
        json!({ "tree": tree()?, "recipient": pay.recipient().map(|key| base58(&key)) })
            .to_string(),
    )
}

#[derive(Deserialize)]
struct Note {
    mint: String,
    amount: String,
    blinding: String,
}

#[derive(Deserialize)]
struct ChainAccount {
    owner: String,
    data: String,
    executable: bool,
    lamports: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Evidence {
    genesis: String,
    fee_per_tree: String,
    notes: Vec<Note>,
    used_pairs: Vec<String>,
    #[serde(default)]
    approved: Vec<[String; 2]>,
    proposal: Option<ChainAccount>,
    recipient: Option<ChainAccount>,
    rent_minimum: Option<u64>,
    now: u64,
}

impl Evidence {
    fn snapshot(&self, seed: &Key, group: &Key, pins: &Pins) -> BridgeResult<Snapshot> {
        let own = roles::derive_pda(pins.deployment, seed, group)?;
        let legacy = roles::derive(seed, group)?;
        let inputs = self
            .notes
            .iter()
            .map(|note| {
                Ok(InputUtxo {
                    mint: unhex_array(&note.mint, "input mint")?,
                    amount: note.amount.parse().map_err(|_| REFUSED)?,
                    blinding: unhex_array(&note.blinding, "input blinding")?,
                })
            })
            .collect::<BridgeResult<_>>()?;
        let used_salts = self
            .used_pairs
            .iter()
            .map(|pair| {
                let pair = unhex_array::<48>(pair, "used salt")?;
                Ok((
                    pair[..32].try_into().unwrap(),
                    pair[32..].try_into().unwrap(),
                ))
            })
            .collect::<BridgeResult<_>>()?;
        Ok(Snapshot {
            nullifier_secret: own.nullifier_secret,
            viewing_sk: legacy.viewing_sk,
            fee_per_tree: self.fee_per_tree.parse().map_err(|_| REFUSED)?,
            inputs,
            used_salts,
        })
    }

    fn chain(&self, public: bool) -> BridgeResult<Chain> {
        if self
            .proposal
            .as_ref()
            .is_some_and(|account| account.executable)
            || public != self.rent_minimum.is_some()
            || (!public && self.recipient.is_some())
        {
            return Err(REFUSED.into());
        }
        let approved = self
            .approved
            .iter()
            .map(|[commitment, hash]| {
                Ok((
                    unhex_array(commitment, "approved commitment")?,
                    unhex_array(hash, "body hash")?,
                ))
            })
            .collect::<BridgeResult<_>>()?;
        let seen = self
            .proposal
            .as_ref()
            .map(|account| {
                Ok::<_, String>(Seen {
                    account: Some(Account {
                        owner: unhex_array(&account.owner, "proposal owner")?,
                        data: unhex(&account.data, "proposal account")?,
                    }),
                    approved,
                })
            })
            .transpose()?;
        let recipient = self
            .recipient
            .as_ref()
            .map(|account| {
                Ok::<_, String>(RecipientAccount {
                    owner: unhex_array(&account.owner, "recipient owner")?,
                    lamports: account.lamports,
                    executable: account.executable,
                })
            })
            .transpose()?;
        Ok(Chain {
            seen,
            recipient: self.rent_minimum.map(|rent_min| Recipient {
                account: recipient,
                rent_min,
            }),
        })
    }
}

fn pins(args: &[Value], genesis: &str) -> BridgeResult<(Pins, Key, Key)> {
    let group = checked_group_key(args)?;
    let row = frost::check_cluster(text(args, 5)?)?;
    let seed = key(args, 6)?;
    let payer = key(args, 7)?;
    let genesis = unhex_array(genesis, "genesis")?;
    if genesis != row.genesis {
        return Err(REFUSED.into());
    }
    let legacy = roles::derive(&seed, &group)?;
    let owned = roles::derive_pda(row, &seed, &group)?;
    let pins = Pins::devnet(
        group,
        legacy.nullifier_pk,
        legacy.viewing_pk,
        payer,
        owned.nullifier_pk,
    )?
    .on_deployment(row, genesis)?;
    Ok((pins, seed, group))
}

pub(super) fn check(args: &[Value], signing: bool) -> BridgeResult<String> {
    let (wire, parsed) = proposal(args.get(8..).ok_or(REFUSED)?)?;
    let pay = terms(&parsed)?;
    let account = key(args, 11)?;
    let body = bytes(args, 12, "body")?;
    let evidence: Evidence = from_json(text(args, 13)?, "private payment evidence")?;
    if matches!(pay.payee, Payee::PublicUsdc(_))
        || evidence.notes.len() != usize::from(pay.inputs)
        || evidence.now >= pay.expiry
    {
        return Err(REFUSED.into());
    }
    let (pins, seed, group) = pins(args, &evidence.genesis)?;
    asset(pay, &pins)?;
    let snapshot = evidence.snapshot(&seed, &group, &pins)?;
    let chain = evidence.chain(pay.recipient().is_some())?;
    let device = Device {
        pins: &pins,
        snapshot: &snapshot,
        now: evidence.now,
    };
    let payment = beta::approve_payment(
        &parsed,
        &device,
        chain.seen.as_ref().ok_or(REFUSED)?,
        chain.recipient.as_ref(),
    )
    .map_err(|_| REFUSED)?;
    if account != payment.proposal || body != payment.body {
        return Err(REFUSED.into());
    }
    if signing {
        let check = ApprovalCheck {
            check: Check {
                intent: &wire,
                pins: &pins.wire(),
                snapshot: &snapshot.encode()?,
            },
            chain: &chain.encode()?,
        };
        return sign::approval_share(&check, text(args, 14)?);
    }
    Ok(summary(pay, &pins, &payment)?.to_string())
}

fn asset(pay: &Pay, pins: &Pins) -> BridgeResult<&'static str> {
    if pay.mint == crate::assets::SOL_MINT {
        Ok("SOL")
    } else if pay.mint == pins.deployment.usdc_mint() {
        Ok("USDC")
    } else {
        Err(REFUSED.into())
    }
}

fn summary(pay: &Pay, pins: &Pins, payment: &Payment) -> BridgeResult<Value> {
    let recipient = match &pay.payee {
        Payee::Shielded(address) => {
            let mut encoded = Vec::new();
            address.write(&mut encoded);
            let prefix = if pins.deployment.is_devnet() {
                ""
            } else {
                "solana-mainnet:"
            };
            format!("{prefix}{}", hex(&encoded))
        }
        Payee::Public(key) => base58(key),
        Payee::PublicUsdc(_) => return Err(REFUSED.into()),
    };
    Ok(json!({
        "digest": hex(&payment.digest),
        "commitment": hex(&payment.commitment),
        "bodyHash": hex(&Sha256::digest(&payment.body)),
        "public": pay.recipient().is_some(),
        "recipient": recipient,
        "expiry": pay.expiry,
        "asset": asset(pay, pins)?,
        "amount": pay.amount.to_string(),
        "treeFee": payment.summary.tree_fee.to_string(),
    }))
}

pub(super) fn create(args: &[Value], signing: bool) -> BridgeResult<String> {
    let (_, parsed) = proposal(args.get(8..).ok_or(REFUSED)?)?;
    let pay = terms(&parsed)?;
    let evidence: Evidence = from_json(text(args, 11)?, "private draft evidence")?;
    if matches!(pay.payee, Payee::PublicUsdc(_))
        || evidence.proposal.is_some()
        || evidence.notes.len() != usize::from(pay.inputs)
        || evidence.now >= pay.expiry
    {
        return Err(REFUSED.into());
    }
    let (pins, seed, group) = pins(args, &evidence.genesis)?;
    let fee_key = device_fee_key(text(args, 0)?, args.get(13))?;
    let payer = fee_key["public"].as_str().ok_or(REFUSED)?;
    if text(args, 7)? != payer {
        return Err(REFUSED.into());
    }
    let snapshot = evidence.snapshot(&seed, &group, &pins)?;
    let chain = evidence.chain(pay.recipient().is_some())?;
    let owner = pins.for_pda()?;
    let device = Device {
        pins: &owner,
        snapshot: &snapshot,
        now: evidence.now,
    };
    let payment = approve_pay(
        (&pay, &parsed.plan, &parsed.transact),
        &device,
        None,
        Read::Device(chain.recipient.as_ref()),
    )
    .map_err(|_| REFUSED)?;
    let mut result = summary(pay, &pins, &payment)?;
    result["account"] = json!(hex(&payment.proposal));
    result["body"] = json!(hex(&payment.body));
    let (_, bump) = proposal_address(pins.deployment, &group, &payment.commitment, &payment.body)?;
    result["accountData"] = json!(hex(&[&[KIND_PROPOSAL, bump][..], &payment.body].concat()));
    if signing || args.get(12).is_some() {
        let creation = Proposal {
            intent: Intent::Program(Program::Propose {
                pay: pay.clone(),
                commitment: payment.commitment,
                blockhash: key(args, 12)?,
            }),
            ..parsed
        }
        .encode()?;
        let pins_wire = pins.wire();
        let message = wasm::compile_proposal(&creation, &pins_wire, &[])?;
        if !signing {
            beta::approve_message(
                &message,
                &Proposal::decode(&creation)?,
                &Device {
                    pins: &pins,
                    snapshot: &snapshot,
                    now: evidence.now,
                },
                beta::Signer::Fee,
            )
            .map_err(|_| REFUSED)?;
            result["message"] = json!(hex(&message));
            return Ok(result.to_string());
        }
        let check = Check {
            intent: &creation,
            pins: &pins_wire,
            snapshot: &snapshot.encode()?,
        };
        let signature = fee::sign(
            &message,
            &check,
            &json!({
                "now": evidence.now, "secret": fee_key["secret"],
            })
            .to_string(),
        )
        .map_err(|_| REFUSED)?;
        let signature = unhex_array::<64>(&signature, "creation signature")?;
        sign::verify_strict(&pins.payer, &message, &signature)?;
        result["createTx"] = json!(base58(&signature));
        result["transaction"] = json!(hex(&[message.as_slice(), &signature].concat()));
    }
    Ok(result.to_string())
}

pub(super) fn verify(args: &[Value]) -> BridgeResult<String> {
    let group = key(args, 0)?;
    let digest = key(args, 1)?;
    let sig = unhex_array(text(args, 2)?, "approval signature")?;
    Ok(sign::verify_strict(&group, &digest, &sig)
        .is_ok()
        .to_string())
}

/// Read-only verification of a finalized v1 execution. Historical note openings are used
/// only to recompute the approved payment. No signing operation accepts these openings.
pub(super) fn receipt(args: &[Value]) -> BridgeResult<String> {
    let evidence: Evidence = from_json(text(args, 14)?, "private execution receipt evidence")?;
    let (pins, seed, group) = pins(args, &evidence.genesis)?;
    let (_, parsed) = proposal(args.get(8..).ok_or(REFUSED)?)?;
    let pay = terms(&parsed)?;
    if matches!(pay.payee, Payee::PublicUsdc(_)) || evidence.notes.len() != usize::from(pay.inputs)
    {
        return Err(REFUSED.into());
    }
    let account = key(args, 11)?;
    let body_bytes = bytes(args, 12, "approved body")?;
    let body = Body::parse(&body_bytes)?;
    if evidence.now >= body.expiry || pay.expiry != body.expiry || body.group != group {
        return Err(REFUSED.into());
    }
    let snapshot = evidence.snapshot(&seed, &group, &pins)?;
    let owner = pins.for_pda()?;
    let device = Device {
        pins: &owner,
        snapshot: &snapshot,
        now: evidence.now,
    };
    let payment = approve_pay(
        (pay, &parsed.plan, &parsed.transact),
        &device,
        None,
        Read::Checked,
    )
    .map_err(|_| REFUSED)?;
    if payment.proposal != account || payment.body != body_bytes {
        return Err(REFUSED.into());
    }
    let approval = unhex_array::<64>(text(args, 13)?, "group approval")?;
    sign::verify_strict(&group, &payment.digest, &approval)?;

    let wire = bytes(args, 15, "finalized v1 transaction")?;
    let (message_bytes, fee_signature) = wire.split_at(wire.len().checked_sub(64).ok_or(REFUSED)?);
    let message = crate::v1::parse(message_bytes).map_err(|_| REFUSED)?;
    let payer = message.keys.first().ok_or(REFUSED)?;
    sign::verify_strict(
        payer,
        message_bytes,
        fee_signature.try_into().map_err(|_| REFUSED)?,
    )?;
    let mut executor = pins.clone();
    executor.payer = *payer;
    let program = Program::Execute {
        expiry: body.expiry,
        rent_recipient: body.rent_recipient,
        signature: approval,
        blockhash: message.lifetime,
        recipient: pay.recipient(),
    };
    let execute = message
        .ixs
        .iter()
        .find(|ix| message.program_key(ix) == Some(&executor.program))
        .ok_or(REFUSED)?;
    let data = execute
        .data
        .strip_prefix(&[crate::consts::MS_EXECUTE])
        .ok_or(REFUSED)?;
    let transact = transact::parse(&[&[crate::consts::TAG_TRANSACT][..], data].concat())
        .map_err(|_| REFUSED)?;
    let bound = template::execution(&program, &owner, &transact)?;
    if bound.digest != payment.digest || bound.proposal != account {
        return Err(REFUSED.into());
    }
    let expected = Proposal {
        intent: Intent::Program(program),
        plan: Default::default(),
        transact: Vec::new(),
    };
    let device = Device {
        pins: &executor,
        snapshot: &snapshot,
        now: evidence.now,
    };
    beta::approve_message(message_bytes, &expected, &device, beta::Signer::Fee)
        .map_err(|_| REFUSED)?;
    let mut result = summary(pay, &pins, &payment)?;
    result["txId"] = json!(base58(fee_signature));
    Ok(result.to_string())
}

pub(super) fn execute(args: &[Value]) -> BridgeResult<String> {
    let (pins, seed, group) = pins(args, text(args, 16)?)?;
    let (_, first) = proposal(args.get(8..).ok_or(REFUSED)?)?;
    let pay = terms(&first)?;
    let address = key(args, 11)?;
    let body_bytes = bytes(args, 12, "body")?;
    let body = Body::parse(&body_bytes)?;
    let fresh = bytes(args, 13, "fresh proof")?;
    let fresh_tx = transact::parse(&fresh).map_err(|_| REFUSED)?;
    let signature = unhex_array::<64>(text(args, 14)?, "group approval")?;
    let now = args.get(17).and_then(Value::as_u64).ok_or(REFUSED)?;
    let program = Program::Execute {
        expiry: body.expiry,
        rent_recipient: body.rent_recipient,
        signature,
        blockhash: key(args, 15)?,
        recipient: pay.recipient(),
    };
    if matches!(pay.payee, Payee::PublicUsdc(_))
        || now >= body.expiry
        || pay.expiry != body.expiry
        || body.group != group
    {
        return Err(REFUSED.into());
    }
    let digest = approval_digest(pins.deployment, &address, &body_bytes);
    sign::verify_strict(&group, &digest, &signature).map_err(|_| REFUSED)?;
    let old = transact::parse(&first.transact).map_err(|_| REFUSED)?;
    let owner = pins.for_pda()?;
    for data in [&old, &fresh_tx] {
        let bound = template::execution(&program, &owner, data).map_err(|_| REFUSED)?;
        if bound.digest != digest || bound.proposal != address || data.expiry != body.expiry {
            return Err(REFUSED.into());
        }
    }
    let intent = Intent::Program(program).encode();
    let pins_wire = pins.wire();
    let message = wasm::compile_proposal(&intent, &pins_wire, &fresh)?;
    let snapshot = Snapshot {
        nullifier_secret: roles::derive_pda(pins.deployment, &seed, &group)?.nullifier_secret,
        viewing_sk: roles::derive(&seed, &group)?.viewing_sk,
        fee_per_tree: 0,
        inputs: Vec::new(),
        used_salts: Vec::new(),
    };
    let fee_key = device_fee_key(text(args, 0)?, args.get(18))?;
    if fee_key["public"].as_str() != Some(text(args, 7)?) {
        return Err(REFUSED.into());
    }
    let check = Check {
        intent: &intent,
        pins: &pins_wire,
        snapshot: &snapshot.encode()?,
    };
    let signature = fee::sign(
        &message,
        &check,
        &json!({
            "now": now, "secret": fee_key["secret"],
        })
        .to_string(),
    )
    .map_err(|_| REFUSED)?;
    let signature = unhex_array::<64>(&signature, "execution signature")?;
    sign::verify_strict(&pins.payer, &message, &signature)?;
    Ok(json!({
        "txId": base58(&signature),
        "transaction": hex(&[message.as_slice(), &signature].concat()),
    })
    .to_string())
}
