//! Review the hardware wallet's public Solana v1 payment templates. A device must obtain and
//! verify the state consumed here independently before it may use the displayed values to sign.

use crate::consts::{
    Key, ATA_CREATE_IDEMPOTENT, ATA_PROGRAM, DEVNET_GENESIS, LAMPORTS_PER_SIGNATURE, MINTS_DEVNET,
    RECENT_BLOCKHASHES, RENT_TOKEN, SYSTEM_PROGRAM, SYS_ADVANCE_NONCE, SYS_TRANSFER, TOKEN_PROGRAM,
    TOKEN_TRANSFER_CHECKED,
};
use crate::v1::{self, Config, Ix, Message, V1_PREFIX};

const MAX_KEYS: u8 = 11;
const MAX_INSTRUCTIONS: u8 = 3;
const MAX_MESSAGE_BYTES: usize = 512;
const LOADED_LIMIT: u32 = 64 * 1024 * 1024;
const SOL_COMPUTE_UNITS: u32 = 2_300;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    Wallet,
    State,
    Template,
    Amount,
}

/// Local wallet and chain facts required by the payment template. The caller must enforce
/// provenance and freshness. A coordinator-supplied snapshot is insufficient.
pub struct ChainView<'a> {
    pub genesis: &'a Key,
    pub group: &'a Key,
    pub payer: &'a Key,
    pub recipient: &'a Key,
    pub nonce_account: &'a Key,
    pub nonce_value: &'a Key,
    pub nonce_authority: &'a Key,
    pub lamports_per_signature: u64,
    pub source_balance: u64,
    pub token_accounts: Option<TokenAccounts<'a>>,
}

/// Addresses derived and checked by the device against authenticated chain state.
pub struct TokenAccounts<'a> {
    pub source: &'a Key,
    pub destination: &'a Key,
    pub destination_bump: u8,
    pub destination_exists: bool,
    pub rent_exempt_minimum: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Asset {
    Sol,
    Usdc,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Review {
    pub payer: Key,
    pub recipient: Key,
    pub asset: Asset,
    pub amount: u64,
    pub fee: u64,
    pub account_rent_max: u64,
}

pub fn inspect(message: &[u8], chain: &ChainView<'_>) -> Result<Review, Refusal> {
    let message = bounded_message(message)?;
    check_state(&message, chain)?;
    let (asset, amount, account_rent_max) = match message.ixs.as_slice() {
        [advance, send] => {
            check_advance(&message, advance, chain)?;
            (Asset::Sol, check_sol(&message, send, chain)?, 0)
        }
        [advance, create, send] => {
            check_advance(&message, advance, chain)?;
            let (amount, rent) = check_token(&message, create, send, chain)?;
            (Asset::Usdc, amount, rent)
        }
        _ => return Err(Refusal::Template),
    };
    if amount == 0 || amount > chain.source_balance {
        return Err(Refusal::Amount);
    }
    Ok(Review {
        payer: *chain.payer,
        recipient: *chain.recipient,
        asset,
        amount,
        fee: 2 * LAMPORTS_PER_SIGNATURE,
        account_rent_max,
    })
}

fn bounded_message(bytes: &[u8]) -> Result<Message, Refusal> {
    // Limit the address and instruction counts before the shared codec allocates their vectors.
    let [instruction_count, key_count] = bytes.get(40..42).ok_or(Refusal::Encoding)? else {
        return Err(Refusal::Encoding);
    };
    if bytes.len() > MAX_MESSAGE_BYTES
        || bytes[0] != V1_PREFIX
        || *key_count > MAX_KEYS
        || *instruction_count > MAX_INSTRUCTIONS
    {
        return Err(Refusal::Encoding);
    }
    let message = v1::parse(bytes).map_err(|_| Refusal::Encoding)?;
    v1::validate(&message, bytes.len()).map_err(|_| Refusal::Encoding)?;
    if v1::write(&message).map_err(|_| Refusal::Encoding)? != bytes {
        return Err(Refusal::Encoding);
    }
    Ok(message)
}

fn check_state(message: &Message, chain: &ChainView<'_>) -> Result<(), Refusal> {
    if chain.genesis != &DEVNET_GENESIS
        || chain.group == chain.payer
        || message.keys.first() != Some(chain.payer)
        || message.keys.get(1) != Some(chain.group)
    {
        return Err(Refusal::Wallet);
    }
    if &message.lifetime != chain.nonce_value
        || message.lifetime == [0; 32]
        || chain.nonce_authority != chain.group
        || chain.lamports_per_signature != LAMPORTS_PER_SIGNATURE
    {
        return Err(Refusal::State);
    }
    Ok(())
}

#[derive(Clone, Copy)]
struct Account<'a> {
    key: &'a Key,
    signer: bool,
    writable: bool,
}

const fn account(key: &Key, signer: bool, writable: bool) -> Account<'_> {
    Account {
        key,
        signer,
        writable,
    }
}

fn instruction(
    message: &Message,
    instruction: &Ix,
    program: &Key,
    accounts: &[Account<'_>],
) -> Result<(), Refusal> {
    let program_index = usize::from(instruction.program);
    if message.program_key(instruction) != Some(program)
        || message.is_signer(program_index)
        || message.is_writable(program_index)
        || instruction.accounts.len() != accounts.len()
    {
        return Err(Refusal::Template);
    }
    for (index, expected) in instruction.accounts.iter().copied().zip(accounts) {
        let index = usize::from(index);
        if message.keys.get(index) != Some(expected.key)
            || message.is_signer(index) != expected.signer
            || message.is_writable(index) != expected.writable
        {
            return Err(Refusal::Template);
        }
    }
    Ok(())
}

fn check_advance(message: &Message, ix: &Ix, chain: &ChainView<'_>) -> Result<(), Refusal> {
    let group_writable = message.ixs.len() == 2;
    instruction(
        message,
        ix,
        &SYSTEM_PROGRAM,
        &[
            account(chain.nonce_account, false, true),
            account(&RECENT_BLOCKHASHES, false, false),
            account(chain.group, true, group_writable),
        ],
    )?;
    if ix.data != SYS_ADVANCE_NONCE.to_le_bytes() {
        return Err(Refusal::Template);
    }
    Ok(())
}

fn check_config(message: &Message, expected: u32) -> Result<(), Refusal> {
    let config = Config {
        compute_units: Some(expected),
        loaded_limit: Some(LOADED_LIMIT),
        ..Config::default()
    };
    if message.config != config {
        return Err(Refusal::Template);
    }
    Ok(())
}

fn check_sol(message: &Message, ix: &Ix, chain: &ChainView<'_>) -> Result<u64, Refusal> {
    if message.header != [2, 0, 2] || message.keys.len() != 6 || chain.token_accounts.is_some() {
        return Err(Refusal::Template);
    }
    check_config(message, SOL_COMPUTE_UNITS)?;
    instruction(
        message,
        ix,
        &SYSTEM_PROGRAM,
        &[
            account(chain.group, true, true),
            account(chain.recipient, false, true),
        ],
    )?;
    let (tag, amount) = ix.data.split_at_checked(4).ok_or(Refusal::Template)?;
    if tag != SYS_TRANSFER.to_le_bytes() {
        return Err(Refusal::Template);
    }
    Ok(u64::from_le_bytes(
        amount.try_into().map_err(|_| Refusal::Template)?,
    ))
}

fn check_token(
    message: &Message,
    create: &Ix,
    send: &Ix,
    chain: &ChainView<'_>,
) -> Result<(u64, u64), Refusal> {
    let token = chain.token_accounts.as_ref().ok_or(Refusal::State)?;
    if message.header != [2, 1, 6] || message.keys.len() != 11 {
        return Err(Refusal::Template);
    }
    if token.rent_exempt_minimum != RENT_TOKEN {
        return Err(Refusal::State);
    }
    let mint = &MINTS_DEVNET[0];
    // The pinned template reserves the same budget whether the destination ATA exists or not.
    let failed_bumps = u32::from(u8::MAX - token.destination_bump);
    check_config(
        message,
        150 + 13_518 + 3_081 + failed_bumps * 1_500 + 105 + 2_000,
    )?;
    instruction(
        message,
        create,
        &ATA_PROGRAM,
        &[
            account(chain.payer, true, true),
            account(token.destination, false, true),
            account(chain.recipient, false, false),
            account(&mint.key, false, false),
            account(&SYSTEM_PROGRAM, false, false),
            account(&TOKEN_PROGRAM, false, false),
        ],
    )?;
    instruction(
        message,
        send,
        &TOKEN_PROGRAM,
        &[
            account(token.source, false, true),
            account(&mint.key, false, false),
            account(token.destination, false, true),
            account(chain.group, true, false),
        ],
    )?;
    let [TOKEN_TRANSFER_CHECKED, amount @ .., decimals] = send.data.as_slice() else {
        return Err(Refusal::Template);
    };
    if *decimals != mint.decimals || create.data != [ATA_CREATE_IDEMPOTENT] {
        return Err(Refusal::Template);
    }
    let amount = u64::from_le_bytes(amount.try_into().map_err(|_| Refusal::Template)?);
    let additional_rent = if token.destination_exists {
        0
    } else {
        RENT_TOKEN
    };
    Ok((amount, additional_rent))
}

#[cfg(any(test, feature = "solana-public-review-fixture"))]
mod fixtures {
    use super::*;
    use crate::bytes::Reader;

    pub(super) const SOL: &[u8] =
        include_bytes!("../../../wasm-sol/vectors/plain/devnet-s2-send-sol.msg");
    pub(super) const USDC: &[u8] =
        include_bytes!("../../../wasm-sol/vectors/plain/devnet-s3-send-usdc.msg");
    pub(super) const SOL_CHAIN: &[u8] =
        include_bytes!("../../../wasm-sol/vectors/plain/devnet-s2-send-sol.chain");
    pub(super) const USDC_CHAIN: &[u8] =
        include_bytes!("../../../wasm-sol/vectors/plain/devnet-s3-send-usdc.chain");
    const PINS: &[u8] = include_bytes!("../../../wasm-sol/vectors/plain/devnet-s2-send-sol.pins");
    const NONCE_VALUE: Key = [0x33; 32];

    pub(super) struct Fixture {
        group: Key,
        pub(super) payer: Key,
        pub(super) accounts: [Key; 7],
    }

    impl Fixture {
        pub(super) fn from_chain(bytes: &[u8]) -> Self {
            let group = PINS[2..34].try_into().unwrap();
            let payer = PINS[34..66].try_into().unwrap();
            let mut reader = Reader::new(bytes);
            assert_eq!(reader.array::<32>().unwrap(), DEVNET_GENESIS);
            reader.take(3 * 8).unwrap();
            let mut accounts = [[0; 32]; 7];
            for _ in 0..reader.u8().unwrap() {
                let role = usize::from(reader.u8().unwrap());
                accounts[role] = reader.array().unwrap();
                if reader.u8().unwrap() == 1 {
                    reader.take(8 + 32 + 1).unwrap();
                    let length = reader.u32().unwrap() as usize;
                    reader.take(length).unwrap();
                }
            }
            assert!(reader.is_empty());
            Self {
                group,
                payer,
                accounts,
            }
        }

        pub(super) fn view(&self, token: bool) -> ChainView<'_> {
            ChainView {
                genesis: &DEVNET_GENESIS,
                group: &self.group,
                payer: &self.payer,
                recipient: &self.accounts[4],
                nonce_account: &self.accounts[3],
                nonce_value: &NONCE_VALUE,
                nonce_authority: &self.group,
                lamports_per_signature: LAMPORTS_PER_SIGNATURE,
                source_balance: 10_000_000_000,
                token_accounts: token.then_some(TokenAccounts {
                    source: &self.accounts[5],
                    destination: &self.accounts[6],
                    destination_bump: 253,
                    destination_exists: false,
                    rent_exempt_minimum: RENT_TOKEN,
                }),
            }
        }
    }
}

#[cfg(feature = "solana-public-review-fixture")]
pub fn review_fixture(asset: Asset) -> Result<Review, Refusal> {
    use fixtures::*;
    let (message, chain) = match asset {
        Asset::Sol => (SOL, SOL_CHAIN),
        Asset::Usdc => (USDC, USDC_CHAIN),
    };
    let fixture = Fixture::from_chain(chain);
    inspect(message, &fixture.view(asset == Asset::Usdc))
}

#[cfg(any(feature = "solana-public-review-fixture", feature = "payment-signing"))]
pub use crate::bytes::base58;

#[cfg(test)]
mod tests {
    use super::{fixtures::*, *};

    #[test]
    fn reviews_the_existing_zigs_sol_and_usdc_message_bytes() {
        let sol = Fixture::from_chain(SOL_CHAIN);
        let usdc = Fixture::from_chain(USDC_CHAIN);
        assert_eq!(
            inspect(SOL, &sol.view(false)),
            Ok(Review {
                payer: sol.payer,
                recipient: sol.accounts[4],
                asset: Asset::Sol,
                amount: 1_500_000_000,
                fee: 10_000,
                account_rent_max: 0,
            })
        );
        assert_eq!(
            inspect(USDC, &usdc.view(true)),
            Ok(Review {
                payer: usdc.payer,
                recipient: usdc.accounts[4],
                asset: Asset::Usdc,
                amount: 2_500_000,
                fee: 10_000,
                account_rent_max: RENT_TOKEN,
            })
        );
    }

    #[test]
    fn refuses_fee_config_unsupported_programs_and_noncanonical_counts() {
        let fixture = Fixture::from_chain(SOL_CHAIN);
        let chain = fixture.view(false);
        let message = bounded_message(SOL).unwrap();

        let mut fee_change = message.clone();
        fee_change.config.priority_fee = Some(1);
        assert_eq!(
            inspect(&v1::write(&fee_change).unwrap(), &chain),
            Err(Refusal::Template)
        );

        let mut program = message;
        program.ixs[1].program = program.ixs[0].accounts[1];
        assert_eq!(
            inspect(&v1::write(&program).unwrap(), &chain),
            Err(Refusal::Template)
        );

        let mut malformed =
            *include_bytes!("../../../wasm-sol/vectors/plain/devnet-s2-send-sol.msg");
        malformed[41] = 255;
        assert_eq!(inspect(&malformed, &chain), Err(Refusal::Encoding));
    }

    #[test]
    fn refuses_stale_nonce_wrong_mint_and_pinned_payer_mismatch() {
        let fixture = Fixture::from_chain(USDC_CHAIN);
        let stale = ChainView {
            nonce_value: &[9; 32],
            ..fixture.view(true)
        };
        assert_eq!(inspect(USDC, &stale), Err(Refusal::State));

        let mut modified = bounded_message(USDC).unwrap();
        let mint = modified.ixs[2].accounts[1];
        modified.keys[usize::from(mint)] = [7; 32];
        assert_eq!(
            inspect(&v1::write(&modified).unwrap(), &fixture.view(true)),
            Err(Refusal::Template),
        );

        let wrong_payer = ChainView {
            payer: &[9; 32],
            ..fixture.view(true)
        };
        assert_eq!(inspect(USDC, &wrong_payer), Err(Refusal::Wallet));
    }
}
