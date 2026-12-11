//! Trusted display for the compiled-in review fixture. This command never signs.

use alloc::{format, string::String};
use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
};
use zigs_ledger::{zcash_review::Review, zcash_review_vector::review_fixture};

fn zec(zatoshis: u64) -> String {
    const ZATOSHI_PER_ZEC: u64 = 100_000_000;
    format!(
        "{}.{:08} ZEC",
        zatoshis / ZATOSHI_PER_ZEC,
        zatoshis % ZATOSHI_PER_ZEC
    )
}

#[inline(never)]
pub fn show_fixture(command: Command, home: &mut NbglHomeAndSettings) {
    let Ok(review) = review_fixture() else {
        let _ = command.reply(&[], Reply(0x6a80));
        return;
    };
    show_review(command, home, &review);
}

#[inline(never)]
fn show_review(command: Command, home: &mut NbglHomeAndSettings, review: &Review) {
    let amount = zec(review.amount);
    let change = zec(review.change);
    let fee = zec(review.fee);
    let comm = command.into_comm();
    let accepted = NbglReview::new()
        .titles(
            "Review test payment",
            "Public fixture. No funds move.",
            "Finish test",
        )
        .show(
            comm,
            &[
                Field {
                    name: "Network",
                    value: "Zcash Testnet",
                },
                Field {
                    name: "To",
                    value: &review.recipient,
                },
                Field {
                    name: "Amount",
                    value: &amount,
                },
                Field {
                    name: "Network fee",
                    value: &fee,
                },
                Field {
                    name: "Change to this wallet",
                    value: &change,
                },
                Field {
                    name: "Memo",
                    value: review.memo.as_deref().unwrap_or("None"),
                },
            ],
        );
    if accepted {
        let _ = comm.send(&[1], StatusWords::Ok);
    } else {
        let _ = comm.send(&[], StatusWords::UserCancelled);
    }
    home.show_and_return();
}
