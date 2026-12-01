//! "Make private": the plain intent `ShieldSol` of the public side of a private wallet. The
//! deposit equals the pool deposit of Add SOL but for its source, the checker accepts only the
//! compiled bytes, and the group signs it by FROST. Fixtures only: synthetic keys, no chain.

#[path = "support/plain.rs"]
mod support;

use p3_check::consts::*;
use p3_check::intent::Intent;
use p3_check::pins::Pins;
use p3_check::plain::{Cluster, Mode, PlainIntent, PlainPins, Wallet, PINS_PRIVATE_LEN};
use p3_check::plain_chain::Role;
use p3_check::plain_check::PlainSigner;
use p3_check::plain_template::{compile, private_identity, CU_MARGIN, CU_SYSTEM};
use p3_check::rule::PlainRule;
use p3_check::template::{expected, Data, CU_CAP_SHIELD};
use support::*;

const NK: Key = [4; 32];

fn shield(lamports: u64) -> PlainIntent {
    PlainIntent::ShieldSol {
        k: 3,
        nonce: NONCE_VALUE,
        lamports,
    }
}

fn shared(cluster: Cluster) -> PlainPins {
    PlainPins {
        wallet: Wallet::new(cluster, Mode::Shared).expect("shared"),
        private_nk: Some(NK),
        ..pins(cluster)
    }
}

fn case(cluster: Cluster, lamports: u64) -> Case {
    let (intent, pins) = (shield(lamports), shared(cluster));
    let chain = healthy_chain(&intent, &pins);
    Case {
        intent,
        pins,
        chain,
    }
}

#[test]
fn the_intent_and_the_pins_round_trip_on_the_wire() {
    let intent = shield(LAMPORTS);
    let wire = intent.encode();
    assert_eq!((wire[0], wire.len()), (18, 1 + 4 + 32 + 8));
    assert_eq!(PlainIntent::decode(&wire).expect("decode"), intent);
    assert!(PlainIntent::decode(&wire[..wire.len() - 1]).is_err());
    assert!(PlainIntent::decode(&[wire, vec![0]].concat()).is_err());
    let pins = shared(Cluster::Devnet);
    let wire = pins.wire();
    assert_eq!(wire.len(), PINS_PRIVATE_LEN);
    assert_eq!(PlainPins::decode(&wire).expect("decode"), pins);
    // A plain wallet never carries the private pin.
    let mut plain = wire.clone();
    plain[1] = 1;
    assert!(PlainPins::decode(&plain).is_err());
}

#[test]
fn the_deposit_is_the_pool_deposit_of_add_sol_with_the_group_key_as_the_source() {
    let plain = shared(Cluster::Devnet);
    let pool = Pins::devnet(plain.group, [3; 32], [2; 33], plain.payer, NK)
        .expect("pool pins")
        .for_pda()
        .expect("the PDA identity");
    let add_sol = Intent::Shield {
        blockhash: BLOCKHASH,
        amount: LAMPORTS,
        held: 0,
    };
    let want = expected(&add_sol, &pool, None).expect("pool template");
    let want = want.ixs.last().expect("the deposit");
    let compiled = compile(&shield(LAMPORTS), &plain).expect("compile");
    assert_eq!(compiled.ixs.len(), 2, "advance the nonce, then deposit");
    let have = &compiled.ixs[1];
    assert_eq!(have.program, want.program);
    let (Data::Exact(have_data), Data::Fields(want_data)) = (&have.data, &want.data) else {
        panic!("the data kinds");
    };
    assert_eq!(have_data, want_data, "the same owner, view tag and amount");
    assert_eq!(have.accounts.len(), want.accounts.len());
    for (at, (have, want)) in have.accounts.iter().zip(&want.accounts).enumerate() {
        assert_eq!((have.signer, have.writable), (want.signer, want.writable));
        let key = if at == 1 { plain.group } else { want.key };
        assert_eq!(have.key, key, "account {at}");
    }
    assert_eq!(private_identity(&plain).expect("identity").0, pool.group);
    assert_eq!(compiled.units, CU_SYSTEM + CU_CAP_SHIELD + CU_MARGIN);
    // The payer pays the fee, the group key is the second signer and nothing else signs.
    assert_eq!(compiled.message.keys[0], plain.payer);
    assert_eq!(compiled.message.keys[1], plain.group);
    assert_eq!(compiled.message.header[0], 2);
}

#[test]
fn the_checker_accepts_the_compiled_message_on_both_clusters_for_both_signers() {
    for cluster in CLUSTERS {
        let case = case(cluster, LAMPORTS);
        let bytes = case.bytes();
        for signer in [PlainSigner::Fee, PlainSigner::Group] {
            let report = case.run(&bytes, signer).expect("a verdict");
            assert!(report.violations.is_empty(), "{:?}", report.violations);
            let screen = report.screen.expect("screen");
            assert!(screen.contains("intent shield-sol"));
            assert!(screen.contains("amount 1.500000000"));
            assert!(screen.contains("symbol SOL"));
            assert!(screen.contains("private-owner "));
            assert!(!screen.contains("recipient "));
        }
    }
    let devnet = case(Cluster::Devnet, LAMPORTS).bytes();
    let mainnet = case(Cluster::Mainnet, LAMPORTS).bytes();
    assert_ne!(devnet, mainnet, "another approvals program, another owner");
}

#[test]
fn only_the_public_side_of_a_private_wallet_with_its_private_pin_compiles_it() {
    let intent = shield(LAMPORTS);
    for cluster in CLUSTERS {
        assert!(compile(&intent, &pins(cluster)).is_err(), "a plain wallet");
        let mut no_pin = shared(cluster);
        no_pin.private_nk = None;
        assert!(compile(&intent, &no_pin).is_err(), "no private pin");
        assert!(compile(&intent, &shared(cluster)).is_ok());
    }
}

#[test]
fn another_private_pin_amount_or_source_is_refused() {
    let good = case(Cluster::Devnet, LAMPORTS);
    let bytes = good.bytes();
    // A proposer with another `nullifier_pk` compiles another owner: this device refuses it.
    let mut other = good.clone();
    other.pins.private_nk = Some([5; 32]);
    assert!(other.rules(&bytes).contains(&PlainRule::PlainData));
    let more = case(Cluster::Devnet, LAMPORTS + 1);
    assert!(more.rules(&bytes).contains(&PlainRule::PlainData));
    // One changed byte of the deposit data, and the group key moved out of the source.
    let data = edit(&bytes, |msg| msg.ixs[1].data[40] ^= 1);
    assert!(good.rules(&data).contains(&PlainRule::PlainData));
    let source = edit(&bytes, |msg| msg.ixs[1].accounts[1] = 0);
    assert!(good.rules(&source).contains(&PlainRule::PlainAccounts));
}

#[test]
fn the_amount_and_the_rent_rules_of_a_sol_send_hold_for_the_deposit() {
    assert!(case(Cluster::Devnet, 0).refuses(PlainRule::PlainAmount));
    let over = case(Cluster::Devnet, LAMPORTS).lamports(Role::Group, LAMPORTS - 1);
    assert!(over.refuses(PlainRule::PlainAmount));
    let dust = case(Cluster::Devnet, LAMPORTS).lamports(Role::Group, LAMPORTS + 1);
    assert!(dust.refuses(PlainRule::PlainRentGroup));
    let all = case(Cluster::Devnet, LAMPORTS).lamports(Role::Group, LAMPORTS);
    assert!(all.accepts(), "the whole balance leaves 0");
}

/// Prints an unsigned transaction with the deposit alone, for `simulateTransaction` with
/// `sigVerify` false: `SIM_PAYER` and `SIM_SOURCE` are the hex keys of two funded accounts.
#[test]
#[ignore = "prints a transaction for a read-only simulation"]
fn print_a_deposit_for_simulation() {
    let key = |name: &str| -> Key {
        let text = std::env::var(name).expect("the key");
        p3_check::codec::unhex_array(&text, name).expect("hex")
    };
    let mut pins = shared(Cluster::Devnet);
    (pins.payer, pins.group) = (key("SIM_PAYER"), key("SIM_SOURCE"));
    let compiled = compile(&shield(3_000_000), &pins).expect("compile");
    let exp = p3_check::template::Expected {
        ixs: vec![compiled.ixs[1].clone()],
        limits: p3_check::template::Limits {
            cu_cap: compiled.units,
            cu_floor: compiled.units,
            loaded_min: p3_check::template::LOADED_MAX,
            priority_max: 0,
        },
    };
    let config = p3_check::template::template_config(&exp.limits);
    let message = p3_check::template::build(&exp, &pins.payer, BLOCKHASH, config, None)
        .and_then(|message| p3_check::v1::write(&message))
        .expect("message");
    let signers = usize::from(message[1]);
    println!("signers {signers}");
    println!("message {}", p3_check::bytes::hex(&message));
}
