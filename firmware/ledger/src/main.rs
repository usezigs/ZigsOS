#![no_std]
#![no_main]

extern crate alloc;

#[cfg(not(ledger_device = "flex"))]
compile_error!("Zigs Test firmware targets Ledger Flex");

mod curves;
#[cfg(feature = "frost-reference")]
mod ledger_ceremony;
mod ledger_dkg_crypto;
mod ledger_pairing;
mod ledger_public_crypto;
#[cfg(feature = "frost-reference")]
mod ledger_roster;
mod storage;
mod vectors;

use ledger_device_sdk::io::{init_comm, ApduHeader, Command, Reply, StatusWords};
use ledger_device_sdk::nbgl::{NbglChoice, NbglHomeAndSettings};
use zigs_ledger::{solana_private::program_address_probe, Instruction, Refusal, APP_INFO, CLASS};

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
}

fn handle(command: Command, home: &mut NbglHomeAndSettings, state: &mut AppState) {
    let LedgerInstruction(instruction) = match command.decode::<LedgerInstruction>() {
        Ok(decoded) => decoded,
        Err(status) => {
            *state = AppState::default();
            let _ = command.reply(&[], status);
            return;
        }
    };
    if let Err(error) = instruction.check_payload(command.get_data()) {
        *state = AppState::default();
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
    ) {
        state.enrollment = None;
    }
    match instruction {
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
        | Instruction::ViewFinish => {
            ledger_roster::Enrollment::handle(&mut state.enrollment, instruction, command, home);
        }
        Instruction::AppInfo => {
            let _ = command.reply(&APP_INFO, StatusWords::Ok);
        }
        Instruction::StorageStatus => {
            let _ = command.reply(&storage::status(), StatusWords::Ok);
        }
        Instruction::FixedVectors | Instruction::AdvanceStorage => {
            run_probe(command, home, instruction)
        }
        #[cfg(feature = "frost-reference")]
        Instruction::FixedFrost => run_frost_probe(command, home),
    }
}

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

#[cfg(feature = "frost-reference")]
fn run_frost_probe(command: Command, home: &mut NbglHomeAndSettings) {
    let comm = command.into_comm();
    if NbglChoice::new().show(
        comm,
        "Run multisig test?",
        "Uses temporary keys created for this test.",
        "Run test",
        "Cancel",
    ) {
        let rng = ledger_device_sdk::random::LedgerRng;
        let viewing = zigs_ledger::viewing_seed::fixed_viewing_vector(
            &ledger_dkg_crypto::LedgerViewingCrypto,
        );
        #[cfg(feature = "zcash-review")]
        let viewing = viewing && zigs_ledger::zcash_review::fixed_receive_vector();
        #[cfg(feature = "solana-viewing")]
        let viewing = viewing
            && zigs_ledger::solana_receiving::fixed_receive_vector(
                &ledger_public_crypto::LedgerPublicCrypto,
            );
        let result = if viewing {
            zigs_ledger::frost_probe::fixed_frost_probe(rng)
        } else {
            [0; 2]
        };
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
