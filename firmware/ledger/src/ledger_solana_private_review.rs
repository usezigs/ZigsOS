//! Trusted display for the compiled-in private SOL review fixture.

use ledger_device_sdk::{
    io::Comm,
    nbgl::{Field, NbglReview},
};
#[cfg(not(feature = "payment-signing"))]
use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nbgl::NbglHomeAndSettings,
};
#[cfg(not(feature = "payment-signing"))]
use zigs_ledger::solana_private_vector::review_fixture;
use zigs_ledger::{solana_private_statement::Statement, solana_public::Asset};

#[cfg(not(feature = "payment-signing"))]
use crate::ledger_public_crypto::LedgerPublicCrypto;
use crate::ledger_solana_amount::units;

#[cfg(not(feature = "payment-signing"))]
#[inline(never)]
pub fn show_fixture(command: Command, home: &mut NbglHomeAndSettings) {
    let Some(review) = review_fixture(&LedgerPublicCrypto) else {
        let _ = command.reply(&[], Reply(0x6982));
        return;
    };
    show_review(command, home, &review);
}

#[inline(never)]
pub(crate) fn confirm_review(
    comm: &mut Comm,
    review: &Statement,
    titles: [&str; 3],
    signing_pair: Option<(u8, u8)>,
) -> bool {
    let recipient = review.recipient_hex();
    // The full hex address fills multiple pages on Flex. Each part fits in a tag value.
    let (first, rest) = recipient.split_at(66);
    let (second, last) = rest.split_at(66);
    let amount = units(review.amount, Asset::Sol);
    let change = units(review.change, Asset::Sol);
    let pair = signing_pair.map(crate::ledger_zcash_review::pair_label);
    let pair_str = pair
        .as_ref()
        .and_then(|bytes| core::str::from_utf8(bytes).ok())
        .unwrap_or("");
    let fields = [
        Field {
            name: "Signing pair",
            value: pair_str,
        },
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
            name: "Recipient gets",
            value: &amount,
        },
        Field {
            name: "Returned to this wallet",
            value: &change,
        },
    ];
    let start = usize::from(pair.is_none());
    NbglReview::new()
        .titles(titles[0], titles[1], titles[2])
        .show(comm, &fields[start..])
}

#[cfg(not(feature = "payment-signing"))]
fn show_review(command: Command, home: &mut NbglHomeAndSettings, review: &Statement) {
    let comm = command.into_comm();
    let accepted = confirm_review(
        comm,
        review,
        [
            "Review private SOL",
            "Public fixture. No funds move.",
            "Finish test",
        ],
        None,
    );
    if accepted {
        let _ = comm.send(&[1], StatusWords::Ok);
    } else {
        let _ = comm.send(&[], StatusWords::UserCancelled);
    }
    home.show_and_return();
}
