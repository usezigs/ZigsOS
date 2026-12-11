//! Trusted display for the compiled-in review fixture. This command never signs.

use alloc::{format, string::String};
use ledger_device_sdk::{
    io::{Comm, Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
};
use zigs_ledger::zcash_review::Review;
#[cfg(not(feature = "all-review-fixtures"))]
use zigs_ledger::zcash_review_vector::review_fixture;
#[cfg(not(feature = "zcash-transaction-fixture"))]
use zigs_ledger::zcash_review_vector::review_uploaded_fixture;

use crate::ledger_public_crypto::LedgerPublicCrypto;
use zigs_ledger::{
    proposal::Path,
    review_stream::{Header, Upload, ID_BYTES},
    Instruction,
};

fn zec(zatoshis: u64) -> String {
    const ZATOSHI_PER_ZEC: u64 = 100_000_000;
    format!(
        "{}.{:08} ZEC",
        zatoshis / ZATOSHI_PER_ZEC,
        zatoshis % ZATOSHI_PER_ZEC
    )
}

#[cfg(not(feature = "all-review-fixtures"))]
#[inline(never)]
pub fn show_fixture(command: Command, home: &mut NbglHomeAndSettings) {
    let Ok(review) = review_fixture() else {
        let _ = command.reply(&[], Reply(0x6a80));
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
    let amount = zec(review.amount);
    let change = zec(review.change);
    let fee = zec(review.fee);
    let pair = signing_pair.map(|(device, peer)| format!("Ledger {device} + software {peer}"));
    let fields = [
        Field {
            name: "Signing pair",
            value: pair.as_deref().unwrap_or(""),
        },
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
    ];
    let first = usize::from(pair.is_none());
    NbglReview::new()
        .titles(titles[0], titles[1], titles[2])
        .show(comm, &fields[first..])
}

#[inline(never)]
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

const REFUSED: Reply = Reply(0x6982);

#[inline(never)]
fn start_upload(command: Command, active: &mut Option<Upload>) {
    let mut id = [0; ID_BYTES];
    let opened = Header::parse(command.get_data()).ok().and_then(|header| {
        if header.path != Path::ShieldedZcash {
            return None;
        }
        ledger_device_sdk::random::rand_bytes(&mut id);
        Upload::start(header, id).ok()
    });
    let Some(upload) = opened else {
        let _ = command.reply(&[], REFUSED);
        return;
    };
    if command.reply(&id, StatusWords::Ok).is_ok() {
        *active = Some(upload);
    }
}

#[inline(never)]
fn upload_chunk(command: Command, active: &mut Option<Upload>, upload: Upload) {
    match upload.append(command.get_data()) {
        Ok(next) => {
            if command
                .reply(&next.received().to_be_bytes(), StatusWords::Ok)
                .is_ok()
            {
                *active = Some(next);
            }
        }
        Err(_) => {
            let _ = command.reply(&[], REFUSED);
        }
    }
}

#[inline(never)]
fn finish_upload(
    command: Command,
    home: &mut NbglHomeAndSettings,
    upload: Upload,
    #[cfg(feature = "zcash-transaction-fixture")]
    signing: &mut crate::ledger_zcash_fixture_sign::Session,
) {
    let transfer = upload
        .finish(command.get_data(), &LedgerPublicCrypto)
        .ok()
        .filter(|verified| verified.path == Path::ShieldedZcash);
    let Some(transfer) = transfer else {
        let _ = command.reply(&[], REFUSED);
        return;
    };
    #[cfg(feature = "zcash-transaction-fixture")]
    crate::ledger_zcash_fixture_sign::begin(command, home, transfer, signing);

    #[cfg(not(feature = "zcash-transaction-fixture"))]
    match review_uploaded_fixture(transfer.bytes(), &LedgerPublicCrypto) {
        Ok(review) => show_review(command, home, &review),
        Err(_) => {
            let _ = command.reply(&[], REFUSED);
        }
    }
}

pub fn handle_upload(
    instruction: Instruction,
    command: Command,
    home: &mut NbglHomeAndSettings,
    active: &mut Option<Upload>,
    #[cfg(feature = "zcash-transaction-fixture")]
    signing: &mut crate::ledger_zcash_fixture_sign::Session,
) {
    let upload = active.take();
    match (instruction, upload) {
        (Instruction::TestReviewStart, _) => start_upload(command, active),
        (Instruction::TestReviewChunk, Some(upload)) => upload_chunk(command, active, upload),
        (Instruction::TestReviewFinish, Some(upload)) => finish_upload(
            command,
            home,
            upload,
            #[cfg(feature = "zcash-transaction-fixture")]
            signing,
        ),
        (Instruction::TestReviewAbort, Some(upload)) if upload.matches(command.get_data()) => {
            let _ = command.reply(&[], StatusWords::Ok);
        }
        _ => {
            let _ = command.reply(&[], REFUSED);
        }
    }
}
