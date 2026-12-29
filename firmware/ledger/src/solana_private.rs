//! Binds an independently checked private SOL payment to the proposal account and proof
//! statement enforced by the pinned Devnet approval program. This module does not derive
//! the private payment from host summaries or verify a Groth16 proof in isolation.

use crate::consts::{Key, APPROVAL_DOMAIN, DEVNET_GENESIS, MULTISIG_DEVNET, SEED_PROPOSAL};
use crate::transact::{self, OwnerTag, Transact};

const MAX_TRANSACT_BYTES: usize = 2_048;
const MAX_INPUTS: usize = 4;
const MAX_OUTPUTS: usize = 2;
const CIRCUIT_ASSET_SLOTS: u8 = 3;
const PROPOSAL_KIND: u8 = 1;
const BODY_SIZE: usize = 32 + 32 + 8 + 32 + 1 + 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    UnsupportedPayment,
    Network,
    ProposalAccount,
    Statement,
    Crypto,
}

/// Implement these operations inside the device. Only fixed domain-separated operations call
/// them. The firmware does not expose a hash or address-derivation command to the host.
pub trait PublicCrypto {
    fn sha256(&self, parts: &[&[u8]]) -> Result<Key, Refusal>;
    fn program_address(&self, program: &Key, seeds: &[&[u8]]) -> Result<(Key, u8), Refusal>;
}

/// The result of the chain-specific plan verifier. It must compute the private hash from the
/// checked notes, outputs, amounts, encryption and commitment fields in the device.
pub struct CheckedPayment<'a> {
    pub genesis: &'a Key,
    pub group: &'a Key,
    pub payer: &'a Key,
    pub private_hash: &'a Key,
    pub external_hash: Key,
    pub proposal_expiry: u64,
    pub transact_expiry: u64,
}

/// The authenticated proposal account read by the signer.
pub struct ProposalAccount<'a> {
    pub address: &'a Key,
    pub owner: &'a Key,
    pub data: &'a [u8],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BoundApproval {
    pub proposal: Key,
    pub digest: Key,
    pub commitment: Key,
}

pub fn devnet_genesis() -> &'static Key {
    &DEVNET_GENESIS
}

pub fn multisig_devnet() -> &'static Key {
    &MULTISIG_DEVNET
}

pub fn bind_private_approval(
    crypto: &impl PublicCrypto,
    reviewed: &CheckedPayment<'_>,
    account: &ProposalAccount<'_>,
    transact_bytes: &[u8],
) -> Result<BoundApproval, Refusal> {
    if reviewed.genesis != &DEVNET_GENESIS || account.owner != &MULTISIG_DEVNET {
        return Err(Refusal::Network);
    }
    let tx = private_transact(transact_bytes)?;
    if &tx.private_tx_hash != reviewed.private_hash || tx.expiry != reviewed.transact_expiry {
        return Err(Refusal::Statement);
    }
    let external = external_hash(crypto, &tx, transact_bytes)?;
    if external != reviewed.external_hash {
        return Err(Refusal::Statement);
    }
    let commitment = crypto.sha256(&[reviewed.private_hash, &external])?;
    let body = body(reviewed, &commitment);
    let body_hash = crypto.sha256(&[&body])?;
    let seeds = [SEED_PROPOSAL, reviewed.group, &commitment, &body_hash];
    let (proposal, bump) = crypto.program_address(&MULTISIG_DEVNET, &seeds)?;
    let (header, bytes) = account
        .data
        .split_at_checked(2)
        .ok_or(Refusal::ProposalAccount)?;
    if *account.address != proposal || header != [PROPOSAL_KIND, bump] || bytes != body {
        return Err(Refusal::ProposalAccount);
    }
    let digest = crypto.sha256(&[
        APPROVAL_DOMAIN,
        &DEVNET_GENESIS,
        &MULTISIG_DEVNET,
        &proposal,
        &body,
    ])?;
    Ok(BoundApproval {
        proposal,
        digest,
        commitment,
    })
}

pub(crate) fn private_transact(bytes: &[u8]) -> Result<Transact, Refusal> {
    if bytes.len() > MAX_TRANSACT_BYTES {
        return Err(Refusal::Encoding);
    }
    let tx = transact::parse(bytes).map_err(|_| Refusal::Encoding)?;
    if tx.write().map_err(|_| Refusal::Encoding)? != bytes {
        return Err(Refusal::Encoding);
    }
    if !tx.legs.is_empty()
        || !tx.messages.is_empty()
        || tx.inputs.is_empty()
        || tx.inputs.len() > MAX_INPUTS
        || tx.outputs.len() != MAX_OUTPUTS
        || tx.tree_contexts.is_empty()
        || tx.tree_contexts.len() > MAX_INPUTS
        || tx
            .outputs
            .iter()
            .any(|out| !matches!(out.owner_tag, OwnerTag::Inline(_)))
    {
        return Err(Refusal::UnsupportedPayment);
    }
    if usize::from(tx.circuit.inputs) != tx.inputs.len()
        || usize::from(tx.circuit.outputs) != tx.outputs.len()
        || tx.circuit.slots != CIRCUIT_ASSET_SLOTS
    {
        return Err(Refusal::Statement);
    }
    Ok(tx)
}

pub(crate) fn external_hash(
    crypto: &impl PublicCrypto,
    tx: &Transact,
    bytes: &[u8],
) -> Result<Key, Refusal> {
    // Program commitment excludes the proof and witness-dependent roots. There are no public
    // settlement accounts in the hardware wallet's initial private SOL payment profile.
    let proof_tail = 32 + 5 + 192 + 1 + 33 * tx.inputs.len() + 1 + 4 * tx.tree_contexts.len();
    let prefix = bytes
        .get(
            ..bytes
                .len()
                .checked_sub(proof_tail)
                .ok_or(Refusal::Encoding)?,
        )
        .ok_or(Refusal::Encoding)?;
    let mut external = crypto.sha256(&[prefix])?;
    external[0] = 0;
    Ok(external)
}

fn body(reviewed: &CheckedPayment<'_>, commitment: &Key) -> [u8; BODY_SIZE] {
    let mut out = [0; BODY_SIZE];
    out[..32].copy_from_slice(commitment);
    out[32..64].copy_from_slice(reviewed.group);
    out[64..72].copy_from_slice(&reviewed.proposal_expiry.to_le_bytes());
    out[72..104].copy_from_slice(reviewed.payer);
    out[104] = 1;
    out[105..].copy_from_slice(reviewed.payer);
    out
}

/// Fixed public vector for the dedicated device feasibility image.
pub fn program_address_probe(crypto: &impl PublicCrypto) -> bool {
    const EXPECTED: Key = [
        0xc1, 0x3d, 0x34, 0x0e, 0x5c, 0x91, 0x3b, 0x4d, 0xf2, 0x61, 0x0b, 0x93, 0x7d, 0xef, 0x24,
        0x69, 0xce, 0x6b, 0xf5, 0xe3, 0x9b, 0x13, 0xaf, 0x52, 0x30, 0x8b, 0x72, 0x17, 0x4a, 0x9b,
        0xde, 0x3b,
    ];
    crypto.program_address(&MULTISIG_DEVNET, &[b"multisig", &[19; 32]]) == Ok((EXPECTED, 254))
}

#[cfg(test)]
pub(crate) mod tests {
    extern crate alloc;

    use super::*;
    use alloc::vec;
    use curve25519_dalek::edwards::CompressedEdwardsY;
    use sha2::{Digest, Sha256};
    use transact::{Circuit, Input, Output, TreeContext};

    pub(crate) struct Reference;

    impl PublicCrypto for Reference {
        fn sha256(&self, parts: &[&[u8]]) -> Result<Key, Refusal> {
            let mut hasher = Sha256::new();
            for part in parts {
                hasher.update(part);
            }
            Ok(hasher.finalize().into())
        }

        fn program_address(&self, program: &Key, seeds: &[&[u8]]) -> Result<(Key, u8), Refusal> {
            for bump in (0..=u8::MAX).rev() {
                let mut hasher = Sha256::new();
                for seed in seeds {
                    hasher.update(seed);
                }
                let candidate: Key = hasher
                    .chain_update([bump])
                    .chain_update(program)
                    .chain_update(b"ProgramDerivedAddress")
                    .finalize()
                    .into();
                if CompressedEdwardsY(candidate).decompress().is_none() {
                    return Ok((candidate, bump));
                }
            }
            Err(Refusal::Crypto)
        }
    }

    fn fixture() -> Transact {
        Transact {
            expiry: 123,
            tx_viewing_pk: [2; 33],
            salt: [3; 16],
            legs: vec![],
            data_hash: None,
            ring_data_hash: None,
            attestation: None,
            outputs: [4, 5]
                .into_iter()
                .map(|seed| Output {
                    utxo_hash: [seed; 32],
                    owner_tag: OwnerTag::Inline([seed + 1; 32]),
                    data: Some(vec![seed; 11]),
                })
                .collect(),
            messages: vec![],
            private_tx_hash: [9; 32],
            circuit: Circuit {
                slots: 3,
                inputs: 1,
                outputs: 2,
            },
            proof: [11; 192],
            inputs: vec![Input {
                nullifier: [10; 32],
                tree_index: 0,
            }],
            tree_contexts: vec![TreeContext {
                utxo_root_index: 7,
                nullifier_root_index: 8,
            }],
        }
    }

    fn reviewed() -> CheckedPayment<'static> {
        CheckedPayment {
            genesis: &DEVNET_GENESIS,
            group: &[19; 32],
            payer: &[20; 32],
            private_hash: &[9; 32],
            external_hash: fixture_external_hash(&fixture()),
            proposal_expiry: 124,
            transact_expiry: 123,
        }
    }

    fn fixture_external_hash(tx: &Transact) -> Key {
        let wire = tx.write().unwrap();
        // One input and one tree. The 268-byte tail follows the external-data prefix.
        let mut hash: Key = Sha256::digest(&wire[..wire.len() - 268]).into();
        hash[0] = 0;
        hash
    }

    fn account_data(
        approval: &CheckedPayment<'_>,
        tx: &Transact,
    ) -> ([u8; BODY_SIZE + 2], Key, Key) {
        let expected = Sha256::new()
            .chain_update(tx.private_tx_hash)
            .chain_update(fixture_external_hash(tx))
            .finalize()
            .into();
        let body = body(approval, &expected);
        let body_hash: Key = Sha256::digest(body).into();
        let (address, bump) = Reference
            .program_address(
                &MULTISIG_DEVNET,
                &[SEED_PROPOSAL, approval.group, &expected, &body_hash],
            )
            .unwrap();
        let mut stored = [0; BODY_SIZE + 2];
        stored[..2].copy_from_slice(&[PROPOSAL_KIND, bump]);
        stored[2..].copy_from_slice(&body);
        (stored, address, expected)
    }

    #[test]
    fn ledger_pda_probe_matches_the_reference_backend() {
        assert!(program_address_probe(&Reference));
    }

    #[test]
    fn binds_the_enforced_statement_across_proof_refresh() {
        let mut tx = fixture();
        let checked = reviewed();
        let (data, address, commitment) = account_data(&checked, &tx);
        let account = ProposalAccount {
            address: &address,
            owner: &MULTISIG_DEVNET,
            data: &data,
        };
        let expected = Sha256::new()
            .chain_update(b"Zigs_SolApproval_v1")
            .chain_update(DEVNET_GENESIS)
            .chain_update(MULTISIG_DEVNET)
            .chain_update(address)
            .chain_update(&data[2..])
            .finalize()
            .into();
        let first = bind_private_approval(&Reference, &checked, &account, &tx.write().unwrap());
        assert_eq!(
            first,
            Ok(BoundApproval {
                proposal: address,
                digest: expected,
                commitment
            })
        );
        tx.proof = [91; 192];
        tx.tree_contexts[0].utxo_root_index += 1;
        assert_eq!(
            bind_private_approval(&Reference, &checked, &account, &tx.write().unwrap()),
            first
        );
    }

    #[test]
    fn rejects_changes_to_the_statement_and_proposal_body() {
        let mut tx = fixture();
        let checked = reviewed();
        let (mut data, address, _) = account_data(&checked, &tx);
        let account = ProposalAccount {
            address: &address,
            owner: &MULTISIG_DEVNET,
            data: &data,
        };
        tx.private_tx_hash[0] ^= 1;
        assert_eq!(
            bind_private_approval(&Reference, &checked, &account, &tx.write().unwrap()),
            Err(Refusal::Statement)
        );
        tx.private_tx_hash[0] ^= 1;
        tx.outputs[0].data.as_mut().unwrap()[0] ^= 1;
        let (altered_data, altered_address, _) = account_data(&checked, &tx);
        let altered = ProposalAccount {
            address: &altered_address,
            owner: &MULTISIG_DEVNET,
            data: &altered_data,
        };
        assert_eq!(
            bind_private_approval(&Reference, &checked, &altered, &tx.write().unwrap()),
            Err(Refusal::Statement)
        );
        tx.outputs[0].data.as_mut().unwrap()[0] ^= 1;
        data[75] ^= 1;
        let account = ProposalAccount {
            address: &address,
            owner: &MULTISIG_DEVNET,
            data: &data,
        };
        assert_eq!(
            bind_private_approval(&Reference, &checked, &account, &tx.write().unwrap()),
            Err(Refusal::ProposalAccount)
        );
    }

    #[test]
    fn only_a_private_transfer_shape_is_eligible() {
        let mut tx = fixture();
        let checked = reviewed();
        let (data, address, _) = account_data(&checked, &tx);
        let account = ProposalAccount {
            address: &address,
            owner: &MULTISIG_DEVNET,
            data: &data,
        };
        tx.legs.push(transact::Leg::SolWithdrawal(5));
        assert_eq!(
            bind_private_approval(&Reference, &checked, &account, &tx.write().unwrap()),
            Err(Refusal::UnsupportedPayment)
        );
    }
}
