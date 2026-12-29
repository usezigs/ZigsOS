use alloc::{format, string::String};
use zigs_ledger::solana_public::Asset;

pub fn units(value: u64, asset: Asset) -> String {
    let (decimals, symbol) = match asset {
        Asset::Sol => (9, "SOL"),
        Asset::Usdc => (6, "USDC"),
    };
    let scale = 10u64.pow(decimals);
    let whole = value / scale;
    let fraction = value % scale;
    format!(
        "{whole}.{fraction:0width$} {symbol}",
        width = decimals as usize
    )
}
