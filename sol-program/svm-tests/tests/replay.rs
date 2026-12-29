//! SOL-41, review finding R4 (ZOLANA.md 7.2): after `execute`, the same body can be created again,
//! and the same approval executes again. The approvals program does not stop that; the shielded
//! pool does. This test runs the pool of the pinned privacy-rings commit with a funded input and
//! real proofs, in the same LiteSVM as the approvals program:
//!
//! 1. A group owner PDA holds a shielded SOL UTXO. An approved `execute` withdraws it to a payee.
//! 2. The proposal account is created again with the same body. The same approval executes again
//!    with a new proof of the same statement.
//! 3. The pool refuses it with `ShieldedPoolError::NullifierAlreadyQueued` (7043). The guard is
//!    `load_unused_nullifier_pda` in the pool: the nullifier PDA of the first execute exists, so it
//!    is not an empty System account. Nothing changes: the transaction rolls back.
//!
//! The case after the nullifier PDA closes needs a forester batch proof (SOL-54), and this test
//! does not cover it.
//!
//! Needs a prover of that commit that serves `transfer_confidential_1_2` at `ZOLANA_PROVER_URL`,
//! and the outputs of `build.sh test`. Run it with `sh sol-program/build.sh proofs`.

use num_bigint::BigUint;
use solana_instruction::AccountMeta;
#[cfg(feature = "spl-usdc-candidate")]
use solana_instruction::Instruction;
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use spr_client::{
    PublicInputs, PublicTransfers, TransferInput, TransferInputs, TransferOutput, STATE_TREE_HEIGHT,
};
use spr_hasher::Poseidon;
use spr_interface::{
    error::ShieldedPoolError,
    instruction::{InterfaceTransfer, TransactIxData, TransactProof},
    pda,
    state::{cache::empty_cached_input_fields, read_tree_id},
    tree_slot::TreeSlot,
    INPUT_TREES, NULLIFIER_PDA_SIZE,
};
use spr_keypair::{hash::owner_hash, pubkey::PublicKey, NullifierKey};
use spr_merkle_tree::MerkleTree;
use spr_program_test::SprProgramTest;
use spr_test_utils::transact::{
    build_transfer_prover_inputs, change_and_dummy_outputs, derive_test_transfer_output_blindings,
    external_data_hash, inline_outputs, input_utxo, new_transact_ix_data, nullifier_tree,
    output_owner_pk_hashes, prove_and_verify_transfer, public_sol_field, set_output_owner_tags,
    single_tree_slots, sol_leg, sol_public_slots, spl_leg, spl_public_slots,
    test_private_tx_blinding, transact_input_flags, transfer_input, TransferInputArgs,
    TransferProverInputsArgs, TEST_BLINDING_SEED,
};
use spr_transaction::{instructions::transact::PrivateTxHash, Utxo};
use spr_tree::TreeAccount;
use zigs_min_multisig_svm_tests::{
    approval_ix, devnet_elf, execute_ix, owner_address, recipient, refused_with, serialize,
    svm_deploy_file, Body, Rig, TxResult, DEVNET, NOW, POOL_ID, PROGRAM_ID,
};
#[cfg(feature = "spl-usdc-candidate")]
use zigs_min_multisig_svm_tests::{code, commitment, execute_metas, SYSTEM_ID};

const AMOUNT: u64 = 1_000_000_000;
/// Positions in the accounts of `execute` for one tree and one input (`execute_metas`).
const OUTPUT_TREE_AT: usize = 7;
const INPUT_TREE_AT: usize = 10;
const NULLIFIER_AT: usize = 11;

/// The pool with its protocol config and one tree.
struct Pool {
    rpc: SprProgramTest,
    #[cfg(feature = "spl-usdc-candidate")]
    authority: Keypair,
    tree: Pubkey,
    tree_id: u16,
}

/// The shielded identity of the group owner PDA: a PDA signing key and a fixed nullifier key.
struct Owner {
    address: Pubkey,
    key: PublicKey,
    nullifier_key: NullifierKey,
    nullifier_pk: [u8; 32],
    field: [u8; 32],
    pk_hash: [u8; 32],
}

impl Owner {
    fn new(address: Pubkey) -> Self {
        let key = PublicKey::from_pda(&address);
        let nullifier_key = NullifierKey::from_secret([9u8; 31]);
        let nullifier_pk = nullifier_key.pubkey().expect("nullifier pubkey");
        Self {
            address,
            key,
            field: owner_hash(&key, &nullifier_pk).expect("owner field"),
            pk_hash: key.owner_proof_input_hash().expect("owner pk hash"),
            nullifier_key,
            nullifier_pk,
        }
    }
}

/// A spend of the funded UTXO: the instruction data without its proof, and the proof inputs.
struct Spend {
    data: TransactIxData,
    inputs: TransferInputs,
    public_input_hash: [u8; 32],
    nullifier: [u8; 32],
}

/// The real input of a spend: its witness, its nullifier and the roots it is proven against.
struct Input {
    witness: TransferInput,
    nullifier: [u8; 32],
    utxo_hash: [u8; 32],
    root_index: u16,
    slots: [TreeSlot; INPUT_TREES],
}

/// The change output (zero amount, owned by the owner PDA) and one dummy output.
struct Outputs {
    witness: Vec<TransferOutput>,
    hashes: Vec<[u8; 32]>,
    change_pk: [u8; 32],
}

fn open_pool() -> Pool {
    let elf = svm_deploy_file("shielded_pool_program.so");
    let mut rpc = SprProgramTest::with_program_path(&elf)
        .expect("load the pool; run `sh sol-program/build.sh test` first");
    assert_eq!(
        rpc.program_id, POOL_ID,
        "the pool is at the pool id of the program"
    );
    let authority = Keypair::new();
    rpc.create_protocol_config(&authority)
        .expect("protocol config");
    let tree = rpc.create_tree(&authority).expect("tree");
    let tree_id = rpc
        .account_data(&tree)
        .as_deref()
        .and_then(read_tree_id)
        .expect("tree id");
    Pool {
        rpc,
        #[cfg(feature = "spl-usdc-candidate")]
        authority,
        tree,
        tree_id,
    }
}

/// The UTXO that a proofless SOL deposit puts in the pool for the owner PDA.
fn shield(pool: &mut Pool, owner: &Owner) -> Utxo {
    let depositor = pool.rpc.payer.insecure_clone();
    let event = pool
        .rpc
        .deposit_sol(&pool.tree, &depositor, AMOUNT, owner.field)
        .expect("deposit");
    pool.rpc
        .indexed_deposit_utxo(&event, owner.key)
        .expect("indexed deposit UTXO")
}

/// The latest UTXO root with its history index, and the nullifier root.
fn current_tree_roots(pool: &Pool) -> (u16, [u8; 32], [u8; 32]) {
    let mut data = pool.rpc.account_data(&pool.tree).expect("tree account");
    let mut account = TreeAccount::from_bytes(&mut data, pool.tree.to_bytes()).expect("load tree");
    let index = account.utxo_tree().current_root_index();
    let utxo_root = account.get_utxo_tree_root(index).expect("utxo root");
    (
        index,
        utxo_root,
        account.get_nullifier_tree_root(0).expect("nullifier root"),
    )
}

fn input_witness(pool: &Pool, owner: &Owner, utxo: &Utxo) -> Input {
    let zero = [0u8; 32];
    let utxo_hash = utxo
        .hash(&owner.nullifier_pk, &zero, &zero, pool.tree_id)
        .expect("utxo hash");
    let (root_index, utxo_root, nullifier_root) = current_tree_roots(pool);
    let mut state_tree = MerkleTree::<Poseidon>::new(STATE_TREE_HEIGHT, 0);
    state_tree.append(&utxo_hash).expect("append state leaf");
    assert_eq!(state_tree.root(), utxo_root, "state root gate");
    let state_path = state_tree
        .get_proof_of_leaf(0, true)
        .expect("state proof")
        .to_vec();
    let nf_tree = nullifier_tree().expect("nullifier tree");
    assert_eq!(nf_tree.root(), nullifier_root, "nullifier root gate");
    let nullifier = owner
        .nullifier_key
        .nullifier(&utxo_hash, &utxo.blinding)
        .expect("nullifier");
    let non_inclusion = nf_tree
        .get_non_inclusion_proof(&BigUint::from_bytes_be(&nullifier))
        .expect("non-inclusion proof");
    let witness = transfer_input(TransferInputArgs {
        utxo,
        owner_field: &owner.field,
        state_path: &state_path,
        state_path_index: 0,
        non_inclusion: &non_inclusion,
        tree_id: pool.tree_id,
        nullifier: &nullifier,
        owner_pk_hash: &owner.pk_hash,
        nullifier_key: &owner.nullifier_key,
    })
    .expect("real input");
    Input {
        witness,
        nullifier,
        utxo_hash,
        root_index,
        slots: single_tree_slots(pool.tree_id, utxo_root, nullifier_root),
    }
}

fn output_witness(owner: &Owner, input: &Input, tree_id: u16) -> Outputs {
    let change_pk = NullifierKey::from_secret([11u8; 31])
        .pubkey()
        .expect("change nullifier pubkey");
    let mut witness =
        change_and_dummy_outputs(owner.key, change_pk, [1u8; 31], &[[2u8; 31]], tree_id)
            .expect("change and dummy outputs");
    let hashes = derive_test_transfer_output_blindings(&input.nullifier, &mut witness)
        .expect("output blindings");
    Outputs {
        witness,
        hashes,
        change_pk,
    }
}

/// A full withdrawal of the UTXO to the payee `recipient(0)`, with the owner PDA
/// as the only owner signer. The fee payer is outside the circuit's signer list.
fn spend(pool: &Pool, owner: &Owner, utxo: &Utxo) -> Spend {
    spend_to(pool, owner, utxo, &recipient(0), None)
}

fn spend_to(
    pool: &Pool,
    owner: &Owner,
    utxo: &Utxo,
    recipient: &Pubkey,
    mint: Option<Pubkey>,
) -> Spend {
    let zero = [0u8; 32];
    let input = input_witness(pool, owner, utxo);
    let mut outputs = output_witness(owner, &input, pool.tree_id);
    let amount = utxo.amount;
    let (leg, binding) = match mint {
        Some(mint) => (
            InterfaceTransfer::SplWithdrawal {
                amount,
                spl_interface_bump: pda::spl_interface_bump(mint.as_array()),
            },
            spl_leg(&mint, recipient),
        ),
        None => (
            InterfaceTransfer::SolWithdrawal { amount },
            sol_leg(recipient),
        ),
    };
    let tags = inline_outputs(&outputs.hashes, &[owner.address.to_bytes(); 2]);
    let mut data = new_transact_ix_data(
        vec![input_utxo(input.nullifier)],
        input.root_index,
        vec![leg],
        tags,
    );
    data.expiry_unix_ts = NOW + 3_600;
    let tag_hashes = output_owner_pk_hashes(&data.outputs).expect("output owner pk hashes");
    set_output_owner_tags(
        &mut outputs.witness,
        &tag_hashes,
        &[outputs.change_pk, zero],
    );
    let external = external_data_hash(&data, &[binding]).expect("external data");
    let blinding = test_private_tx_blinding(&input.nullifier).expect("private tx blinding");
    let private_tx = PrivateTxHash::new(&[input.utxo_hash], &[outputs.hashes[0], zero], &blinding)
        .hash()
        .expect("private tx hash");
    let mut signers = vec![owner.pk_hash];
    // PublicInputs hashes the supplied vector verbatim; the proof circuit and pool
    // both right-pad it to the shape's fixed width.
    signers.resize(
        spr_interface::shape::Shape::new(1, outputs.hashes.len()).signer_width(),
        zero,
    );
    let flags = transact_input_flags(std::slice::from_ref(&input.witness));
    let withdrawn = i64::try_from(amount).expect("amount");
    let public_amount = public_sol_field(Some(-withdrawn));
    let (assets, amounts) = match mint {
        Some(mint) => spl_public_slots(public_amount, mint.as_array()).expect("SPL asset slot"),
        None => sol_public_slots(public_amount),
    };
    let public_input_hash = PublicInputs {
        nullifiers: &[input.nullifier],
        output_hashes: &outputs.hashes,
        tree_slots: &input.slots,
        output_tree_id: pool.tree_id,
        private_tx: &private_tx,
        external_data_hash: &external,
        public_transfers: &PublicTransfers { assets, amounts },
        ring_program_id: &zero,
        input_flags: &flags,
        signer_pk_hashes: &signers,
        output_owner_pk_hashes: Some(&tag_hashes),
        cached_inputs: empty_cached_input_fields(1).expect("cache selection"),
    }
    .hash()
    .expect("public input hash");
    let inputs = build_transfer_prover_inputs(TransferProverInputsArgs {
        inputs: vec![input.witness],
        outputs: outputs.witness,
        tree_slots: input.slots,
        output_tree_id: pool.tree_id,
        blinding_seed: TEST_BLINDING_SEED,
        external_data_hash: external,
        private_tx_hash: private_tx,
        public_slot_assets: assets,
        public_slot_amounts: amounts,
        signer_pk_hashes: signers.to_vec(),
        public_input_hash,
    });
    data.private_tx_hash = private_tx;
    Spend {
        data,
        inputs,
        public_input_hash,
        nullifier: input.nullifier,
    }
}

#[cfg(feature = "spl-usdc-candidate")]
fn spend_wallet(
    pool: &Pool,
    owner: &Owner,
    utxo: &Utxo,
    recipient: &Pubkey,
    mint: Option<Pubkey>,
    serialized: &[u8],
) -> Spend {
    let zero = [0u8; 32];
    let input = input_witness(pool, owner, utxo);
    let change_pk = [0u8; 32];
    let mut witness = vec![spr_test_utils::transact::dummy_transfer_output(&[1u8; 31], pool.tree_id).unwrap().0,
        spr_test_utils::transact::dummy_transfer_output(&[2u8; 31], pool.tree_id).unwrap().0];
    let hashes = derive_test_transfer_output_blindings(&input.nullifier, &mut witness).unwrap();
    let mut outputs = Outputs { witness, hashes, change_pk };
    let amount = utxo.amount;
    let (leg, binding) = match mint {
        Some(mint) => (
            InterfaceTransfer::SplWithdrawal {
                amount,
                spl_interface_bump: pda::spl_interface_bump(mint.as_array()),
            },
            spl_leg(&mint, recipient),
        ),
        None => (
            InterfaceTransfer::SolWithdrawal { amount },
            sol_leg(recipient),
        ),
    };
    assert_eq!(serialized[0], 16);
    let data = TransactIxData::deserialize(&serialized[1..]).expect("wallet transact");
    assert_eq!(data.expiry_unix_ts, NOW);
    assert_eq!(data.outputs.len(), outputs.hashes.len());
    for (output, expected) in data.outputs.iter().zip(&outputs.hashes) {
        assert_eq!(&output.utxo_hash, expected, "wallet and circuit output differ");
    }
    assert_eq!(data.interface_transfers, vec![leg]);
    let tag_hashes = output_owner_pk_hashes(&data.outputs).expect("output owner pk hashes");
    set_output_owner_tags(
        &mut outputs.witness,
        &tag_hashes,
        &[outputs.change_pk, zero],
    );
    let external = external_data_hash(&data, &[binding]).expect("external data");
    let blinding = test_private_tx_blinding(&input.nullifier).expect("private tx blinding");
    let private_tx = PrivateTxHash::new(&[input.utxo_hash], &[zero, zero], &blinding)
        .hash()
        .expect("private tx hash");
    let mut signers = vec![owner.pk_hash];
    // PublicInputs hashes the supplied vector verbatim; the proof circuit and pool
    // both right-pad it to the shape's fixed width.
    signers.resize(
        spr_interface::shape::Shape::new(1, outputs.hashes.len()).signer_width(),
        zero,
    );
    let flags = transact_input_flags(std::slice::from_ref(&input.witness));
    let withdrawn = i64::try_from(amount).expect("amount");
    let public_amount = public_sol_field(Some(-withdrawn));
    let (assets, amounts) = match mint {
        Some(mint) => spl_public_slots(public_amount, mint.as_array()).expect("SPL asset slot"),
        None => sol_public_slots(public_amount),
    };
    let public_input_hash = PublicInputs {
        nullifiers: &[input.nullifier],
        output_hashes: &outputs.hashes,
        tree_slots: &input.slots,
        output_tree_id: pool.tree_id,
        private_tx: &private_tx,
        external_data_hash: &external,
        public_transfers: &PublicTransfers { assets, amounts },
        ring_program_id: &zero,
        input_flags: &flags,
        signer_pk_hashes: &signers,
        output_owner_pk_hashes: Some(&tag_hashes),
        cached_inputs: empty_cached_input_fields(1).expect("cache selection"),
    }
    .hash()
    .expect("public input hash");
    let inputs = build_transfer_prover_inputs(TransferProverInputsArgs {
        inputs: vec![input.witness],
        outputs: outputs.witness,
        tree_slots: input.slots,
        output_tree_id: pool.tree_id,
        blinding_seed: TEST_BLINDING_SEED,
        external_data_hash: external,
        private_tx_hash: private_tx,
        public_slot_assets: assets,
        public_slot_amounts: amounts,
        signer_pk_hashes: signers.to_vec(),
        public_input_hash,
    });
    assert_eq!(data.private_tx_hash, private_tx, "wallet and circuit private commitment differ");
    Spend {
        data,
        inputs,
        public_input_hash,
        nullifier: input.nullifier,
    }
}

/// A new proof of the statement of `spend`. The prover randomizes each proof.
fn prove(spend: &Spend) -> TransactProof {
    prove_and_verify_transfer(&spend.inputs, spend.public_input_hash, "replay")
        .expect("prove: is a prover running at ZOLANA_PROVER_URL?")
}

/// The rig of the approvals tests over the LiteSVM of the pool, with the approvals program in it.
fn rig_over(pool: Pool, group: Keypair) -> Rig {
    let SprProgramTest { svm, payer, .. } = pool.rpc;
    let mut rig = Rig {
        svm,
        payer,
        group,
        authority: Keypair::new(),
        rent_recipient: Pubkey::new_unique(),
        pool: POOL_ID,
        deploy: DEVNET,
    };
    let elf = devnet_elf();
    rig.svm
        .add_program_from_file(PROGRAM_ID, elf)
        .expect("load the program");
    rig.set_time(NOW);
    rig
}

/// The accounts of `execute` over the real tree and the nullifier PDA of the input.
fn pool_metas(rig: &Rig, body: &Body, spend: &Spend, tree: &Pubkey) -> Vec<AccountMeta> {
    let mut metas = rig.metas(body, &spend.data);
    metas[OUTPUT_TREE_AT].pubkey = *tree;
    metas[INPUT_TREE_AT].pubkey = *tree;
    metas[NULLIFIER_AT].pubkey = pda::nullifier_pda(tree, &spend.nullifier).0;
    metas
}

/// The approval right before `execute`.
fn execute(rig: &mut Rig, body: &Body, metas: &[AccountMeta], data: &TransactIxData) -> TxResult {
    let approval = approval_ix(&rig.group, &body.digest());
    rig.send(
        &[approval, execute_ix(metas.to_vec(), &serialize(data))],
        &[],
    )
}

#[test]
fn the_pool_refuses_a_replay_of_an_approved_payment() {
    // Without it the client uses 127.0.0.1:3001, which can be the prover of another checkout.
    std::env::var("ZOLANA_PROVER_URL").expect("set ZOLANA_PROVER_URL (see build.sh proofs)");
    let group = Keypair::new();
    let owner = Owner::new(owner_address(&group.pubkey()));
    let mut pool = open_pool();
    let utxo = shield(&mut pool, &owner);
    let tree = pool.tree;
    assert_ne!(pool.rpc.payer.pubkey(), owner.address, "fee payer is separate from the owner signer");
    let mut spend = spend(&pool, &owner, &utxo);
    let first_proof = prove(&spend);
    spend.data.proof = first_proof;
    let mut rig = rig_over(pool, group);
    let body = rig.body(&spend.data);
    let metas = pool_metas(&rig, &body, &spend, &tree);
    let nullifier_pda = metas[NULLIFIER_AT].pubkey;

    rig.create(&body).expect("create");
    execute(&mut rig, &body, &metas, &spend.data).expect("the first execute lands");
    assert!(!rig.exists(&body.proposal()), "execute closes the proposal");
    assert_eq!(
        rig.lamports(&recipient(0)),
        AMOUNT,
        "the payee gets the amount"
    );
    let queued = rig
        .svm
        .get_account(&nullifier_pda)
        .expect("the nullifier PDA exists");
    assert_eq!(
        (queued.owner, queued.data.len()),
        (POOL_ID, NULLIFIER_PDA_SIZE)
    );
    let (tree_after, payee_after) = (rig.svm.get_account(&tree), rig.lamports(&recipient(0)));

    rig.create(&body).expect("the same body is created again");
    assert!(rig.exists(&body.proposal()), "the proposal is back");
    spend.data.proof = prove(&spend);
    assert_ne!(
        spend.data.proof, first_proof,
        "the second proof is a new proof"
    );
    let replay = execute(&mut rig, &body, &metas, &spend.data);
    assert_eq!(
        refused_with(replay),
        ShieldedPoolError::NullifierAlreadyQueued as u32
    );
    assert_eq!(
        rig.svm.get_account(&tree),
        tree_after,
        "the tree is unchanged"
    );
    assert_eq!(
        rig.svm.get_account(&nullifier_pda),
        Some(queued),
        "so is the nullifier PDA"
    );
    assert_eq!(
        rig.lamports(&recipient(0)),
        payee_after,
        "the payee gets nothing more"
    );
    assert!(
        rig.exists(&body.proposal()),
        "the refused execute leaves the proposal"
    );
}

/// A funded token account and proof run entirely inside LiteSVM. The real pool
/// executes the transfer, then refuses the same shielded input once consumed.
#[cfg(feature = "spl-usdc-candidate")]
#[test]
fn the_real_pool_credits_exact_usdc_from_an_approved_shielded_note() {
    let prover = std::env::var("ZOLANA_PROVER_URL").expect("set a loopback proof server URL");
    assert!(prover
        .strip_prefix("http://127.0.0.1:")
        .and_then(|port| port.trim_end_matches('/').parse::<u16>().ok())
        .is_some_and(|port| port != 0));
    const USDC: Pubkey = Pubkey::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    const USDC_AMOUNT: u64 = 5_250_000;
    let group = Keypair::new();
    let owner = Owner::new(owner_address(&group.pubkey()));
    let mut pool = open_pool();
    let payer = pool.rpc.payer.insecure_clone();
    let template = pool.rpc.create_mint().expect("initialize a local SPL mint");
    let mut fixture_mint = pool.rpc.svm.get_account(&template).expect("mint state");
    // LiteSVM can provision the Devnet mint address locally without any Devnet key.
    fixture_mint.data[44] = 6;
    pool.rpc
        .svm
        .set_account(USDC, fixture_mint)
        .expect("local USDC mint");
    pool.rpc
        .ensure_asset_counter(&pool.authority)
        .expect("asset counter");
    let (_, vault) = pool
        .rpc
        .create_spl_interface(&pool.authority, &USDC)
        .expect("USDC vault");
    let source = pool
        .rpc
        .create_token_account(&USDC, &payer.pubkey())
        .expect("source token account");
    pool.rpc
        .mint_to(&USDC, &source, USDC_AMOUNT)
        .expect("fund local deposit");
    let shield = SprProgramTest::spl_shield_data(USDC_AMOUNT, owner.field, &USDC, &source);
    let deposit = pool
        .rpc
        .deposit(&pool.tree, &payer, &shield)
        .expect("shield USDC");
    let utxo = pool
        .rpc
        .indexed_deposit_utxo(&deposit, owner.key)
        .expect("index shielded USDC");
    assert_eq!(pool.rpc.token_balance(&vault), Some(USDC_AMOUNT));

    let recipient_owner = Keypair::new().pubkey();
    let recipient = pda::associated_token_address(&recipient_owner, &USDC);
    let create_recipient = Instruction::new_with_bytes(
        pda::associated_token_program_id(),
        &[1],
        vec![
            AccountMeta::new(payer.pubkey(), true),
            AccountMeta::new(recipient, false),
            AccountMeta::new_readonly(recipient_owner, false),
            AccountMeta::new_readonly(USDC, false),
            AccountMeta::new_readonly(SYSTEM_ID, false),
            AccountMeta::new_readonly(pda::spl_token_program_id(), false),
        ],
    );
    pool.rpc
        .create_and_send_default_payer_transaction(&[create_recipient], &[])
        .expect("create recipient ATA");
    let tree = pool.tree;
    let mut spend = spend_to(&pool, &owner, &utxo, &recipient, Some(USDC));
    spend.data.proof = prove(&spend);
    let mut rig = rig_over(pool, group);
    let mut body = rig.body_with(commitment(&serialize(&spend.data), &[(USDC, recipient)]));
    body.expiry = spend.data.expiry_unix_ts;
    let mut metas = execute_metas(&payer.pubkey(), &body, (1, 1), &[]);
    metas[OUTPUT_TREE_AT].pubkey = tree;
    metas[INPUT_TREE_AT].pubkey = tree;
    metas[NULLIFIER_AT].pubkey = pda::nullifier_pda(&tree, &spend.nullifier).0;
    metas.extend([
        AccountMeta::new_readonly(pda::shielded_pool_cpi_authority(), false),
        AccountMeta::new_readonly(USDC, false),
        AccountMeta::new(vault, false),
        AccountMeta::new(recipient, false),
        AccountMeta::new_readonly(pda::spl_token_program_id(), false),
    ]);
    let token_balance = |rig: &Rig, account: &Pubkey| {
        let account = rig.svm.get_account(account).expect("token state");
        u64::from_le_bytes(account.data[64..72].try_into().expect("token amount"))
    };
    let approve = approval_ix(&rig.group, &body.digest());
    let mut execute = execute_ix(metas, &serialize(&spend.data));
    execute.data[0] = 4;

    rig.create(&body).expect("create USDC proposal");
    // A changed amount must fail before reaching the protected vault, even with an approved body.
    let mut wrong = spend.data.clone();
    let bump = pda::spl_interface_bump(USDC.as_array());
    wrong.interface_transfers = vec![InterfaceTransfer::SplWithdrawal {
        amount: USDC_AMOUNT + 1,
        spl_interface_bump: bump,
    }];
    let mut wrong_execute = execute_ix(execute.accounts.clone(), &serialize(&wrong));
    wrong_execute.data[0] = 4;
    assert_eq!(
        refused_with(rig.send(&[approve.clone(), wrong_execute], &[])),
        code::COMMITMENT_MISMATCH
    );

    rig.send(&[approve.clone(), execute.clone()], &[])
        .unwrap_or_else(|failure| panic!("withdraw shielded USDC: {:?}", failure.err));
    assert!(!rig.exists(&body.proposal()));
    assert_eq!(token_balance(&rig, &recipient), USDC_AMOUNT);
    assert_eq!(token_balance(&rig, &vault), 0);

    rig.create(&body).expect("recreate the same proposal");
    assert_eq!(
        refused_with(rig.send(&[approve, execute], &[])),
        ShieldedPoolError::NullifierAlreadyQueued as u32
    );
    assert_eq!(token_balance(&rig, &recipient), USDC_AMOUNT);
}


#[cfg(feature = "spl-usdc-candidate")]
#[test]
#[ignore = "requires a local threshold signer and prover"]
fn local_two_seat_signature_executes_the_real_usdc_proof() {
    let prover = std::env::var("ZOLANA_PROVER_URL").expect("set a loopback proof server URL");
    assert!(prover
        .strip_prefix("http://127.0.0.1:")
        .and_then(|port| port.trim_end_matches('/').parse::<u16>().ok())
        .is_some_and(|port| port != 0));
    const USDC: Pubkey = Pubkey::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    const USDC_AMOUNT: u64 = 5_250_000;
    let dir = std::path::PathBuf::from(
        std::env::var_os("ZIGS_USDC_REAL_HANDOFF_DIR").expect("local handoff directory"));
    let group_key: [u8; 32] = std::fs::read(dir.join("group.bin"))
        .unwrap().try_into().unwrap();
    let group_pubkey = Pubkey::new_from_array(group_key);
    let group = Keypair::new();
    let address = owner_address(&group_pubkey);
    let key = PublicKey::from_pda(&address);
    let nullifier_key = NullifierKey::from_secret([0x4d; 31]);
    let nullifier_pk = nullifier_key.pubkey().unwrap();
    let owner = Owner { address, key, field: owner_hash(&key, &nullifier_pk).unwrap(),
        pk_hash: key.owner_proof_input_hash().unwrap(), nullifier_key, nullifier_pk };
    let mut pool = open_pool();
    let payer = pool.rpc.payer.insecure_clone();
    let template = pool.rpc.create_mint().expect("initialize a local SPL mint");
    let mut fixture_mint = pool.rpc.svm.get_account(&template).expect("mint state");
    // LiteSVM can provision the Devnet mint address locally without any Devnet key.
    fixture_mint.data[44] = 6;
    pool.rpc
        .svm
        .set_account(USDC, fixture_mint)
        .expect("local USDC mint");
    pool.rpc
        .ensure_asset_counter(&pool.authority)
        .expect("asset counter");
    let (_, vault) = pool
        .rpc
        .create_spl_interface(&pool.authority, &USDC)
        .expect("USDC vault");
    let source = pool
        .rpc
        .create_token_account(&USDC, &payer.pubkey())
        .expect("source token account");
    pool.rpc
        .mint_to(&USDC, &source, USDC_AMOUNT)
        .expect("fund local deposit");
    let shield = SprProgramTest::spl_shield_data(USDC_AMOUNT, owner.field, &USDC, &source);
    let deposit = pool
        .rpc
        .deposit(&pool.tree, &payer, &shield)
        .expect("shield USDC");
    let utxo = pool
        .rpc
        .indexed_deposit_utxo(&deposit, owner.key)
        .expect("index shielded USDC");
    assert_eq!(pool.rpc.token_balance(&vault), Some(USDC_AMOUNT));

    let recipient_owner = Keypair::new().pubkey();
    let recipient = pda::associated_token_address(&recipient_owner, &USDC);
    let create_recipient = Instruction::new_with_bytes(
        pda::associated_token_program_id(),
        &[1],
        vec![
            AccountMeta::new(payer.pubkey(), true),
            AccountMeta::new(recipient, false),
            AccountMeta::new_readonly(recipient_owner, false),
            AccountMeta::new_readonly(USDC, false),
            AccountMeta::new_readonly(SYSTEM_ID, false),
            AccountMeta::new_readonly(pda::spl_token_program_id(), false),
        ],
    );
    pool.rpc
        .create_and_send_default_payer_transaction(&[create_recipient], &[])
        .expect("create recipient ATA");
    let other_owner = Keypair::new().pubkey();
    let other_recipient = pda::associated_token_address(&other_owner, &USDC);
    let create_other = Instruction::new_with_bytes(
        pda::associated_token_program_id(), &[1], vec![
            AccountMeta::new(payer.pubkey(), true),
            AccountMeta::new(other_recipient, false),
            AccountMeta::new_readonly(other_owner, false),
            AccountMeta::new_readonly(USDC, false),
            AccountMeta::new_readonly(SYSTEM_ID, false),
            AccountMeta::new_readonly(pda::spl_token_program_id(), false),
        ],
    );
    pool.rpc.create_and_send_default_payer_transaction(&[create_other], &[])
        .expect("create alternate recipient ATA");
    let tree = pool.tree;
    assert_eq!(pool.tree_id, 0);
    let (root_index, _, _) = current_tree_roots(&pool);
    let mut note = Vec::new();
    note.extend_from_slice(&utxo.blinding);
    note.extend_from_slice(recipient_owner.as_ref());
    note.extend_from_slice(&TEST_BLINDING_SEED);
    note.extend_from_slice(&root_index.to_le_bytes());
    use std::io::Write;
    let note_part = dir.join("note.bin.part");
    std::fs::OpenOptions::new().write(true).create_new(true).open(&note_part).unwrap().write_all(&note).unwrap();
    std::fs::rename(note_part, dir.join("note.bin")).unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
    let wallet_tx = loop {
        if let Ok(bytes) = std::fs::read(dir.join("tx.bin")) { if bytes.len() > 400 { break bytes; } }
        assert!(std::time::Instant::now() < deadline, "wallet did not create transaction");
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    let mut spend = spend_wallet(&pool, &owner, &utxo, &recipient, Some(USDC), &wallet_tx);
    spend.data.proof = prove(&spend);
    let mut proof_tx = vec![16];
    proof_tx.extend_from_slice(&serialize(&spend.data));
    let proof_part = dir.join("proof-tx.bin.part");
    std::fs::OpenOptions::new().write(true).create_new(true).open(&proof_part).unwrap().write_all(&proof_tx).unwrap();
    std::fs::rename(proof_part, dir.join("proof-tx.bin")).unwrap();
    let mut rig = rig_over(pool, group);
    let mut body = rig.body_with(commitment(&serialize(&spend.data), &[(USDC, recipient)]));
    body.group = group_pubkey;
    body.expiry = spend.data.expiry_unix_ts;
    body.rent_recipient = Pubkey::new_from_array([0x42; 32]);
    body.authorities = vec![body.rent_recipient];
    rig.set_time(NOW - 3600);
    let mut metas = execute_metas(&payer.pubkey(), &body, (1, 1), &[]);
    metas[OUTPUT_TREE_AT].pubkey = tree;
    metas[INPUT_TREE_AT].pubkey = tree;
    metas[NULLIFIER_AT].pubkey = pda::nullifier_pda(&tree, &spend.nullifier).0;
    metas.extend([
        AccountMeta::new_readonly(pda::shielded_pool_cpi_authority(), false),
        AccountMeta::new_readonly(USDC, false),
        AccountMeta::new(vault, false),
        AccountMeta::new(recipient, false),
        AccountMeta::new_readonly(pda::spl_token_program_id(), false),
    ]);
    let token_balance = |rig: &Rig, account: &Pubkey| {
        let account = rig.svm.get_account(account).expect("token state");
        u64::from_le_bytes(account.data[64..72].try_into().expect("token amount"))
    };
    let digest = body.digest();

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
    let signature = loop {
        if let Ok(bytes) = std::fs::read(dir.join("signature.bin")) {
            if bytes.len() == 64 { break <[u8; 64]>::try_from(bytes).unwrap(); }
        }
        assert!(std::time::Instant::now() < deadline, "local signer did not answer");
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    assert_eq!(std::fs::read(dir.join("digest.bin")).unwrap(), digest);
    let approve = solana_ed25519_program::new_ed25519_instruction_with_signature(
        &digest, &signature, &group_key);
    let mut execute = execute_ix(metas, &serialize(&spend.data));
    execute.data[0] = 4;

    rig.create(&body).expect("create USDC proposal");
    let mut bad_signature = signature;
    bad_signature[0] ^= 1;
    let bad_approval = solana_ed25519_program::new_ed25519_instruction_with_signature(
        &digest, &bad_signature, &group_key);
    assert!(rig.send(&[bad_approval, execute.clone()], &[]).is_err());
    assert_eq!(token_balance(&rig, &recipient), 0);
    assert_eq!(token_balance(&rig, &vault), USDC_AMOUNT);
    let mut wrong_recipient = execute.clone();
    let recipient_index = wrong_recipient.accounts.len() - 2;
    assert_eq!(wrong_recipient.accounts[recipient_index].pubkey, recipient);
    wrong_recipient.accounts[recipient_index] = AccountMeta::new(other_recipient, false);
    assert_eq!(refused_with(rig.send(&[approve.clone(), wrong_recipient], &[])),
        code::COMMITMENT_MISMATCH);
    assert_eq!(token_balance(&rig, &other_recipient), 0);
    assert_eq!(token_balance(&rig, &vault), USDC_AMOUNT);
    // A changed amount must fail before reaching the protected vault, even with an approved body.
    let mut wrong = spend.data.clone();
    let bump = pda::spl_interface_bump(USDC.as_array());
    wrong.interface_transfers = vec![InterfaceTransfer::SplWithdrawal {
        amount: USDC_AMOUNT + 1,
        spl_interface_bump: bump,
    }];
    let mut wrong_execute = execute_ix(execute.accounts.clone(), &serialize(&wrong));
    wrong_execute.data[0] = 4;
    assert_eq!(
        refused_with(rig.send(&[approve.clone(), wrong_execute], &[])),
        code::COMMITMENT_MISMATCH
    );

    rig.send(&[approve.clone(), execute.clone()], &[])
        .unwrap_or_else(|failure| panic!("withdraw shielded USDC: {:?}", failure.err));
    assert!(!rig.exists(&body.proposal()));
    assert_eq!(token_balance(&rig, &recipient), USDC_AMOUNT);
    assert_eq!(token_balance(&rig, &vault), 0);

    rig.create(&body).expect("recreate the same proposal");
    assert_eq!(
        refused_with(rig.send(&[approve, execute], &[])),
        ShieldedPoolError::NullifierAlreadyQueued as u32
    );
    assert_eq!(token_balance(&rig, &recipient), USDC_AMOUNT);
}
