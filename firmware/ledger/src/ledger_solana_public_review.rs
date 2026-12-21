//! Trusted display for the compiled-in public Solana review fixtures.

use ledger_device_sdk::{
    io::Comm,
    nbgl::{Field, NbglReview},
};
#[cfg(feature = "solana-public-review-fixture")]
use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nbgl::NbglHomeAndSettings,
};
#[cfg(feature = "solana-public-review-fixture")]
use zigs_ledger::solana_public::review_fixture;
use zigs_ledger::solana_public::{base58, Asset, Review};

use crate::ledger_solana_amount::units;

#[cfg(feature = "solana-public-review-fixture")]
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

#[inline(never)]
pub(crate) fn confirm_review(
    comm: &mut Comm,
    review: &Review,
    titles: [&str; 3],
    signing_pair: Option<(u8, u8)>,
) -> bool {
    let recipient = base58(&review.recipient);
    let payer = base58(&review.payer);
    let amount = units(review.amount, review.asset);
    let fee = units(review.fee, Asset::Sol);
    let rent = units(review.account_rent_max, Asset::Sol);
    // The separate fee payer covers the network fee and any new token account.
    let maximum = units(review.fee + review.account_rent_max, Asset::Sol);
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
            name: "If account needed, up to",
            value: &rent,
        },
        Field {
            name: "Fee payer total, up to",
            value: &maximum,
        },
    ];
    let first = usize::from(pair.is_none());
    let last = fields.len() - 2 * usize::from(review.account_rent_max == 0);
    NbglReview::new()
        .titles(titles[0], titles[1], titles[2])
        .show(comm, &fields[first..last])
}

#[cfg(feature = "solana-public-review-fixture")]
fn show_review(command: Command, home: &mut NbglHomeAndSettings, review: &Review) {
    let comm = command.into_comm();
    let accepted = confirm_review(
        comm,
        review,
        [
            "Review test payment",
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
