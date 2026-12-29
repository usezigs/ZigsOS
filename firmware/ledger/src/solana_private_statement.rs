//! Recompute the full private SOL proof statement and ciphertexts before approval binding.

extern crate alloc;

pub use crate::address::Address as ShieldedRecipient;
use crate::{
    consts::{
        is_supported_shape, Key, EXPIRY_SKEW_SECS, EXPIRY_WINDOW_SECS, MULTISIG_DEVNET, SEED_OWNER,
    },
    hashes::{
        dummy_hash, input_nullifier, nullifier_pk, output_blinding, output_seed, owner_hash,
        private_tx_hash, Utxo, TREE_ID,
    },
    solana_private::{
        bind_private_approval, external_hash, private_transact, BoundApproval, CheckedPayment,
        ProposalAccount, PublicCrypto,
    },
    transact::{Output, OwnerTag, Transact},
    viewing::{plaintext, ViewingKey, BLOB_LEN},
};

const SOL_MINT: Key = [0; 32];
const SOL_ASSET_ID: u64 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    Wallet,
    Inputs,
    Amount,
    Output,
    Ciphertext,
    Statement,
    Proposal,
    Expiry,
}

pub struct OwnedNote {
    pub amount: u64,
    pub blinding: Key,
}

/// Facts from the local wallet and its verified notes.
pub struct Wallet<'a> {
    pub owner: &'a Key,
    pub nullifier_secret: &'a [u8; 31],
    pub viewing_key: &'a Key,
    pub notes: &'a [OwnedNote],
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Payee,
    Change,
    Dummy,
}

/// Fields read from the authenticated payment plan.
pub struct Plan<'a> {
    pub payee: &'a ShieldedRecipient,
    pub amount: u64,
    pub expiry: u64,
    pub blinding_seed: &'a Key,
    pub outputs: [Role; 2],
}

#[derive(Debug, PartialEq, Eq)]
pub struct Statement {
    pub recipient: ShieldedRecipient,
    pub amount: u64,
    pub change: u64,
    pub expiry: u64,
    pub private_hash: Key,
    pub external_hash: Key,
}

impl Statement {
    pub fn recipient_hex(&self) -> alloc::string::String {
        let mut bytes = alloc::vec::Vec::with_capacity(crate::address::ADDRESS_LEN);
        self.recipient.write(&mut bytes);
        crate::bytes::hex(&bytes)
    }
}

pub fn inspect(
    crypto: &impl PublicCrypto,
    wallet: &Wallet<'_>,
    plan: &Plan<'_>,
    data: &[u8],
) -> Result<Statement, Refusal> {
    let tx = private_transact(data).map_err(|_| Refusal::Encoding)?;
    if tx.data_hash.is_some()
        || tx.ring_data_hash.is_some()
        || tx.tree_contexts.len() != 1
        || !is_supported_shape(tx.inputs.len(), tx.outputs.len())
        || tx.expiry != plan.expiry
        || tx.expiry == 0
        || tx.expiry == u64::MAX
    {
        return Err(Refusal::Statement);
    }
    let payee = plan
        .payee
        .tag()
        .filter(|tag| *tag != [0; 32] && tag != wallet.owner)
        .ok_or(Refusal::Wallet)?;
    let own_nullifier_pk = nullifier_pk(wallet.nullifier_secret).map_err(|_| Refusal::Wallet)?;
    let own = owner_hash(wallet.owner, &own_nullifier_pk).map_err(|_| Refusal::Wallet)?;
    let other = owner_hash(&payee, &plan.payee.nullifier_pk).map_err(|_| Refusal::Wallet)?;
    let inputs = review_inputs(wallet, own, &tx)?;
    let change = inputs
        .amount
        .checked_sub(plan.amount)
        .ok_or(Refusal::Amount)?;
    let change_role = if change == 0 {
        Role::Dummy
    } else {
        Role::Change
    };
    if plan.amount == 0
        || !matches!(plan.outputs, [Role::Payee, _] | [_, Role::Payee])
        || !plan.outputs.contains(&change_role)
    {
        return Err(Refusal::Amount);
    }
    let key = ViewingKey::from_bytes(wallet.viewing_key);
    let tx_key = key.tx_key(&inputs.first).map_err(|_| Refusal::Ciphertext)?;
    if tx_key.public() != tx.tx_viewing_pk || tx.salt == [0; 16] {
        return Err(Refusal::Ciphertext);
    }
    let seed = output_seed(&inputs.first, plan.blinding_seed).map_err(|_| Refusal::Output)?;
    let mut hashes = [[0; 32]; 2];
    let payer = Party {
        tag: *wallet.owner,
        hash: own,
        viewing: key.public(),
    };
    let recipient = Party {
        tag: payee,
        hash: other,
        viewing: plan.payee.viewing_pk,
    };
    let parties = [payer, recipient];
    for (index, (role, output)) in plan.outputs.into_iter().zip(&tx.outputs).enumerate() {
        let blinding =
            output_blinding(&inputs.first, &seed, index as u32).map_err(|_| Refusal::Output)?;
        let slot = Slot {
            index: index as u32,
            blinding,
            output,
        };
        let expected = match role {
            Role::Payee => check_real(&tx_key, &tx.salt, plan.amount, &parties[1], &slot),
            Role::Change => check_real(&tx_key, &tx.salt, change, &parties[0], &slot),
            Role::Dummy => check_dummy(&parties, &slot),
        };
        hashes[index] = expected?;
    }
    let private_hash = private_tx_hash(
        &inputs.hashes[..wallet.notes.len()],
        &hashes,
        &inputs.first,
        plan.blinding_seed,
    )
    .map_err(|_| Refusal::Statement)?;
    if private_hash != tx.private_tx_hash {
        return Err(Refusal::Statement);
    }
    let external_hash = external_hash(crypto, &tx, data).map_err(|_| Refusal::Statement)?;
    Ok(Statement {
        recipient: plan.payee.clone(),
        amount: plan.amount,
        change,
        expiry: tx.expiry,
        private_hash,
        external_hash,
    })
}

/// Context authenticated to the device's network and enrolled Solana wallet.
pub struct ApprovalState<'a> {
    pub genesis: &'a Key,
    pub group: &'a Key,
    pub payer: &'a Key,
    pub now: u64,
    pub account: ProposalAccount<'a>,
}

pub struct ApprovedStatement {
    pub statement: Statement,
    pub approval: BoundApproval,
}

pub fn inspect_and_bind(
    crypto: &impl PublicCrypto,
    wallet: &Wallet<'_>,
    plan: &Plan<'_>,
    state: &ApprovalState<'_>,
    data: &[u8],
) -> Result<ApprovedStatement, Refusal> {
    let (owner, _) = crypto
        .program_address(&MULTISIG_DEVNET, &[SEED_OWNER, state.group])
        .map_err(|_| Refusal::Wallet)?;
    if &owner != wallet.owner {
        return Err(Refusal::Wallet);
    }
    let latest = state
        .now
        .saturating_add(EXPIRY_WINDOW_SECS + EXPIRY_SKEW_SECS);
    if plan.expiry <= state.now || plan.expiry > latest {
        return Err(Refusal::Expiry);
    }
    let statement = inspect(crypto, wallet, plan, data)?;
    let checked = CheckedPayment {
        genesis: state.genesis,
        group: state.group,
        payer: state.payer,
        private_hash: &statement.private_hash,
        external_hash: statement.external_hash,
        proposal_expiry: statement.expiry,
        transact_expiry: statement.expiry,
    };
    let approval = bind_private_approval(crypto, &checked, &state.account, data)
        .map_err(|_| Refusal::Proposal)?;
    Ok(ApprovedStatement {
        statement,
        approval,
    })
}

struct Inputs {
    amount: u64,
    hashes: [Key; 4],
    first: Key,
}

fn review_inputs(wallet: &Wallet<'_>, owner: Key, tx: &Transact) -> Result<Inputs, Refusal> {
    if wallet.notes.len() != tx.inputs.len() {
        return Err(Refusal::Inputs);
    }
    let mut amount = 0u64;
    let mut hashes = [[0; 32]; 4];
    let mut nullifiers = [[0; 32]; 4];
    for (index, (note, claimed)) in wallet.notes.iter().zip(&tx.inputs).enumerate() {
        if note.amount == 0 || claimed.tree_index != 0 {
            return Err(Refusal::Inputs);
        }
        let utxo = Utxo {
            owner_hash: owner,
            mint: SOL_MINT,
            amount: note.amount,
            blinding: note.blinding,
        };
        let hash = utxo.hash(TREE_ID).map_err(|_| Refusal::Inputs)?;
        let nullifier = input_nullifier(&hash, &note.blinding, wallet.nullifier_secret)
            .map_err(|_| Refusal::Inputs)?;
        if nullifier != claimed.nullifier || nullifiers.contains(&nullifier) {
            return Err(Refusal::Inputs);
        }
        amount = amount.checked_add(note.amount).ok_or(Refusal::Amount)?;
        hashes[index] = hash;
        nullifiers[index] = nullifier;
    }
    Ok(Inputs {
        amount,
        hashes,
        first: nullifiers[0],
    })
}

struct Party {
    tag: Key,
    hash: Key,
    viewing: [u8; 33],
}

struct Slot<'a> {
    index: u32,
    blinding: Key,
    output: &'a Output,
}

fn check_real(
    tx_key: &ViewingKey,
    salt: &[u8; 16],
    amount: u64,
    owner: &Party,
    slot: &Slot<'_>,
) -> Result<Key, Refusal> {
    let hash = Utxo {
        owner_hash: owner.hash,
        mint: SOL_MINT,
        amount,
        blinding: slot.blinding,
    }
    .hash(TREE_ID)
    .map_err(|_| Refusal::Output)?;
    if slot.output.owner_tag != OwnerTag::Inline(owner.tag) || hash != slot.output.utxo_hash {
        return Err(Refusal::Output);
    }
    let data = tx_key
        .slot_data(
            &owner.viewing,
            &plaintext(SOL_ASSET_ID, amount, &slot.blinding),
            salt,
            slot.index,
        )
        .map_err(|_| Refusal::Ciphertext)?;
    if slot.output.data.as_deref() != Some(data.as_slice()) {
        return Err(Refusal::Ciphertext);
    }
    Ok(hash)
}

fn check_dummy(owners: &[Party; 2], slot: &Slot<'_>) -> Result<Key, Refusal> {
    let hash = dummy_hash(&slot.blinding, TREE_ID).map_err(|_| Refusal::Output)?;
    if hash != slot.output.utxo_hash
        || !owners
            .iter()
            .any(|owner| slot.output.owner_tag == OwnerTag::Inline(owner.tag))
    {
        return Err(Refusal::Output);
    }
    // The pinned program commits to dummy ciphertext bytes, and the slot holds no asset.
    if !slot
        .output
        .data
        .as_ref()
        .is_some_and(|data| data.len() == BLOB_LEN)
    {
        return Err(Refusal::Ciphertext);
    }
    Ok([0; 32])
}

#[cfg(all(not(target_arch = "arm"), feature = "payment-signing"))]
pub struct HostFixture {
    pub payer: Key,
    pub proposal_expiry: u64,
    pub transact_expiry: u64,
    pub blinding_seed: Key,
    pub payee: [u8; 99],
    pub amount: u64,
    pub change: u64,
    pub note_amount: u64,
    pub note_blinding: Key,
    pub proposal_address: Key,
    pub proposal_data: alloc::vec::Vec<u8>,
    pub transact_bytes: alloc::vec::Vec<u8>,
    pub approval_digest: Key,
    pub recipient_hex: alloc::string::String,
}

#[cfg(all(not(target_arch = "arm"), feature = "payment-signing"))]
pub fn build_host_fixture(
    crypto: &(impl PublicCrypto + crate::solana_receiving::ReceiveCrypto),
    group: &Key,
    viewing_seed: &Key,
) -> Result<HostFixture, Refusal> {
    use crate::consts::{DEVNET_GENESIS, SEED_PROPOSAL};
    use crate::solana_receiving::private_keys;
    use crate::transact::{Circuit, Input, TreeContext};

    let keys = private_keys(crypto, group, viewing_seed).map_err(|_| Refusal::Wallet)?;
    let payee_vk = ViewingKey::from_bytes(&[0x5au8; 32]).public();
    let payee_npk = nullifier_pk(&[0x66; 31]).map_err(|_| Refusal::Wallet)?;
    let mut raw = [0u8; 99];
    raw[0] = 2;
    raw[1..33].copy_from_slice(&[0x44; 32]);
    raw[33] = 0;
    raw[34..66].copy_from_slice(&payee_npk);
    raw[66..99].copy_from_slice(&payee_vk);
    let payee = ShieldedRecipient::read(&mut crate::bytes::Reader::new(&raw))
        .map_err(|_| Refusal::Wallet)?;
    let note_amount = 5_000_000u64;
    let amount = 2_000_000u64;
    let change = note_amount - amount;
    let note_blinding = [0x21u8; 32];
    let blinding_seed = [0x13u8; 32];
    let salt = [0x77u8; 16];
    let expiry = 1_900_000_000u64;
    let payer = [0x88u8; 32];

    let own_npk = nullifier_pk(&keys.nullifier_secret).map_err(|_| Refusal::Wallet)?;
    let own_hash = owner_hash(&keys.owner, &own_npk).map_err(|_| Refusal::Wallet)?;
    let payee_tag = payee.tag().ok_or(Refusal::Wallet)?;
    let payee_hash = owner_hash(&payee_tag, &payee.nullifier_pk).map_err(|_| Refusal::Wallet)?;

    let in_hash = Utxo {
        owner_hash: own_hash,
        mint: SOL_MINT,
        amount: note_amount,
        blinding: note_blinding,
    }
    .hash(TREE_ID)
    .map_err(|_| Refusal::Inputs)?;
    let first_nullifier = input_nullifier(&in_hash, &note_blinding, &keys.nullifier_secret)
        .map_err(|_| Refusal::Inputs)?;

    let vk = ViewingKey::from_bytes(&keys.viewing_key);
    let tx_key = vk.tx_key(&first_nullifier).map_err(|_| Refusal::Ciphertext)?;
    let seed = output_seed(&first_nullifier, &blinding_seed).map_err(|_| Refusal::Output)?;
    let make_out = |slot: u32, amt: u64, tag: Key, hash: Key, view: [u8; 33]| -> Result<(Key, Output), Refusal> {
        let blinding = output_blinding(&first_nullifier, &seed, slot).map_err(|_| Refusal::Output)?;
        let utxo_hash = Utxo { owner_hash: hash, mint: SOL_MINT, amount: amt, blinding }
            .hash(TREE_ID)
            .map_err(|_| Refusal::Output)?;
        let data = tx_key
            .slot_data(&view, &plaintext(SOL_ASSET_ID, amt, &blinding), &salt, slot)
            .map_err(|_| Refusal::Ciphertext)?;
        Ok((utxo_hash, Output { utxo_hash, owner_tag: OwnerTag::Inline(tag), data: Some(data) }))
    };
    let (h0, o0) = make_out(0, change, keys.owner, own_hash, vk.public())?;
    let (h1, o1) = make_out(1, amount, payee_tag, payee_hash, payee.viewing_pk)?;
    let private_hash = private_tx_hash(&[in_hash], &[h0, h1], &first_nullifier, &blinding_seed)
        .map_err(|_| Refusal::Statement)?;

    let tx = Transact {
        expiry,
        tx_viewing_pk: tx_key.public(),
        salt,
        legs: alloc::vec::Vec::new(),
        data_hash: None,
        ring_data_hash: None,
        outputs: alloc::vec![o0, o1],
        messages: alloc::vec::Vec::new(),
        private_tx_hash: private_hash,
        circuit: Circuit { slots: 3, inputs: 1, outputs: 2 },
        proof: [0x11; 192],
        inputs: alloc::vec![Input { nullifier: first_nullifier, tree_index: 0 }],
        tree_contexts: alloc::vec![TreeContext { utxo_root_index: 7, nullifier_root_index: 8 }],
    };
    let transact_bytes = tx.write().map_err(|_| Refusal::Encoding)?;
    let ext_hash = external_hash(crypto, &tx, &transact_bytes).map_err(|_| Refusal::Statement)?;
    let commitment = crypto
        .sha256(&[&private_hash, &ext_hash])
        .map_err(|_| Refusal::Proposal)?;
    let mut body = alloc::vec::Vec::with_capacity(32 + 32 + 8 + 32 + 1 + 32);
    body.extend_from_slice(&commitment);
    body.extend_from_slice(group);
    body.extend_from_slice(&expiry.to_le_bytes());
    body.extend_from_slice(&payer);
    body.push(1);
    body.extend_from_slice(&payer);
    let body_hash = crypto.sha256(&[&body]).map_err(|_| Refusal::Proposal)?;
    let (proposal_address, bump) = crypto
        .program_address(
            &MULTISIG_DEVNET,
            &[SEED_PROPOSAL, group, &commitment, &body_hash],
        )
        .map_err(|_| Refusal::Proposal)?;
    let mut proposal_data = alloc::vec::Vec::with_capacity(2 + body.len());
    proposal_data.extend_from_slice(&[1, bump]);
    proposal_data.extend_from_slice(&body);

    let notes = [OwnedNote { amount: note_amount, blinding: note_blinding }];
    let wallet = Wallet {
        owner: &keys.owner,
        nullifier_secret: &keys.nullifier_secret,
        viewing_key: &keys.viewing_key,
        notes: &notes,
    };
    let plan = Plan {
        payee: &payee,
        amount,
        expiry,
        blinding_seed: &blinding_seed,
        outputs: [Role::Change, Role::Payee],
    };
    let statement = inspect(crypto, &wallet, &plan, &transact_bytes)?;
    let checked = CheckedPayment {
        genesis: &DEVNET_GENESIS,
        group,
        payer: &payer,
        private_hash: &statement.private_hash,
        external_hash: statement.external_hash,
        proposal_expiry: expiry,
        transact_expiry: expiry,
    };
    let account = ProposalAccount {
        address: &proposal_address,
        owner: &MULTISIG_DEVNET,
        data: &proposal_data,
    };
    let bound = bind_private_approval(crypto, &checked, &account, &transact_bytes)
        .map_err(|_| Refusal::Proposal)?;
    let mut payee_bytes = alloc::vec::Vec::with_capacity(99);
    payee.write(&mut payee_bytes);
    Ok(HostFixture {
        payer,
        proposal_expiry: expiry,
        transact_expiry: expiry,
        blinding_seed,
        payee: payee_bytes.try_into().map_err(|_| Refusal::Encoding)?,
        amount,
        change,
        note_amount,
        note_blinding,
        proposal_address,
        proposal_data,
        transact_bytes,
        approval_digest: bound.digest,
        recipient_hex: statement.recipient_hex(),
    })
}

#[cfg(test)]
mod tests {
    extern crate alloc;

    use alloc::{vec, vec::Vec};
    use serde_json::Value;

    use super::*;
    use crate::{
        solana_private::tests::Reference,
        transact::{Circuit, Input, TreeContext},
    };

    struct Fixture {
        group: Key,
        payer: Key,
        owner: Key,
        nullifier_secret: [u8; 31],
        viewing_key: Key,
        notes: Vec<OwnedNote>,
        recipient: ShieldedRecipient,
        tx: Transact,
        seed: Key,
        roles: [Role; 2],
        amount: u64,
        external: Key,
        commitment: Key,
    }

    fn bytes<const N: usize>(value: &Value) -> [u8; N] {
        hex::decode(value.as_str().unwrap())
            .unwrap()
            .try_into()
            .unwrap()
    }

    fn amount(value: &Value) -> u64 {
        value.as_str().unwrap().parse().unwrap()
    }

    impl Fixture {
        fn from_json(json: &str) -> Self {
            let input: Value = serde_json::from_str(json).unwrap();
            let [a, b]: [&Value; 2] = input["outputs"]
                .as_array()
                .unwrap()
                .iter()
                .collect::<Vec<_>>()
                .try_into()
                .unwrap();
            let roles = [a, b].map(|output| match output["role"].as_str().unwrap() {
                "payee" => Role::Payee,
                "change" => Role::Change,
                "dummy" => Role::Dummy,
                _ => panic!("unexpected fixture role"),
            });
            let slots = [a, b].map(|output| Output {
                utxo_hash: bytes(&output["utxoHash"]),
                owner_tag: OwnerTag::Inline(bytes(&output["ownerTag"]["value"])),
                data: Some(hex::decode(output["data"].as_str().unwrap()).unwrap()),
            });
            let inputs = input["inputs"].as_array().unwrap();
            let witness = inputs
                .iter()
                .map(|note| Input {
                    nullifier: bytes(&note["nullifier"]),
                    tree_index: 0,
                })
                .collect();
            let notes = inputs
                .iter()
                .map(|note| OwnedNote {
                    amount: amount(&note["amount"]),
                    blinding: bytes(&note["blinding"]),
                })
                .collect();
            let recipient: [u8; 99] = bytes(&input["payee"]["address"]);
            let [a, b] = [a, b].map(|output| amount(&output["amount"]));
            let amount = if roles[0] == Role::Payee { a } else { b };
            let tx = Transact {
                expiry: input["expiry"].as_str().unwrap().parse().unwrap(),
                tx_viewing_pk: bytes(&input["txViewingPk"]),
                salt: bytes(&input["salt"]),
                legs: vec![],
                data_hash: None,
                ring_data_hash: None,
                outputs: slots.into(),
                messages: vec![],
                private_tx_hash: bytes(&input["privateTxHash"]),
                circuit: Circuit {
                    slots: 3,
                    inputs: inputs.len() as u8,
                    outputs: 2,
                },
                proof: [0; 192],
                inputs: witness,
                tree_contexts: vec![TreeContext {
                    utxo_root_index: 7,
                    nullifier_root_index: 8,
                }],
            };
            Self {
                group: bytes(&input["groupKey"]),
                payer: bytes(&input["group"]["payer"]),
                owner: bytes(&input["group"]["key"]),
                nullifier_secret: bytes(&input["group"]["nullifierSecret"]),
                viewing_key: bytes(&input["group"]["viewingSk"]),
                notes,
                recipient: ShieldedRecipient {
                    signing: recipient[..34].try_into().unwrap(),
                    nullifier_pk: recipient[34..66].try_into().unwrap(),
                    viewing_pk: recipient[66..].try_into().unwrap(),
                },
                tx,
                seed: bytes(&input["blindingSeed"]),
                roles,
                amount,
                external: bytes(&input["externalDataHash"]),
                commitment: bytes(&input["messageHash"]),
            }
        }

        fn wallet(&self) -> Wallet<'_> {
            Wallet {
                owner: &self.owner,
                nullifier_secret: &self.nullifier_secret,
                viewing_key: &self.viewing_key,
                notes: &self.notes,
            }
        }

        fn plan(&self) -> Plan<'_> {
            Plan {
                payee: &self.recipient,
                amount: self.amount,
                expiry: self.tx.expiry,
                blinding_seed: &self.seed,
                outputs: self.roles,
            }
        }

        fn inspect(&self, tx: &Transact) -> Result<Statement, Refusal> {
            inspect(
                &Reference,
                &self.wallet(),
                &self.plan(),
                &tx.write().unwrap(),
            )
        }
    }

    const CHANGE: &str = include_str!("../../../wasm-sol/vectors/pay/pay-change.json");

    #[test]
    fn reviews_the_sdk_payment_statement_with_exact_amount_recipient_and_change() {
        for json in [
            CHANGE,
            include_str!("../../../wasm-sol/vectors/pay/pay-all.json"),
            include_str!("../../../wasm-sol/vectors/pay/pay-two-inputs.json"),
        ] {
            let fixture = Fixture::from_json(json);
            let result = fixture.inspect(&fixture.tx).unwrap();
            assert_eq!(result.recipient, fixture.recipient);
            assert_eq!(result.amount, fixture.amount);
            assert_eq!(
                result.change,
                fixture.notes.iter().map(|note| note.amount).sum::<u64>() - fixture.amount
            );
            assert_eq!(result.private_hash, fixture.tx.private_tx_hash);
            assert_eq!(result.external_hash, fixture.external);

            let mut proof_refresh = fixture.tx.clone();
            proof_refresh.proof.fill(0x54);
            proof_refresh.tree_contexts[0].utxo_root_index += 1;
            assert_eq!(fixture.inspect(&proof_refresh).unwrap(), result);
        }
    }

    #[test]
    fn only_a_current_proposal_account_for_the_enrolled_group_can_bind() {
        use crate::consts::{APPROVAL_DOMAIN, DEVNET_GENESIS, SEED_PROPOSAL};

        let fixture = Fixture::from_json(CHANGE);
        let body = [
            fixture.commitment.as_slice(),
            &fixture.group,
            &fixture.tx.expiry.to_le_bytes(),
            &fixture.payer,
            &[1],
            &fixture.payer,
        ]
        .concat();
        let body_hash = Reference.sha256(&[&body]).unwrap();
        let (address, bump) = Reference
            .program_address(
                &MULTISIG_DEVNET,
                &[
                    SEED_PROPOSAL,
                    &fixture.group,
                    &fixture.commitment,
                    &body_hash,
                ],
            )
            .unwrap();
        let account_data = [&[1, bump], body.as_slice()].concat();
        let mut state = ApprovalState {
            genesis: &DEVNET_GENESIS,
            group: &fixture.group,
            payer: &fixture.payer,
            now: fixture.tx.expiry - 30,
            account: ProposalAccount {
                address: &address,
                owner: &MULTISIG_DEVNET,
                data: &account_data,
            },
        };
        let wallet = fixture.wallet();
        let plan = fixture.plan();
        let wire = fixture.tx.write().unwrap();
        let bound = inspect_and_bind(&Reference, &wallet, &plan, &state, &wire).unwrap();
        assert_eq!(bound.approval.commitment, fixture.commitment);
        assert_eq!(
            bound.approval.digest,
            Reference
                .sha256(&[
                    APPROVAL_DOMAIN,
                    &DEVNET_GENESIS,
                    &MULTISIG_DEVNET,
                    &address,
                    &body,
                ])
                .unwrap()
        );
        state.account.owner = &[0; 32];
        assert_eq!(
            inspect_and_bind(&Reference, &wallet, &plan, &state, &wire).err(),
            Some(Refusal::Proposal)
        );
        state.account.owner = &MULTISIG_DEVNET;
        state.now = fixture.tx.expiry;
        assert_eq!(
            inspect_and_bind(&Reference, &wallet, &plan, &state, &wire).err(),
            Some(Refusal::Expiry)
        );
    }

    #[test]
    fn refuses_substituted_ciphertexts_witness_order_or_mutated_statement() {
        let fixture = Fixture::from_json(CHANGE);
        let mut tx = fixture.tx.clone();
        tx.outputs[0].data.as_mut().unwrap()[53] ^= 1;
        assert_eq!(fixture.inspect(&tx), Err(Refusal::Ciphertext));
        tx = fixture.tx.clone();
        tx.outputs.swap(0, 1);
        assert_eq!(fixture.inspect(&tx), Err(Refusal::Output));
        tx = fixture.tx.clone();
        tx.inputs[0].nullifier[1] ^= 1;
        assert_eq!(fixture.inspect(&tx), Err(Refusal::Inputs));
        tx = fixture.tx.clone();
        tx.private_tx_hash[0] ^= 1;
        assert_eq!(fixture.inspect(&tx), Err(Refusal::Statement));
        tx = fixture.tx.clone();
        tx.expiry += 1;
        assert_eq!(fixture.inspect(&tx), Err(Refusal::Statement));
    }
}
