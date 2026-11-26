//! Canonical USDC payout through the new execute tag, with a stub pool that
//! records the instruction and the actual signer privileges it received.

use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use spr_interface::{
    instruction::{InterfaceTransfer, TransactIxData},
    pda,
};
use zigs_min_multisig_svm_tests::{
    approval_ix, code, commitment, execute_metas, pool_signers, refused_with, sample_transact,
    serialize, Body, Rig, TxResult, NOW, PROGRAM_ID,
};

const EXECUTE_USDC: u8 = 4;
const DEVNET_USDC: Pubkey = Pubkey::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const MAINNET_USDC: Pubkey = Pubkey::from_str_const("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const AMOUNT: u64 = 5_250_000;

fn store_token_data(rig: &mut Rig, key: Pubkey, data: Vec<u8>) {
    let mut account = rig
        .svm
        .get_account(&rig.payer.pubkey())
        .expect("funded fixture account");
    account.data = data;
    account.owner = pda::spl_token_program_id();
    account.lamports = 2_100_000;
    rig.svm
        .set_account(key, account)
        .expect("store fixture account");
}

fn token_account(rig: &mut Rig, key: Pubkey, mint: Pubkey, owner: Pubkey, state: u8) {
    let mut data = vec![0; 165];
    data[..32].copy_from_slice(mint.as_ref());
    data[32..64].copy_from_slice(owner.as_ref());
    data[108] = state;
    store_token_data(rig, key, data);
}

struct Withdrawal {
    mint: Pubkey,
    vault: Pubkey,
    recipient: Pubkey,
    recipient_owner: Pubkey,
    body: Body,
    transact: TransactIxData,
}

fn stage(rig: &mut Rig, mint: Pubkey) -> Withdrawal {
    let recipient_owner = Pubkey::new_unique();
    let recipient = pda::associated_token_address(&recipient_owner, &mint);
    let (vault, spl_interface_bump) = pda::spl_interface_with_bump(&mint);
    let mut mint_data = vec![0; 82];
    mint_data[44..46].copy_from_slice(&[6, 1]);
    store_token_data(rig, mint, mint_data);
    token_account(rig, vault, mint, pda::shielded_pool_cpi_authority(), 1);
    token_account(rig, recipient, mint, recipient_owner, 1);
    let mut transact = sample_transact();
    transact.interface_transfers = vec![InterfaceTransfer::SplWithdrawal {
        amount: AMOUNT,
        spl_interface_bump,
    }];
    let mut body = rig.body_with(commitment(&serialize(&transact), &[(mint, recipient)]));
    body.expiry = transact.expiry_unix_ts;
    rig.create(&body).expect("create");
    Withdrawal {
        mint,
        vault,
        recipient,
        recipient_owner,
        body,
        transact,
    }
}

fn pay(
    rig: &mut Rig,
    withdrawal: &Withdrawal,
    transact: &TransactIxData,
    tag: u8,
    change_accounts: impl FnOnce(&mut Vec<AccountMeta>),
) -> TxResult {
    let mut metas = execute_metas(&rig.payer.pubkey(), &withdrawal.body, (1, 1), &[]);
    metas.extend([
        AccountMeta::new_readonly(pda::shielded_pool_cpi_authority(), false),
        AccountMeta::new_readonly(withdrawal.mint, false),
        AccountMeta::new(withdrawal.vault, false),
        AccountMeta::new(withdrawal.recipient, false),
        AccountMeta::new_readonly(pda::spl_token_program_id(), false),
    ]);
    change_accounts(&mut metas);
    let mut data = vec![tag];
    data.extend(serialize(transact));
    let approval = approval_ix(&rig.group, &withdrawal.body.digest());
    rig.send(
        &[
            approval,
            Instruction::new_with_bytes(PROGRAM_ID, &data, metas),
        ],
        &[],
    )
}

#[test]
fn the_legacy_tag_refuses_usdc_and_the_new_tag_uses_the_same_owner_and_closes_the_proposal() {
    let mut rig = Rig::new();
    let withdrawal = stage(&mut rig, DEVNET_USDC);
    assert_eq!(
        refused_with(pay(&mut rig, &withdrawal, &withdrawal.transact, 1, |_| {})),
        code::UNSUPPORTED_TRANSACT
    );
    let meta = pay(
        &mut rig,
        &withdrawal,
        &withdrawal.transact,
        EXECUTE_USDC,
        |_| {},
    )
    .expect("the approved USDC withdrawal reaches the pool");
    let call = meta
        .inner_instructions
        .iter()
        .flatten()
        .next()
        .expect("pool call");
    assert_eq!(&call.instruction.data[1..], serialize(&withdrawal.transact));
    assert_eq!(
        pool_signers(&meta),
        vec![true, false, false, false, false, false, true, false, false, false, false, false]
    );
    assert_eq!(
        refused_with(pay(
            &mut rig,
            &withdrawal,
            &withdrawal.transact,
            EXECUTE_USDC,
            |_| {}
        )),
        code::NOT_A_PROPOSAL
    );
}

#[test]
fn only_the_exact_amount_expiry_and_canonical_destination_pass() {
    let mut rig = Rig::new();
    let withdrawal = stage(&mut rig, DEVNET_USDC);
    let mut changed = withdrawal.transact.clone();
    let (_, bump) = pda::spl_interface_with_bump(&DEVNET_USDC);
    changed.interface_transfers = vec![InterfaceTransfer::SplWithdrawal {
        amount: AMOUNT + 1,
        spl_interface_bump: bump,
    }];
    assert_eq!(
        refused_with(pay(&mut rig, &withdrawal, &changed, EXECUTE_USDC, |_| {})),
        code::COMMITMENT_MISMATCH
    );

    let mut changed = withdrawal.transact.clone();
    changed.expiry_unix_ts -= 1;
    assert_eq!(
        refused_with(pay(&mut rig, &withdrawal, &changed, EXECUTE_USDC, |_| {})),
        code::UNSUPPORTED_TRANSACT
    );

    let other_owner = Pubkey::new_unique();
    let other_recipient = pda::associated_token_address(&other_owner, &DEVNET_USDC);
    token_account(&mut rig, other_recipient, DEVNET_USDC, other_owner, 1);
    let result = pay(
        &mut rig,
        &withdrawal,
        &withdrawal.transact,
        EXECUTE_USDC,
        |metas| {
            let recipient_at = metas.len() - 2;
            metas[recipient_at].pubkey = other_recipient;
        },
    );
    assert_eq!(refused_with(result), code::COMMITMENT_MISMATCH);

    rig.set_time(withdrawal.body.expiry + 1);
    assert_eq!(
        refused_with(pay(
            &mut rig,
            &withdrawal,
            &withdrawal.transact,
            EXECUTE_USDC,
            |_| {}
        )),
        code::EXPIRED
    );
}

#[test]
fn other_legs_substituted_accounts_and_unusable_tokens_are_refused() {
    let mut rig = Rig::new();
    let withdrawal = stage(&mut rig, DEVNET_USDC);
    let (_, bump) = pda::spl_interface_with_bump(&DEVNET_USDC);
    for legs in [
        vec![],
        vec![InterfaceTransfer::SolWithdrawal { amount: AMOUNT }],
        vec![InterfaceTransfer::SplDeposit {
            amount: AMOUNT,
            spl_interface_bump: bump,
        }],
        vec![
            InterfaceTransfer::SplWithdrawal {
                amount: AMOUNT,
                spl_interface_bump: bump
            };
            2
        ],
    ] {
        let mut changed = withdrawal.transact.clone();
        changed.interface_transfers = legs;
        assert_eq!(
            refused_with(pay(&mut rig, &withdrawal, &changed, EXECUTE_USDC, |_| {})),
            code::UNSUPPORTED_TRANSACT
        );
    }
    for slot in 1..=5 {
        let result = pay(
            &mut rig,
            &withdrawal,
            &withdrawal.transact,
            EXECUTE_USDC,
            |metas| {
                let at = metas.len() - slot;
                metas[at].pubkey = Pubkey::new_unique();
            },
        );
        assert_eq!(refused_with(result), code::BAD_SPP_ACCOUNTS);
    }
    let mut wrong_bump = withdrawal.transact.clone();
    wrong_bump.interface_transfers = vec![InterfaceTransfer::SplWithdrawal {
        amount: AMOUNT,
        spl_interface_bump: bump.wrapping_sub(1),
    }];
    assert_eq!(
        refused_with(pay(
            &mut rig,
            &withdrawal,
            &wrong_bump,
            EXECUTE_USDC,
            |_| {}
        )),
        code::BAD_SPP_ACCOUNTS
    );

    token_account(
        &mut rig,
        withdrawal.recipient,
        DEVNET_USDC,
        withdrawal.recipient_owner,
        2,
    );
    assert_eq!(
        refused_with(pay(
            &mut rig,
            &withdrawal,
            &withdrawal.transact,
            EXECUTE_USDC,
            |_| {}
        )),
        code::BAD_SPP_ACCOUNTS
    );
    token_account(
        &mut rig,
        withdrawal.recipient,
        DEVNET_USDC,
        Pubkey::new_unique(),
        1,
    );
    assert_eq!(
        refused_with(pay(
            &mut rig,
            &withdrawal,
            &withdrawal.transact,
            EXECUTE_USDC,
            |_| {}
        )),
        code::BAD_SPP_ACCOUNTS
    );
    assert!(withdrawal.body.expiry > NOW);
}

#[test]
fn candidate_devnet_accepts_only_its_own_usdc_mint() {
    // A mainnet candidate build is forbidden by the crate feature guard.
    let mut rig = Rig::new();
    let foreign = stage(&mut rig, MAINNET_USDC);
    assert_eq!(
        refused_with(pay(
            &mut rig,
            &foreign,
            &foreign.transact,
            EXECUTE_USDC,
            |_| {}
        )),
        code::BAD_SPP_ACCOUNTS
    );
    let own = stage(&mut rig, DEVNET_USDC);
    pay(&mut rig, &own, &own.transact, EXECUTE_USDC, |_| {})
        .expect("the devnet USDC mint");
}

/// Runs only through the local handoff harness; the vector contains synthetic public data.
#[test]
#[ignore = "requires a freshly generated wallet handoff"]
fn wallet_two_seat_approval_executes_on_the_candidate_program() {
    use solana_ed25519_program::new_ed25519_instruction_with_signature;
    use zigs_min_multisig_svm_tests::DEVNET;

    let path = std::env::var_os("ZIGS_USDC_HANDOFF_PATH").expect("synthetic handoff path");
    let vector = std::fs::read(path).expect("read synthetic public handoff");
    assert!(vector.len() > 256);
    let key = |offset| Pubkey::new_from_array(vector[offset..offset + 32].try_into().unwrap());
    let group = key(0);
    let payer = key(32);
    let recipient_owner = key(64);
    let recipient = key(96);
    let commitment: [u8; 32] = vector[128..160].try_into().unwrap();
    let digest: [u8; 32] = vector[160..192].try_into().unwrap();
    let signature: [u8; 64] = vector[192..256].try_into().unwrap();
    let transact = &vector[256..];
    let mut rig = Rig::new();
    rig.set_time(NOW - 3_600);
    let mut mint_data = vec![0; 82];
    mint_data[44..46].copy_from_slice(&[6, 1]);
    store_token_data(&mut rig, DEVNET_USDC, mint_data);
    let vault = pda::spl_interface_with_bump(&DEVNET_USDC).0;
    token_account(&mut rig, vault, DEVNET_USDC, pda::shielded_pool_cpi_authority(), 1);
    token_account(&mut rig, recipient, DEVNET_USDC, recipient_owner, 1);
    assert_eq!(recipient, pda::associated_token_address(&recipient_owner, &DEVNET_USDC));
    let body = Body { commitment, group, expiry: NOW, rent_recipient: payer,
        authorities: vec![payer], deploy: DEVNET };
    assert_eq!(body.digest(), digest);
    rig.create(&body).expect("create the wallet-approved proposal");
    let mut metas = execute_metas(&rig.payer.pubkey(), &body, (1, 1), &[]);
    metas.extend([
        AccountMeta::new_readonly(pda::shielded_pool_cpi_authority(), false),
        AccountMeta::new_readonly(DEVNET_USDC, false),
        AccountMeta::new(vault, false), AccountMeta::new(recipient, false),
        AccountMeta::new_readonly(pda::spl_token_program_id(), false),
    ]);
    assert_eq!(transact[0], 16);
    let mut data = vec![EXECUTE_USDC];
    data.extend_from_slice(&transact[1..]);
    let approve = new_ed25519_instruction_with_signature(&digest, &signature, &group.to_bytes());
    let mut bad_signature = signature;
    bad_signature[0] ^= 1;
    let bad = new_ed25519_instruction_with_signature(&digest, &bad_signature, &group.to_bytes());
    let execute = Instruction::new_with_bytes(PROGRAM_ID, &data, metas.clone());
    assert!(rig.send(&[bad, execute], &[]).is_err());
    assert!(rig.exists(&body.proposal()));
    let other_owner = Pubkey::new_unique();
    let other_recipient = pda::associated_token_address(&other_owner, &DEVNET_USDC);
    token_account(&mut rig, other_recipient, DEVNET_USDC, other_owner, 1);
    let mut changed = metas.clone();
    let recipient_index = changed.len() - 2;
    changed[recipient_index] = AccountMeta::new(other_recipient, false);
    let wrong_recipient = Instruction::new_with_bytes(PROGRAM_ID, &data, changed);
    assert_eq!(refused_with(rig.send(&[approve.clone(), wrong_recipient], &[])),
        code::COMMITMENT_MISMATCH);
    assert!(rig.exists(&body.proposal()));
    rig.send(&[approve, Instruction::new_with_bytes(PROGRAM_ID, &data, metas)], &[])
        .expect("candidate program accepts the wallet's exact two-seat approval");
    assert!(!rig.exists(&body.proposal()));
}
