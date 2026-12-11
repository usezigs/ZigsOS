//! Trusted display for the compiled-in private SOL review fixture.

use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
};
use zigs_ledger::{
    solana_private_statement::Statement, solana_private_vector::review_fixture,
    solana_public::Asset,
};

use crate::{ledger_public_crypto::LedgerPublicCrypto, ledger_solana_amount::units};

#[inline(never)]
pub fn show_fixture(command: Command, home: &mut NbglHomeAndSettings) {
    let Some(review) = review_fixture(&LedgerPublicCrypto) else {
        let _ = command.reply(&[], Reply(0x6982));
        return;
    };
    show_review(command, home, &review);
}

fn show_review(command: Command, home: &mut NbglHomeAndSettings, review: &Statement) {
    let recipient = review.recipient_hex();
    // The full hex address fills multiple pages on Flex. Each part fits in a tag value.
    let (first, rest) = recipient.split_at(66);
    let (second, last) = rest.split_at(66);
    let amount = units(review.amount, Asset::Sol);
    let change = units(review.change, Asset::Sol);
    let comm = command.into_comm();
    let accepted = NbglReview::new()
        .titles(
            "Review private SOL",
            "Public fixture. No funds move.",
            "Finish test",
        )
        .show(
            comm,
            &[
                Field {
                    name: "Network",
                    value: "Solana Devnet",
                },
                Field {
                    name: "Recipient, part 1 of 3",
                    value: first,
                },
                Field {
                    name: "Recipient, part 2 of 3",
                    value: second,
                },
                Field {
                    name: "Recipient, part 3 of 3",
                    value: last,
                },
                Field {
                    name: "Amount",
                    value: &amount,
                },
                Field {
                    name: "Change to this wallet",
                    value: &change,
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
