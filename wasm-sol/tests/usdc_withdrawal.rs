//! The SPL candidate preserves wallet-side approval over the exact withdrawal on either cluster.
//! The fixture has dummy proof bytes. Program execution with a valid proof is a separate test.
#[path = "support/ceremony.rs"]
mod ceremony;
mod common;

use common::fixture::{payee, Fixture, Spec};
use common::{EXPIRY, NOW};
use ed25519_dalek::{Signer as _, SigningKey};
use p3_check::approve::Device;
use p3_check::beta::{approve_message, approve_payment, Signer};
use p3_check::consts::{Key, ATA_PROGRAM, MS_EXECUTE_USDC, TOKEN_PROGRAM};
use p3_check::intent::{Intent, Payee, Program};
use p3_check::pay::{approve_pay, Account, Chain, Read, Seen};
use p3_check::pda::find_program_address;
use p3_check::plan::{Plan, Proposal};
use p3_check::program::{commitment, proposal_address, Deployment, DEVNET, KIND_PROPOSAL, MAINNET};
use p3_check::rule::Rule;
use p3_check::sign::{self, ApprovalCheck, Check};
use p3_check::template::compile;
use p3_check::transact::Leg;
use p3_check::v1;
use std::collections::BTreeMap;

fn withdrawal(row: &'static Deployment, group: Key, recipient: Key) -> (Fixture, Key) {
    let mint = row.usdc_mint();
    let spec = Spec {
        inputs: vec![(mint, 100)],
        withdraw: 0,
        change_delta: -30,
        ..Spec::withdrawal()
    };
    let mut fixture = Fixture::payment_on(row, &spec, group, payee());
    let (_, bump) = find_program_address(&[b"spl_asset_vault", &mint], &fixture.pins.pool).unwrap();
    let ata = find_program_address(&[&recipient, &TOKEN_PROGRAM, &mint], &ATA_PROGRAM)
        .unwrap()
        .0;
    fixture.tx.legs = vec![Leg::Spl {
        withdrawal: true,
        amount: 30,
        bump,
    }];
    let Intent::Program(Program::Approve { pay }) = &mut fixture.intent else {
        panic!("approval")
    };
    pay.payee = Payee::PublicUsdc(recipient);
    pay.mint = mint;
    pay.amount = 30;
    (fixture, ata)
}

fn seen(fixture: &Fixture, ata: Key) -> Seen {
    let row = fixture.pins.deployment;
    let committed = commitment(
        &fixture.tx.private_tx_hash,
        &fixture.tx,
        &[(row.usdc_mint(), ata)],
    )
    .unwrap();
    let body = p3_check::template::body_of(&fixture.pins, committed, EXPIRY, fixture.pins.payer)
        .write()
        .unwrap();
    let (_, bump) = proposal_address(row, &fixture.pins.multisig, &committed, &body).unwrap();
    Seen {
        account: Some(Account {
            owner: row.program,
            data: [&[KIND_PROPOSAL, bump][..], body.as_slice()].concat(),
        }),
        approved: Vec::new(),
    }
}

#[test]
fn wallet_approves_exact_usdc_and_compiles_only_the_versioned_execute() {
    let group = SigningKey::from_bytes(&[31; 32]);
    let card = SigningKey::from_bytes(&[32; 32]).verifying_key().to_bytes();
    for row in [&DEVNET, &MAINNET] {
        let (fixture, ata) = withdrawal(row, group.verifying_key().to_bytes(), card);
        let seen = seen(&fixture, ata);
        let request = fixture.proposal();
        assert_eq!(
            Intent::decode(&request.intent.encode()).unwrap(),
            request.intent
        );
        assert_eq!(request.intent.encode()[0], 0x10);
        let payment =
            approve_payment(&request, &fixture.device(), &seen, None).expect("USDC approval");
        assert_eq!(payment.summary.recipient, Some(ata));
        assert_eq!(payment.summary.withdrawn, 0);
        let token = payment.summary.withdrawn_token.unwrap();
        assert_eq!((token.mint, token.amount), (row.usdc_mint(), 30));
        assert_eq!(payment.summary.change[0].amount, 70);

        let create = Intent::Program(Program::Propose {
            pay: request.intent.pay().unwrap().clone(),
            commitment: payment.commitment,
            blockhash: [33; 32],
        });
        assert_eq!(create.encode()[0], 0x11);
        assert_eq!(Intent::decode(&create.encode()).unwrap(), create);
        let create_message =
            v1::write(&compile(&create, &fixture.pins.for_pda().unwrap(), None).unwrap()).unwrap();
        let create_proposal = Proposal {
            intent: create,
            ..request
        };
        approve_message(
            &create_message,
            &create_proposal,
            &fixture.device(),
            Signer::Fee,
        )
        .expect("create");

        let execute = Intent::Program(Program::ExecuteUsdc {
            expiry: EXPIRY,
            rent_recipient: fixture.pins.payer,
            signature: group.sign(&payment.digest).to_bytes(),
            blockhash: [34; 32],
            recipient: card,
            mint: token.mint,
        });
        assert_eq!(execute.encode()[0], 0x12);
        assert_eq!(Intent::decode(&execute.encode()).unwrap(), execute);
        let mut msg = compile(
            &execute,
            &fixture.pins.for_pda().unwrap(),
            Some(&fixture.tx),
        )
        .unwrap();
        let ix = msg.ixs.last().unwrap();
        assert_eq!(ix.data[0], MS_EXECUTE_USDC);
        let expected_vault =
            find_program_address(&[b"spl_asset_vault", &token.mint], &fixture.pins.pool)
                .unwrap()
                .0;
        let accounts = ix
            .accounts
            .iter()
            .rev()
            .take(5)
            .rev()
            .map(|at| msg.keys[*at as usize])
            .collect::<Vec<_>>();
        assert_eq!(
            accounts,
            [
                fixture.pins.cpi_authority().unwrap(),
                token.mint,
                expected_vault,
                ata,
                TOKEN_PROGRAM
            ]
        );
        let proposal = Proposal {
            intent: execute,
            plan: Plan::default(),
            transact: fixture.tx.write().unwrap(),
        };
        approve_message(
            &v1::write(&msg).unwrap(),
            &proposal,
            &fixture.device(),
            Signer::Fee,
        )
        .expect("execute");
        // A fresh proof can carry an attestation without changing the prior approval.
        let mut attested = fixture.tx.clone();
        let mut signature = [4; 65];
        signature[64] = 1;
        attested.attestation = Some(signature);
        let signed = compile(
            &proposal.intent,
            &fixture.pins.for_pda().unwrap(),
            Some(&attested),
        )
        .unwrap();
        let signed_data = &signed.ixs.last().unwrap().data;
        assert_eq!(&signed_data[..ix.data.len()], ix.data.as_slice());
        assert_eq!(signed_data[ix.data.len()], 0);
        assert_eq!(&signed_data[ix.data.len() + 1..], &signature);
        let signed_proposal = Proposal {
            intent: proposal.intent.clone(),
            plan: Plan::default(),
            transact: attested.write().unwrap(),
        };
        approve_message(
            &v1::write(&signed).unwrap(),
            &signed_proposal,
            &fixture.device(),
            Signer::Fee,
        )
        .expect("attested execute");
        let expired = Device {
            now: EXPIRY,
            ..fixture.device()
        };
        assert!(
            approve_message(&v1::write(&msg).unwrap(), &proposal, &expired, Signer::Fee).is_err()
        );
        msg.ixs.last_mut().unwrap().data[0] = 1;
        assert!(approve_message(
            &v1::write(&msg).unwrap(),
            &proposal,
            &fixture.device(),
            Signer::Fee
        )
        .is_err());
    }
}

#[test]
fn approval_refuses_altered_amount_mint_or_recipient_binding() {
    let card = SigningKey::from_bytes(&[34; 32]).verifying_key().to_bytes();
    let (fixture, ata) = withdrawal(&MAINNET, [35; 32], card);
    let seen = seen(&fixture, ata);
    let pins = fixture.pins.for_pda().unwrap();
    let device = Device {
        pins: &pins,
        now: NOW,
        snapshot: &fixture.snapshot,
    };
    let pay = fixture.intent.pay().unwrap();
    let tx_data = fixture.tx.write().unwrap();
    let result = |pay| {
        approve_pay(
            (pay, &fixture.plan, &tx_data),
            &device,
            Some(&seen),
            Read::Device(None),
        )
    };
    let mut amount = pay.clone();
    amount.amount += 1;
    assert!(result(&amount)
        .unwrap_err()
        .violations
        .iter()
        .any(|v| v.rule == Rule::LegMismatch));
    let mut other_mint = pay.clone();
    other_mint.mint = DEVNET.usdc_mint();
    assert!(result(&other_mint)
        .unwrap_err()
        .violations
        .iter()
        .any(|v| v.rule == Rule::LegAsset));
    let mut other_wallet = pay.clone();
    other_wallet.payee =
        Payee::PublicUsdc(SigningKey::from_bytes(&[36; 32]).verifying_key().to_bytes());
    assert!(result(&other_wallet)
        .unwrap_err()
        .violations
        .iter()
        .any(|v| v.rule == Rule::BodyCommitment));
}

#[test]
fn two_seats_are_required_to_approve_the_usdc_execute() {
    let group = ceremony::run(ceremony::WALLET, 2, 2);
    let card = SigningKey::from_bytes(&[37; 32]).verifying_key().to_bytes();
    let (fixture, ata) = withdrawal(&DEVNET, ceremony::unhex32(&group.done[0].group_key), card);
    let seen = seen(&fixture, ata);
    let payment = approve_payment(&fixture.proposal(), &fixture.device(), &seen, None).unwrap();
    let proposal = fixture.proposal().encode().unwrap();
    let pins = fixture.pins.wire();
    let snapshot = fixture.snapshot.encode().unwrap();
    let chain = Chain {
        seen: Some(seen),
        recipient: None,
    }
    .encode()
    .unwrap();
    let check = ApprovalCheck {
        check: Check {
            intent: &proposal,
            pins: &pins,
            snapshot: &snapshot,
        },
        chain: &chain,
    };
    let digest = hex::encode(payment.digest);
    let (mut nonces, mut commitments, mut shares) =
        (BTreeMap::new(), BTreeMap::new(), BTreeMap::new());
    for seat in [1, 2] {
        let key = &group.done[usize::from(seat) - 1].key_package;
        let result: serde_json::Value =
            serde_json::from_str(&sign::nonces(key, &digest).unwrap()).unwrap();
        nonces.insert(seat, result["nonces"].as_str().unwrap().to_owned());
        commitments.insert(seat, result["commitments"].as_str().unwrap().to_owned());
    }
    let aggregate = |shares: &BTreeMap<u16, String>| {
        sign::aggregate(
            &payment.digest,
            &group.done[0].public_key_package,
            &ceremony::map_json(&commitments),
            &ceremony::map_json(shares),
        )
    };
    for seat in [1, 2] {
        let round = ceremony::round_of(&group, seat, &nonces[&seat], &commitments);
        let result: serde_json::Value =
            serde_json::from_str(&sign::approval_share(&check, &round).unwrap()).unwrap();
        assert_eq!(result["digest"].as_str(), Some(digest.as_str()));
        shares.insert(seat, result["share"].as_str().unwrap().to_owned());
        if seat == 1 {
            assert!(aggregate(&shares).is_err());
        }
    }
    let signature: [u8; 64] = hex::decode(aggregate(&shares).unwrap())
        .unwrap()
        .try_into()
        .unwrap();
    if let Some(path) = std::env::var_os("ZIGS_USDC_HANDOFF_PATH") {
        let mut vector = Vec::new();
        vector.extend_from_slice(&fixture.pins.multisig);
        vector.extend_from_slice(&fixture.pins.payer);
        vector.extend_from_slice(&card);
        vector.extend_from_slice(&ata);
        vector.extend_from_slice(&payment.commitment);
        vector.extend_from_slice(&payment.digest);
        vector.extend_from_slice(&signature);
        vector.extend_from_slice(&fixture.tx.write().unwrap());
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .expect("create synthetic public handoff");
        file.write_all(&vector).expect("write synthetic public handoff");
    }
    let intent = Intent::Program(Program::ExecuteUsdc {
        expiry: EXPIRY,
        rent_recipient: fixture.pins.payer,
        signature,
        blockhash: [38; 32],
        recipient: card,
        mint: DEVNET.usdc_mint(),
    });
    let proposal = Proposal {
        intent,
        plan: Plan::default(),
        transact: fixture.tx.write().unwrap(),
    };
    let message = compile(
        &proposal.intent,
        &fixture.pins.for_pda().unwrap(),
        Some(&fixture.tx),
    )
    .unwrap();
    approve_message(
        &v1::write(&message).unwrap(),
        &proposal,
        &fixture.device(),
        Signer::Fee,
    )
    .unwrap();
}

#[test]
fn canonical_usdc_mints_have_the_expected_pool_asset_fields() {
    use p3_check::consts::{USDC_DEVNET, USDC_MAINNET};
    use p3_check::hashes::asset_field;

    assert_eq!(
        hex::encode(asset_field(&USDC_MAINNET).unwrap()),
        "05f55d0eacd0bb2fa177d7ba035e0116c70950b51f4ef62a9ef00c8029e45b26"
    );
    assert_eq!(
        hex::encode(asset_field(&USDC_DEVNET).unwrap()),
        "0914b59db5ec5ab652697a1c370aa01c251d3e32a2b1211fd5398cef6e5b5fba"
    );
}

/// Local synthetic wallet: approvals validate the same transaction later executed by the real pool.
#[test]
#[ignore = "requires the local real-pool handoff harness"]
fn sign_synthetic_real_pool_digest_with_two_seats() {
    use std::time::{Duration, Instant};
    let dir = std::path::PathBuf::from(std::env::var_os("ZIGS_USDC_REAL_HANDOFF_DIR").unwrap());
    let publish = |name: &str, bytes: &[u8]| {
        use std::io::Write;
        let temporary = dir.join(format!("{name}.part"));
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temporary).unwrap();
        file.write_all(bytes).unwrap();
        drop(file);
        std::fs::rename(temporary, dir.join(name)).unwrap();
    };
    let read = |name: &str, min: usize| {
        let until = Instant::now() + Duration::from_secs(300);
        loop {
            if let Ok(bytes) = std::fs::read(dir.join(name)) { if bytes.len() >= min { break bytes; } }
            assert!(Instant::now() < until, "local handoff timed out");
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    let group = ceremony::run(ceremony::WALLET, 2, 2);
    let group_key = ceremony::unhex32(&group.done[0].group_key);
    publish("group.bin", &group_key);
    let note = read("note.bin", 98);
    let blinding: [u8; 32] = note[0..32].try_into().unwrap();
    let recipient: [u8; 32] = note[32..64].try_into().unwrap();
    let seed: [u8; 32] = note[64..96].try_into().unwrap();
    let root_index = u16::from_le_bytes(note[96..98].try_into().unwrap());
    let spec = Spec { inputs: vec![(DEVNET.usdc_mint(), 5_250_000)], withdraw: 0,
        change_delta: -5_250_000, ..Spec::withdrawal() };
    let mut fixture = Fixture::payment_on(&DEVNET, &spec, group_key, payee());
    fixture.snapshot.inputs[0].blinding = blinding;
    let owner = p3_check::hashes::Utxo { owner_hash: fixture.owner.owner_hash(),
        mint: DEVNET.usdc_mint(), amount: 5_250_000, blinding };
    let nf = owner.nullifier(p3_check::hashes::TREE_ID, &fixture.snapshot.nullifier_secret).unwrap();
    fixture.tx.inputs[0].nullifier = nf;
    fixture.tx.tree_contexts[0].utxo_root_index = root_index;
    fixture.plan.blinding_seed = seed;
    fixture.plan.outputs[0].mint = [0; 32];
    fixture.plan.outputs[0].role = p3_check::plan::Role::Dummy;
    for (slot, output) in fixture.plan.outputs.iter_mut().enumerate() {
        output.blinding = common::fixture::slot_blinding(&nf, &seed, slot);
    }
    fixture.tx.tx_viewing_pk = fixture.tx_key().public();
    fixture.resync();
    let (_, bump) = find_program_address(&[b"spl_asset_vault", &DEVNET.usdc_mint()], &fixture.pins.pool).unwrap();
    fixture.tx.legs = vec![Leg::Spl { withdrawal: true, amount: 5_250_000, bump }];
    let Intent::Program(Program::Approve { pay }) = &mut fixture.intent else { panic!("approval") };
    pay.payee = Payee::PublicUsdc(recipient);
    pay.mint = DEVNET.usdc_mint();
    pay.amount = 5_250_000;
    fixture.reprove();
    publish("tx.bin", &fixture.tx.write().unwrap());
    let proof_tx = read("proof-tx.bin", 400);
    let proven = p3_check::transact::parse(&proof_tx).unwrap();
    let mut expected = fixture.tx.clone();
    expected.proof = proven.proof;
    assert_eq!(proven, expected, "the prover must not change the approved transaction");
    fixture.tx = proven;
    let ata = find_program_address(&[&recipient, &TOKEN_PROGRAM, &DEVNET.usdc_mint()], &ATA_PROGRAM).unwrap().0;
    let observed = seen(&fixture, ata);
    let payment = approve_payment(&fixture.proposal(), &fixture.device(), &observed, None).unwrap();
    let mut changed = fixture.proposal();
    let Intent::Program(Program::Approve { pay }) = &mut changed.intent else { panic!("approval") };
    pay.amount += 1;
    assert!(approve_payment(&changed, &fixture.device(), &observed, None).is_err());
    let mut changed = fixture.proposal();
    let Intent::Program(Program::Approve { pay }) = &mut changed.intent else { panic!("approval") };
    pay.payee = Payee::PublicUsdc([0xaa; 32]);
    assert!(approve_payment(&changed, &fixture.device(), &observed, None).is_err());
    let proposal = fixture.proposal().encode().unwrap();
    let pins = fixture.pins.wire();
    let snapshot = fixture.snapshot.encode().unwrap();
    let chain = Chain { seen: Some(observed), recipient: None }.encode().unwrap();
    let check = ApprovalCheck { check: Check { intent: &proposal, pins: &pins, snapshot: &snapshot }, chain: &chain };
    let digest = hex::encode(payment.digest);
    let (mut nonces, mut commitments, mut shares) = (BTreeMap::new(), BTreeMap::new(), BTreeMap::new());
    for seat in [1, 2] {
        let result: serde_json::Value = serde_json::from_str(&sign::nonces(&group.done[usize::from(seat)-1].key_package, &digest).unwrap()).unwrap();
        nonces.insert(seat, result["nonces"].as_str().unwrap().to_owned());
        commitments.insert(seat, result["commitments"].as_str().unwrap().to_owned());
    }
    for seat in [1, 2] {
        let round = ceremony::round_of(&group, seat, &nonces[&seat], &commitments);
        let result: serde_json::Value = serde_json::from_str(&sign::approval_share(&check, &round).unwrap()).unwrap();
        assert_eq!(result["digest"].as_str(), Some(digest.as_str()));
        shares.insert(seat, result["share"].as_str().unwrap().to_owned());
    }
    let sig = hex::decode(sign::aggregate(&payment.digest, &group.done[0].public_key_package,
        &ceremony::map_json(&commitments), &ceremony::map_json(&shares)).unwrap()).unwrap();
    publish("digest.bin", &payment.digest);
    publish("signature.bin", &sig);
}

#[test]
fn private_usdc_transfer_approved_without_spl_leg_on_both_clusters() {
    let group = SigningKey::from_bytes(&[41; 32]).verifying_key().to_bytes();
    for row in [&DEVNET, &MAINNET] {
        let mint = row.usdc_mint();
        let spec = Spec {
            inputs: vec![(mint, 100)],
            pay: Some((mint, 30)),
            ..Spec::transfer()
        };
        let fixture = Fixture::payment_on(row, &spec, group, payee());
        assert!(fixture.tx.legs.is_empty(), "private USDC uses no SPL leg");
        let committed = commitment(&fixture.tx.private_tx_hash, &fixture.tx, &[]).unwrap();
        let body = p3_check::template::body_of(&fixture.pins, committed, EXPIRY, fixture.pins.payer)
            .write()
            .unwrap();
        let (_, bump) = proposal_address(row, &fixture.pins.multisig, &committed, &body).unwrap();
        let seen = Seen {
            account: Some(Account {
                owner: row.program,
                data: [&[KIND_PROPOSAL, bump][..], body.as_slice()].concat(),
            }),
            approved: Vec::new(),
        };
        let request = fixture.proposal();
        assert_eq!(request.intent.encode()[0], 0x08);
        let payment =
            approve_payment(&request, &fixture.device(), &seen, None).expect("private USDC ok");
        assert!(payment.summary.withdrawn_token.is_none());
        assert_eq!(payment.summary.withdrawn, 0);
        assert_eq!(payment.summary.paid[0].amount, 30);
        assert_eq!(payment.summary.change[0].amount, 70);

        let mut wrong_mint = fixture.proposal();
        let Intent::Program(Program::Approve { pay }) = &mut wrong_mint.intent else {
            panic!("approval");
        };
        pay.mint = [0; 32];
        assert!(
            approve_payment(&wrong_mint, &fixture.device(), &seen, None).is_err(),
            "SOL mint intent must not approve a USDC transfer",
        );
    }
}
