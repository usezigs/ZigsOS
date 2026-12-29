#![no_std]
#![no_main]

extern crate alloc;

#[cfg(not(ledger_device = "flex"))]
compile_error!("Zigs Test firmware targets Ledger Flex");

#[cfg(any(
    all(feature = "all-review-fixtures", feature = "zcash-transaction-fixture"),
    all(feature = "payment-signing", feature = "all-review-fixtures"),
    all(feature = "payment-signing", feature = "zcash-transaction-fixture")
))]
compile_error!("Select one Flex image profile");

#[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
mod curves;
#[cfg(all(
    feature = "zcash-review",
    feature = "solana-viewing",
    not(feature = "all-review-fixtures")
))]
mod ledger_attempt;
#[cfg(feature = "frost-reference")]
mod ledger_ceremony;
mod ledger_dkg_crypto;
mod ledger_pairing;
#[cfg(feature = "payment-signing")]
mod ledger_payment_sign;
mod ledger_public_crypto;
#[cfg(feature = "frost-reference")]
mod ledger_roster;
#[cfg(any(
    feature = "solana-public-review-fixture",
    feature = "payment-signing",
    all(
        feature = "solana-payment-review",
        any(not(feature = "zcash-review"), feature = "all-review-fixtures")
    )
))]
mod ledger_solana_amount;
#[cfg(any(
    feature = "payment-signing",
    all(
        feature = "solana-payment-review",
        any(not(feature = "zcash-review"), feature = "all-review-fixtures")
    )
))]
mod ledger_solana_private_review;
#[cfg(any(feature = "solana-public-review-fixture", feature = "payment-signing"))]
mod ledger_solana_public_review;
#[cfg(all(
    feature = "zcash-review",
    feature = "solana-viewing",
    not(any(
        feature = "all-review-fixtures",
        feature = "zcash-transaction-fixture",
        feature = "payment-signing"
    ))
))]
mod ledger_test_sign;
#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
mod ledger_test_store;
#[cfg(feature = "zcash-transaction-fixture")]
mod ledger_zcash_fixture_sign;
#[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
mod ledger_zcash_review;
#[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
mod storage;
#[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
mod vectors;

use ledger_device_sdk::io::{init_comm, ApduHeader, Command, Reply, StatusWords};
#[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
use ledger_device_sdk::nbgl::NbglChoice;
use ledger_device_sdk::nbgl::NbglHomeAndSettings;
#[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
use zigs_ledger::solana_private::program_address_probe;
use zigs_ledger::{Instruction, Refusal, APP_INFO, CLASS};

ledger_device_sdk::set_panic!(ledger_device_sdk::exiting_panic);
ledger_device_sdk::define_comm!(COMM);

struct LedgerInstruction(Instruction);

impl TryFrom<ApduHeader> for LedgerInstruction {
    type Error = Reply;

    fn try_from(header: ApduHeader) -> Result<Self, Self::Error> {
        Instruction::from_header(header.ins, header.p1, header.p2)
            .map(LedgerInstruction)
            .map_err(reply)
    }
}

fn reply(error: Refusal) -> Reply {
    Reply(error as u16)
}

#[derive(Default)]
struct AppState {
    pairing: Option<ledger_pairing::Pending>,
    #[cfg(feature = "frost-reference")]
    enrollment: Option<ledger_roster::Enrollment>,
    #[cfg(all(
        feature = "zcash-review",
        feature = "solana-viewing",
        not(any(
            feature = "all-review-fixtures",
            feature = "zcash-transaction-fixture",
            feature = "payment-signing"
        ))
    ))]
    signing: Option<ledger_test_sign::Active>,
    #[cfg(feature = "zcash-transaction-fixture")]
    zcash_signing: ledger_zcash_fixture_sign::Session,
    #[cfg(feature = "payment-signing")]
    payment_signing: ledger_payment_sign::Session,
    #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
    review_upload: Option<zigs_ledger::review_stream::Upload>,
}

// Keep the large reset temporary off the stack of a valid command.
#[inline(never)]
fn clear_state(state: &mut AppState) {
    *state = AppState::default();
}

fn handle(command: Command, home: &mut NbglHomeAndSettings, state: &mut AppState) {
    let LedgerInstruction(instruction) = match command.decode::<LedgerInstruction>() {
        Ok(decoded) => decoded,
        Err(status) => {
            clear_state(state);
            let _ = command.reply(&[], status);
            return;
        }
    };
    if let Err(error) = instruction.check_payload(command.get_data()) {
        clear_state(state);
        let _ = command.reply(&[], reply(error));
        return;
    }
    if instruction != Instruction::PairConfirm {
        state.pairing = None;
    }
    #[cfg(feature = "frost-reference")]
    if !matches!(
        instruction,
        Instruction::PairConfirm
            | Instruction::RosterStart
            | Instruction::RosterReview
            | Instruction::RosterVerify
            | Instruction::DkgBegin
            | Instruction::DkgBroadcast
            | Instruction::DkgRead
            | Instruction::DkgContribution
            | Instruction::DkgFinish
            | Instruction::ViewBegin
            | Instruction::ViewCommitment
            | Instruction::ViewRead
            | Instruction::ViewReveal
            | Instruction::ViewFinish
            | Instruction::ViewReceipts
            | Instruction::TestSave
    ) {
        state.enrollment = None;
    }
    #[cfg(all(
        feature = "zcash-review",
        feature = "solana-viewing",
        not(any(
            feature = "all-review-fixtures",
            feature = "zcash-transaction-fixture",
            feature = "payment-signing"
        ))
    ))]
    if instruction != Instruction::TestSignFinish {
        state.signing = None;
    }
    #[cfg(feature = "zcash-transaction-fixture")]
    if instruction != Instruction::TestZcashFixtureFinish {
        state.zcash_signing = None;
    }
    #[cfg(feature = "payment-signing")]
    if instruction != Instruction::PaymentFinish {
        state.payment_signing = None;
    }
    #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
    if !matches!(
        instruction,
        Instruction::TestReviewChunk | Instruction::TestReviewFinish | Instruction::TestReviewAbort
    ) {
        state.review_upload = None;
    }
    match instruction {
        #[cfg(all(
            feature = "zcash-review",
            feature = "solana-viewing",
            not(feature = "all-review-fixtures")
        ))]
        Instruction::TestSignStatus => ledger_attempt::status(command),
        #[cfg(all(
            feature = "zcash-review",
            feature = "solana-viewing",
            not(any(
                feature = "all-review-fixtures",
                feature = "zcash-transaction-fixture",
                feature = "payment-signing"
            ))
        ))]
        Instruction::TestSignBegin => ledger_test_sign::begin(command, home, &mut state.signing),
        #[cfg(all(
            feature = "zcash-review",
            feature = "solana-viewing",
            not(any(
                feature = "all-review-fixtures",
                feature = "zcash-transaction-fixture",
                feature = "payment-signing"
            ))
        ))]
        Instruction::TestSignFinish => ledger_test_sign::finish(command, &mut state.signing),
        #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
        Instruction::TestWalletProof => ledger_test_store::respond_with_proof(command),
        Instruction::PairPrepare => ledger_pairing::prepare(command, &mut state.pairing),
        Instruction::PairConfirm => {
            let confirmed = ledger_pairing::confirm(command, &mut state.pairing, home);
            #[cfg(feature = "frost-reference")]
            {
                state.enrollment = confirmed.map(ledger_roster::Enrollment::Paired);
            }
            #[cfg(not(feature = "frost-reference"))]
            drop(confirmed);
        }
        #[cfg(feature = "frost-reference")]
        Instruction::RosterStart
        | Instruction::RosterReview
        | Instruction::RosterVerify
        | Instruction::DkgBegin
        | Instruction::DkgBroadcast
        | Instruction::DkgRead
        | Instruction::DkgContribution
        | Instruction::DkgFinish
        | Instruction::ViewBegin
        | Instruction::ViewCommitment
        | Instruction::ViewRead
        | Instruction::ViewReveal
        | Instruction::ViewFinish
        | Instruction::ViewReceipts
        | Instruction::TestSave => {
            ledger_roster::Enrollment::handle(&mut state.enrollment, instruction, command, home);
        }
        #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
        Instruction::TestRead => match ledger_test_store::status() {
            ledger_test_store::Status::Empty => {
                let _ = command.reply(&[0], StatusWords::Ok);
            }
            ledger_test_store::Status::Present(summary) => {
                let mut bytes = [0; 33];
                bytes[0] = 1;
                bytes[1..].copy_from_slice(&summary);
                let _ = command.reply(&bytes, StatusWords::Ok);
            }
            ledger_test_store::Status::Unverified => {
                let _ = command.reply(&[], Reply(0x6982));
            }
        },
        #[cfg(all(
            feature = "frost-reference",
            not(all(feature = "zcash-review", feature = "solana-viewing"))
        ))]
        Instruction::TestRead => {
            let _ = command.reply(&[], reply(Refusal::UnsupportedInstruction));
        }
        #[cfg(all(
            feature = "solana-payment-review",
            not(feature = "payment-signing"),
            any(not(feature = "zcash-review"), feature = "all-review-fixtures")
        ))]
        Instruction::FixedPrivateReview => {
            ledger_solana_private_review::show_fixture(command, home)
        }
        #[cfg(feature = "solana-public-review-fixture")]
        Instruction::FixedPublicReview => ledger_solana_public_review::show_fixture(command, home),
        #[cfg(all(feature = "zcash-review-fixture", not(feature = "all-review-fixtures")))]
        Instruction::FixedZcashReview => ledger_zcash_review::show_fixture(command, home),
        #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
        Instruction::TestReviewStart
        | Instruction::TestReviewChunk
        | Instruction::TestReviewFinish
        | Instruction::TestReviewAbort => {
            if matches!(instruction, Instruction::TestReviewStart) {
                state.pairing = None;
                #[cfg(feature = "frost-reference")]
                {
                    state.enrollment = None;
                }
            }
            ledger_zcash_review::handle_upload(
                instruction,
                command,
                home,
                &mut state.review_upload,
                #[cfg(feature = "zcash-transaction-fixture")]
                &mut state.zcash_signing,
                #[cfg(feature = "payment-signing")]
                &mut state.payment_signing,
            )
        }
        #[cfg(feature = "zcash-transaction-fixture")]
        Instruction::TestZcashFixtureFinish => {
            ledger_zcash_fixture_sign::finish(command, &mut state.zcash_signing)
        }
        #[cfg(feature = "payment-signing")]
        Instruction::PaymentFinish => {
            ledger_payment_sign::finish(command, &mut state.payment_signing)
        }
        Instruction::AppInfo => {
            let _ = command.reply(&APP_INFO, StatusWords::Ok);
        }
        #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
        Instruction::StorageStatus => {
            let _ = command.reply(&storage::status(), StatusWords::Ok);
        }
        #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
        Instruction::FixedVectors | Instruction::AdvanceStorage => {
            run_probe(command, home, instruction)
        }
        #[cfg(all(
            feature = "frost-reference",
            not(all(feature = "zcash-review", feature = "solana-viewing"))
        ))]
        Instruction::FixedFrost => run_frost_probe(command, home),
    }
}

#[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
fn run_probe(command: Command, home: &mut NbglHomeAndSettings, instruction: Instruction) {
    let comm = command.into_comm();
    let (title, detail) = match instruction {
        Instruction::FixedVectors => ("Run Zigs device test?", "Uses fixed public test data."),
        Instruction::AdvanceStorage => {
            ("Write a test record?", "Changes a counter on this device.")
        }
        _ => return,
    };
    if !NbglChoice::new().show(comm, title, detail, "Run test", "Cancel") {
        let _ = comm.send(&[], StatusWords::UserCancelled);
    } else if instruction == Instruction::AdvanceStorage {
        match storage::advance() {
            Some(counter) => {
                let _ = comm.send(&counter, StatusWords::Ok);
            }
            None => {
                let _ = comm.send(&[], Reply(0x6f00));
            }
        }
    } else {
        let [pallas, ed25519] = curves::check();
        let _ = comm.send(
            &[
                pallas,
                ed25519,
                storage::check_entropy_source(),
                program_address_probe(&ledger_public_crypto::LedgerPublicCrypto) as u8,
            ],
            StatusWords::Ok,
        );
    }
    home.show_and_return();
}

#[cfg(all(
    feature = "frost-reference",
    not(all(feature = "zcash-review", feature = "solana-viewing"))
))]
fn run_frost_probe(command: Command, home: &mut NbglHomeAndSettings) {
    let comm = command.into_comm();
    if NbglChoice::new().show(
        comm,
        "Run multisig test?",
        "Uses temporary keys created for this test.",
        "Run test",
        "Cancel",
    ) {
        let result =
            zigs_ledger::frost_probe::fixed_frost_probe(ledger_device_sdk::random::LedgerRng);
        let _ = comm.send(&result, StatusWords::Ok);
    } else {
        let _ = comm.send(&[], StatusWords::UserCancelled);
    }
    home.show_and_return();
}

#[no_mangle]
extern "C" fn sample_main(_arg: u32) {
    let comm = init_comm(&COMM);
    comm.set_expected_cla(CLASS);
    let mut home = NbglHomeAndSettings::new()
        .app_name("Zigs Test")
        .tagline("Hardware compatibility");
    home.show_and_return();
    let mut state = AppState::default();
    loop {
        handle(comm.next_command(), &mut home, &mut state);
    }
}
