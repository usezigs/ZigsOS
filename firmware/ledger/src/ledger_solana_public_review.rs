//! Trusted display for the compiled-in public Solana review fixtures.

use alloc::{format, string::String};
use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
};
use zigs_ledger::solana_public::{base58, review_fixture, Asset, Review};

fn units(value: u64, asset: Asset) -> String {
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

#[inline(never)]
pub fn show_fixture(command: Command, home: &mut NbglHomeAndSettings) {
    let asset = match command.get_data() {
        [1] => Asset::Sol,
        [2] => Asset::Usdc,
        _ => {
            let _ = command.reply(&[], Reply(0x6a80));
            return;
        }
    };
    let Ok(review) = review_fixture(asset) else {
        let _ = command.reply(&[], Reply(0x6982));
        return;
    };
    show_review(command, home, &review);
}

fn show_review(command: Command, home: &mut NbglHomeAndSettings, review: &Review) {
    let recipient = base58(&review.recipient);
    let payer = base58(&review.payer);
    let amount = units(review.amount, review.asset);
    let fee = units(review.fee, Asset::Sol);
    let rent = units(review.account_rent_max, Asset::Sol);
    let fields = [
        Field {
            name: "Network",
            value: "Solana Devnet",
        },
        Field {
            name: "To",
            value: &recipient,
        },
        Field {
            name: "Amount",
            value: &amount,
        },
        Field {
            name: "Fee paid by",
            value: &payer,
        },
        Field {
            name: "Network fee",
            value: &fee,
        },
        Field {
            name: "Account creation, up to",
            value: &rent,
        },
    ];
    let count = fields.len() - usize::from(review.account_rent_max == 0);
    let comm = command.into_comm();
    let accepted = NbglReview::new()
        .titles(
            "Review test payment",
            "Public fixture. No funds move.",
            "Finish test",
        )
        .show(comm, &fields[..count]);
    if accepted {
        let _ = comm.send(&[1], StatusWords::Ok);
    } else {
        let _ = comm.send(&[], StatusWords::UserCancelled);
    }
    home.show_and_return();
}
