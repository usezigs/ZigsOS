//! Bounded wire parsers for live payment signing uploads and finish requests.

extern crate alloc;

use alloc::vec::Vec;

use crate::{
    address::Address as ShieldedRecipient,
    bytes::Reader,
    consts::{Key, DEVNET_GENESIS},
    proposal::{Path, ProposalScope, PROPOSAL_SCOPE_SIZE},
    solana_private_statement::{OwnedNote, Role},
    solana_public::{ChainView, TokenAccounts},
};

pub const REQUEST_PREFIX: usize = PROPOSAL_SCOPE_SIZE + 1 + 8 + 64;
pub const COMMITMENT_BYTES: usize = 69;
pub const SIGNATURE_BYTES: usize = 64;
const MAX_ACTIONS: usize = 4;
const MAX_PRIVATE_NOTES: usize = 4;

pub struct PaymentRequest<'a> {
    pub scope: ProposalScope<'a>,
    pub author: u8,
    pub generation: u64,
    pub signature: &'a [u8; SIGNATURE_BYTES],
}

impl<'a> PaymentRequest<'a> {
    pub fn parse(prefix: &'a [u8; REQUEST_PREFIX], expected_path: Path) -> Result<Self, ()> {
        let scope = ProposalScope::decode(&prefix[..PROPOSAL_SCOPE_SIZE]).map_err(|_| ())?;
        if scope.path != expected_path {
            return Err(());
        }
        let author = prefix[PROPOSAL_SCOPE_SIZE];
        let generation = u64::from_be_bytes(
            prefix[PROPOSAL_SCOPE_SIZE + 1..PROPOSAL_SCOPE_SIZE + 9]
                .try_into()
                .map_err(|_| ())?,
        );
        if generation == 0 {
            return Err(());
        }
        let signature = prefix[PROPOSAL_SCOPE_SIZE + 9..]
            .try_into()
            .map_err(|_| ())?;
        Ok(Self {
            scope,
            author,
            generation,
            signature,
        })
    }
}

pub fn split_request(bytes: &[u8]) -> Result<(&[u8; REQUEST_PREFIX], &[u8]), ()> {
    let (prefix, body) = bytes.split_at_checked(REQUEST_PREFIX).ok_or(())?;
    Ok((prefix.try_into().map_err(|_| ())?, body))
}

pub fn parse_zcash_body(body: &[u8]) -> Result<(u32, &[u8]), ()> {
    let (tip, projection) = body.split_at_checked(4).ok_or(())?;
    if projection.is_empty() {
        return Err(());
    }
    let tip = u32::from_be_bytes(tip.try_into().map_err(|_| ())?);
    Ok((tip, projection))
}

pub struct PublicTokenContext {
    pub source: Key,
    pub destination: Key,
    pub destination_bump: u8,
    pub destination_exists: bool,
    pub rent_exempt_minimum: u64,
}

pub struct PublicContext {
    pub payer: Key,
    pub recipient: Key,
    pub nonce_account: Key,
    pub nonce_value: Key,
    pub nonce_authority: Key,
    pub lamports_per_signature: u64,
    pub source_balance: u64,
    pub token: Option<PublicTokenContext>,
}

impl PublicContext {
    pub fn chain_view<'a>(&'a self, group: &'a Key) -> ChainView<'a> {
        ChainView {
            genesis: &DEVNET_GENESIS,
            group,
            payer: &self.payer,
            recipient: &self.recipient,
            nonce_account: &self.nonce_account,
            nonce_value: &self.nonce_value,
            nonce_authority: &self.nonce_authority,
            lamports_per_signature: self.lamports_per_signature,
            source_balance: self.source_balance,
            token_accounts: self.token.as_ref().map(|token| TokenAccounts {
                source: &token.source,
                destination: &token.destination,
                destination_bump: token.destination_bump,
                destination_exists: token.destination_exists,
                rent_exempt_minimum: token.rent_exempt_minimum,
            }),
        }
    }
}

#[inline(never)]
fn be64(reader: &mut Reader<'_>) -> Result<u64, ()> {
    Ok(u64::from_be_bytes(reader.array().map_err(|_| ())?))
}

#[inline(never)]
fn be16(reader: &mut Reader<'_>) -> Result<usize, ()> {
    Ok(usize::from(u16::from_be_bytes(
        reader.array().map_err(|_| ())?,
    )))
}

pub fn parse_public_solana_body(body: &[u8]) -> Result<(PublicContext, &[u8]), ()> {
    let mut reader = Reader::new(body);
    let payer = reader.array().map_err(|_| ())?;
    let recipient = reader.array().map_err(|_| ())?;
    let nonce_account = reader.array().map_err(|_| ())?;
    let nonce_value = reader.array().map_err(|_| ())?;
    let nonce_authority = reader.array().map_err(|_| ())?;
    let lamports_per_signature = be64(&mut reader)?;
    let source_balance = be64(&mut reader)?;
    let has_token = reader.u8().map_err(|_| ())?;
    let token = match has_token {
        0 => None,
        1 => {
            let source = reader.array().map_err(|_| ())?;
            let destination = reader.array().map_err(|_| ())?;
            let destination_bump = reader.u8().map_err(|_| ())?;
            let destination_exists = match reader.u8().map_err(|_| ())? {
                0 => false,
                1 => true,
                _ => return Err(()),
            };
            let rent_exempt_minimum = be64(&mut reader)?;
            Some(PublicTokenContext {
                source,
                destination,
                destination_bump,
                destination_exists,
                rent_exempt_minimum,
            })
        }
        _ => return Err(()),
    };
    let message_len = be16(&mut reader)?;
    let message = reader.take(message_len).map_err(|_| ())?;
    if message.is_empty() || !reader.is_empty() {
        return Err(());
    }
    Ok((
        PublicContext {
            payer,
            recipient,
            nonce_account,
            nonce_value,
            nonce_authority,
            lamports_per_signature,
            source_balance,
            token,
        },
        message,
    ))
}

pub struct PrivateContext<'a> {
    pub payer: Key,
    pub proposal_expiry: u64,
    pub transact_expiry: u64,
    pub blinding_seed: Key,
    pub outputs: [Role; 2],
    pub payee: ShieldedRecipient,
    pub amount: u64,
    pub notes: Vec<OwnedNote>,
    pub proposal_address: Key,
    pub proposal_data: &'a [u8],
    pub transact_bytes: &'a [u8],
}

fn decode_role(byte: u8) -> Result<Role, ()> {
    match byte {
        0 => Ok(Role::Payee),
        1 => Ok(Role::Change),
        2 => Ok(Role::Dummy),
        _ => Err(()),
    }
}

pub fn parse_private_solana_body(body: &[u8]) -> Result<PrivateContext<'_>, ()> {
    let mut reader = Reader::new(body);
    let payer = reader.array().map_err(|_| ())?;
    let proposal_expiry = be64(&mut reader)?;
    let transact_expiry = be64(&mut reader)?;
    let blinding_seed = reader.array().map_err(|_| ())?;
    let outputs = [
        decode_role(reader.u8().map_err(|_| ())?)?,
        decode_role(reader.u8().map_err(|_| ())?)?,
    ];
    let payee = ShieldedRecipient::read(&mut reader).map_err(|_| ())?;
    let amount = be64(&mut reader)?;
    let note_count = usize::from(reader.u8().map_err(|_| ())?);
    if !(1..=MAX_PRIVATE_NOTES).contains(&note_count) {
        return Err(());
    }
    let mut notes = Vec::with_capacity(note_count);
    for _ in 0..note_count {
        let note_amount = be64(&mut reader)?;
        let blinding = reader.array().map_err(|_| ())?;
        notes.push(OwnedNote {
            amount: note_amount,
            blinding,
        });
    }
    let proposal_address = reader.array().map_err(|_| ())?;
    let proposal_len = be16(&mut reader)?;
    let proposal_data = reader.take(proposal_len).map_err(|_| ())?;
    let transact_len = be16(&mut reader)?;
    let transact_bytes = reader.take(transact_len).map_err(|_| ())?;
    if proposal_data.is_empty() || transact_bytes.is_empty() || !reader.is_empty() {
        return Err(());
    }
    Ok(PrivateContext {
        payer,
        proposal_expiry,
        transact_expiry,
        blinding_seed,
        outputs,
        payee,
        amount,
        notes,
        proposal_address,
        proposal_data,
        transact_bytes,
    })
}

pub fn parse_finish_payload<'a>(
    bytes: &'a [u8],
    expected_count: usize,
) -> Result<(u64, Vec<[u8; COMMITMENT_BYTES]>, &'a [u8; SIGNATURE_BYTES]), ()> {
    if !(1..=MAX_ACTIONS).contains(&expected_count) {
        return Err(());
    }
    let (generation, rest) = bytes.split_at_checked(8).ok_or(())?;
    let generation = u64::from_be_bytes(generation.try_into().map_err(|_| ())?);
    let rest = if expected_count == 1 && rest.len() == COMMITMENT_BYTES + SIGNATURE_BYTES {
        rest
    } else {
        let (&count, rest) = rest.split_first().ok_or(())?;
        if usize::from(count) != expected_count {
            return Err(());
        }
        rest
    };
    let commitments_len = expected_count.checked_mul(COMMITMENT_BYTES).ok_or(())?;
    if rest.len() != commitments_len + SIGNATURE_BYTES {
        return Err(());
    }
    let (raw, sig) = rest.split_at(commitments_len);
    let mut commitments = Vec::with_capacity(expected_count);
    for chunk in raw.chunks_exact(COMMITMENT_BYTES) {
        commitments.push(chunk.try_into().map_err(|_| ())?);
    }
    Ok((generation, commitments, sig.try_into().map_err(|_| ())?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zcash_body_requires_tip_and_nonempty_projection() {
        assert!(parse_zcash_body(&[0, 0, 0, 1]).is_err());
        let (tip, proj) = parse_zcash_body(&[0, 0x44, 0xaa, 0x20, 0x5a]).unwrap();
        assert_eq!(tip, 4_500_000);
        assert_eq!(proj, &[0x5a]);
    }

    #[test]
    fn public_solana_body_rejects_invalid_token_flag_and_empty_message() {
        let mut raw = Vec::new();
        for _ in 0..5 {
            raw.extend_from_slice(&[1; 32]);
        }
        raw.extend_from_slice(&5_000u64.to_be_bytes());
        raw.extend_from_slice(&1_000_000u64.to_be_bytes());
        raw.push(2);
        raw.extend_from_slice(&1u16.to_be_bytes());
        raw.push(0x80);
        assert!(parse_public_solana_body(&raw).is_err());

        raw[5 * 32 + 16] = 0;
        let (ctx, msg) = parse_public_solana_body(&raw).unwrap();
        assert!(ctx.token.is_none());
        assert_eq!(ctx.source_balance, 1_000_000);
        assert_eq!(msg, &[0x80]);

        raw.push(0x99);
        assert!(parse_public_solana_body(&raw).is_err());
    }

    #[test]
    fn finish_payload_handles_single_and_multi_action_counts() {
        let mut single = Vec::new();
        single.extend_from_slice(&7u64.to_be_bytes());
        single.extend_from_slice(&[0x11; COMMITMENT_BYTES]);
        single.extend_from_slice(&[0x22; SIGNATURE_BYTES]);
        let (gen, items, sig) = parse_finish_payload(&single, 1).unwrap();
        assert_eq!(gen, 7);
        assert_eq!(items.len(), 1);
        assert_eq!(sig, &[0x22; SIGNATURE_BYTES]);

        let mut multi = Vec::new();
        multi.extend_from_slice(&9u64.to_be_bytes());
        multi.push(2);
        multi.extend_from_slice(&[0x33; COMMITMENT_BYTES]);
        multi.extend_from_slice(&[0x44; COMMITMENT_BYTES]);
        multi.extend_from_slice(&[0x55; SIGNATURE_BYTES]);
        let (gen, items, sig) = parse_finish_payload(&multi, 2).unwrap();
        assert_eq!(gen, 9);
        assert_eq!(items.len(), 2);
        assert_eq!(sig, &[0x55; SIGNATURE_BYTES]);
        assert!(parse_finish_payload(&multi, 1).is_err());
    }
}
