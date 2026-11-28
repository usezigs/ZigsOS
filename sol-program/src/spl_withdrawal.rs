//! Single canonical USDC withdrawal for the staged approvals program.

use super::*;
use spr_interface::{
    ASSOCIATED_TOKEN_PROGRAM_ID, SHIELDED_POOL_CPI_AUTHORITY, SPL_INTERFACE_PDA_SEED,
    SPL_TOKEN_ACCOUNT_INITIALIZED, SPL_TOKEN_ACCOUNT_LEN, SPL_TOKEN_ACCOUNT_STATE_OFFSET,
    SPL_TOKEN_MINT_ACCOUNT_LEN, SPL_TOKEN_PROGRAM_ID,
};

pub const EXECUTE_USDC: u8 = 4;
const TOKEN_PROGRAM: Address = Address::new_from_array(SPL_TOKEN_PROGRAM_ID);
const ASSOCIATED_TOKEN_PROGRAM: Address = Address::new_from_array(ASSOCIATED_TOKEN_PROGRAM_ID);
const POOL_AUTHORITY: Address = Address::new_from_array(SHIELDED_POOL_CPI_AUTHORITY);

#[cfg(feature = "devnet")]
const USDC_MINT: Address = Address::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
#[cfg(feature = "mainnet")]
const USDC_MINT: Address = Address::from_str_const("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

/// Enforce a single positive SPL withdrawal, with the same finite expiry in the proposal
/// and pool data. Return the vault bump to check against the canonical mint-derived PDA.
fn usdc_withdrawal_bump(ix: &TransactIxDataRef, expiry: u64) -> Result<u8, ProgramError> {
    let [InterfaceTransfer::SplWithdrawal {
        amount,
        spl_interface_bump,
    }] = ix.interface_transfers.as_slice()
    else {
        return Err(MultisigError::UnsupportedTransact.into());
    };
    let inline_tags = ix
        .outputs
        .iter()
        .all(|output| matches!(output.owner_tag, OwnerTag::Inline(_)));
    if !matches!(ix.circuit, CircuitId::ConfidentialSigner(..))
        || !inline_tags
        || *amount == 0
        || ix.expiry_unix_ts != expiry
    {
        return Err(MultisigError::UnsupportedTransact.into());
    }
    Ok(*spl_interface_bump)
}

/// The SPL leg commits to the mint and recipient ATA in addition to the full wire prefix.
fn authorization_commitment(
    ix: &TransactIxDataRef,
    prefix: &[u8],
    settlements: &[AccountView],
) -> Result<[u8; 32], ProgramError> {
    let [_, mint, _, recipient, _] = settlements else {
        return Err(MultisigError::BadSppAccounts.into());
    };
    let mut preimage = ExternalDataPreimage::new(&[TRANSACT], prefix);
    preimage
        .push_settlement(mint.address().as_array(), recipient.address().as_array())
        .map_err(|_| MultisigError::UnsupportedTransact)?;
    let external = preimage
        .finish()
        .map_err(|_| MultisigError::UnsupportedTransact)?;
    Sha256::hashv(&[ix.private_tx_hash, &external])
        .map_err(|_| MultisigError::UnsupportedTransact.into())
}

fn usdc_token_owner(account: &AccountView) -> Result<[u8; 32], ProgramError> {
    if !account.owned_by(&TOKEN_PROGRAM) || account.executable() {
        return Err(MultisigError::BadSppAccounts.into());
    }
    let data = account.try_borrow()?;
    if data.len() != SPL_TOKEN_ACCOUNT_LEN
        || &data[..32] != USDC_MINT.as_array()
        || data[SPL_TOKEN_ACCOUNT_STATE_OFFSET] != SPL_TOKEN_ACCOUNT_INITIALIZED
    {
        return Err(MultisigError::BadSppAccounts.into());
    }
    data[32..64]
        .try_into()
        .map_err(|_| MultisigError::BadSppAccounts.into())
}

/// Check the USDC-only CPI privileges and settlement addresses before allowing the
/// owner PDA to sign. The pool independently checks the tree, nullifiers and proof.
fn check_usdc_accounts(
    spp: &[AccountView],
    settlements: &[AccountView],
    bump: u8,
) -> ProgramResult {
    let [authority, mint, vault, recipient, token_program] = settlements else {
        return Err(MultisigError::BadSppAccounts.into());
    };
    let owner_at = spp.len() - settlements.len() - 1;
    let readonly = |account: &AccountView| !account.is_writable() && !account.is_signer();
    let writable = |account: &AccountView| account.is_writable() && !account.is_signer();
    if !spp[0].is_writable()
        || !writable(&spp[1])
        || spp[2].address() != &POOL_ID
        || !readonly(&spp[2])
        || spp[3].address() != &SYSTEM_PROGRAM_ID
        || !readonly(&spp[3])
        || !spp[4..owner_at].iter().all(writable)
        || !readonly(&spp[owner_at])
        || authority.address() != &POOL_AUTHORITY
        || !readonly(authority)
        || mint.address() != &USDC_MINT
        || !readonly(mint)
        || !mint.owned_by(&TOKEN_PROGRAM)
        || mint.executable()
        || !writable(vault)
        || !writable(recipient)
        || token_program.address() != &TOKEN_PROGRAM
        || !readonly(token_program)
        || !token_program.executable()
    {
        return Err(MultisigError::BadSppAccounts.into());
    }
    let mint_data = mint.try_borrow()?;
    // Legacy SPL mint state: decimals at byte 44 and initialized at byte 45.
    if mint_data.len() != SPL_TOKEN_MINT_ACCOUNT_LEN || mint_data[44..46] != [6, 1] {
        return Err(MultisigError::BadSppAccounts.into());
    }
    let (expected_vault, expected_bump) =
        Address::find_program_address(&[SPL_INTERFACE_PDA_SEED, USDC_MINT.as_array()], &POOL_ID);
    if vault.address() != &expected_vault
        || bump != expected_bump
        || &usdc_token_owner(vault)? != POOL_AUTHORITY.as_array()
    {
        return Err(MultisigError::BadSppAccounts.into());
    }
    let recipient_owner = usdc_token_owner(recipient)?;
    let (expected_recipient, _) = Address::find_program_address(
        &[
            &recipient_owner,
            TOKEN_PROGRAM.as_array(),
            USDC_MINT.as_array(),
        ],
        &ASSOCIATED_TOKEN_PROGRAM,
    );
    if recipient.address() != &expected_recipient || recipient.address() == vault.address() {
        return Err(MultisigError::BadSppAccounts.into());
    }
    Ok(())
}

/// Use the existing proposal lifecycle, approval signature and owner-PDA signing rules.
/// The new instruction differs only in its validated SPL settlement and commitment pair.
pub fn execute(program_id: &Address, accounts: &mut [AccountView], data: &[u8]) -> ProgramResult {
    if accounts.len() <= EXECUTE_PREFIX {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let (head, spp) = accounts.split_at_mut(EXECUTE_PREFIX);
    let [payer, proposal_account, owner, cancellation, rent_recipient, sysvar] = head else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    signer(payer)?;
    let stored = load_proposal(program_id, proposal_account)?;
    let proposal = Proposal::parse(&stored[HEADER..])?;
    let (cancel_address, _) = cancellation_address(program_id, proposal_account.address());
    if cancellation.address() != &cancel_address {
        return Err(MultisigError::BadCancellationAddress.into());
    }
    if cancellation.owned_by(program_id) {
        return Err(MultisigError::Cancelled.into());
    }
    if now()? > proposal.expiry_unix_ts {
        return Err(MultisigError::Expired.into());
    }
    check_rent_recipient(&proposal, rent_recipient)?;
    let digest = approval_digest(
        program_id.as_array(),
        proposal_account.address().as_array(),
        proposal.body,
    )?;
    check_approval(sysvar, &proposal.multisig_pubkey, &digest)?;
    let (ix, prefix) = TransactIxDataRef::parse_with_external_data_prefix(data)
        .map_err(|_| MultisigError::UnsupportedTransact)?;
    let spl_bump = usdc_withdrawal_bump(&ix, proposal.expiry_unix_ts)?;
    let (owner_address, bump) = owner_address(program_id, &proposal.multisig_pubkey);
    if owner.address() != &owner_address {
        return Err(MultisigError::BadOwnerAddress.into());
    }
    let settlements = check_spp_accounts(spp, &ix, payer.address(), &owner_address)?;
    check_usdc_accounts(spp, settlements, spl_bump)?;
    if authorization_commitment(&ix, prefix, settlements)? != proposal.commitment {
        return Err(MultisigError::CommitmentMismatch.into());
    }
    let bump_seed = [bump];
    let seeds = [
        Seed::from(OWNER_SEED),
        Seed::from(&proposal.multisig_pubkey),
        Seed::from(&bump_seed),
    ];
    invoke_transact(spp, &owner_address, data, Signer::from(&seeds))?;
    close_to(proposal_account, rent_recipient)
}
