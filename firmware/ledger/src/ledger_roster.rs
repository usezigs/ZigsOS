use alloc::boxed::Box;
use ed25519_dalek::{Signature, VerifyingKey};
use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
};
use zigs_ledger::{
    dkg_records::VerifyIdentity,
    roster::{Roster, ROSTER_SIZE},
    roster_consent::{self, PairedSeat},
    solana_private::PublicCrypto,
    Instruction, ROSTER_PREFIX_BYTES,
};

use crate::{
    ledger_ceremony::TestCeremony,
    ledger_pairing::{self, Pending},
    ledger_public_crypto::LedgerPublicCrypto,
};

const BAD_STATE: Reply = Reply(0x6982);
const BAD_DATA: Reply = Reply(0x6a80);
const FAILED: Reply = Reply(0x6f00);

pub enum Enrollment {
    Paired(Pending),
    Receiving(Pending, [u8; ROSTER_PREFIX_BYTES]),
    Consented(Pending, [u8; ROSTER_SIZE], [u8; 32]),
    Dkg(Box<TestCeremony>),
}

impl Enrollment {
    #[inline(never)]
    pub fn handle(
        active: &mut Option<Self>,
        instruction: Instruction,
        command: Command,
        home: &mut NbglHomeAndSettings,
    ) {
        match (instruction, active.take()) {
            (Instruction::RosterStart, Some(Self::Paired(candidate))) => {
                let Ok(part) = command.get_data().try_into() else {
                    let _ = command.reply(&[], BAD_DATA);
                    return;
                };
                if command.reply(&[], StatusWords::Ok).is_ok() {
                    *active = Some(Self::Receiving(candidate, part));
                }
            }
            (Instruction::RosterReview, Some(Self::Receiving(candidate, part))) => {
                *active = Self::review(candidate, part, command, home);
            }
            (Instruction::RosterVerify, Some(Self::Consented(candidate, bytes, hash))) => {
                *active = Self::verify(candidate, bytes, hash, command);
            }
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::TestSave, Some(Self::Dkg(ceremony))) => ceremony.save(command, home),
            (operation, Some(Self::Dkg(mut ceremony))) => {
                match ceremony.handle(operation, command.get_data()) {
                    Ok(response) => {
                        if command.reply(&response, StatusWords::Ok).is_ok() && !ceremony.complete()
                        {
                            *active = Some(Self::Dkg(ceremony));
                        }
                    }
                    Err(()) => {
                        let _ = command.reply(&[], BAD_DATA);
                    }
                }
            }
            _ => {
                let _ = command.reply(&[], BAD_STATE);
            }
        }
    }

    #[inline(never)]
    fn review(
        candidate: Pending,
        prefix: [u8; ROSTER_PREFIX_BYTES],
        command: Command,
        home: &mut NbglHomeAndSettings,
    ) -> Option<Self> {
        let mut bytes = [0; ROSTER_SIZE];
        bytes[..ROSTER_PREFIX_BYTES].copy_from_slice(&prefix);
        bytes[ROSTER_PREFIX_BYTES..].copy_from_slice(command.get_data());
        let Ok(hash) = roster_hash(&candidate, &bytes) else {
            let _ = command.reply(&[], BAD_DATA);
            return None;
        };

        let comm = command.into_comm();
        let code = ledger_pairing::fingerprint(&hash);
        let accepted = NbglReview::new()
            .titles(
                "Check the roster",
                "Match the roster code on desktop and phone to confirm all three devices.",
                "Confirm 3 devices",
            )
            .show(
                comm,
                &[
                    Field {
                        name: "Signing rule",
                        value: "Any 2 of 3 devices",
                    },
                    Field {
                        name: "Networks",
                        value: "Zcash Testnet / Solana Devnet",
                    },
                    Field {
                        name: "Roster code",
                        value: &code,
                    },
                ],
            );
        let next = if accepted {
            match candidate.consent(&hash) {
                Ok(signature) if comm.send(&signature, StatusWords::Ok).is_ok() => {
                    Some(Self::Consented(candidate, bytes, hash))
                }
                Ok(_) => None,
                Err(()) => {
                    let _ = comm.send(&[], FAILED);
                    None
                }
            }
        } else {
            let _ = comm.send(&[], StatusWords::UserCancelled);
            None
        };
        home.show_and_return();
        next
    }

    #[inline(never)]
    fn verify(
        candidate: Pending,
        bytes: [u8; ROSTER_SIZE],
        hash: [u8; 32],
        command: Command,
    ) -> Option<Self> {
        let Ok(roster) = Roster::decode(&bytes) else {
            let _ = command.reply(&[], BAD_DATA);
            return None;
        };
        let mut signatures = [[0; 64]; 3];
        for (signature, received) in signatures
            .iter_mut()
            .zip(command.get_data().chunks_exact(64))
        {
            signature.copy_from_slice(received);
        }
        if roster_consent::verify_all(&roster, &hash, &signatures, &TestIdentityVerifier).is_err() {
            let _ = command.reply(&[], BAD_DATA);
            return None;
        }
        command.reply(&hash, StatusWords::Ok).ok()?;
        TestCeremony::new(candidate, bytes, hash)
            .ok()
            .map(Box::new)
            .map(Self::Dkg)
    }
}

fn roster_hash(candidate: &Pending, bytes: &[u8]) -> Result<[u8; 32], ()> {
    let roster = Roster::decode(bytes).map_err(|_| ())?;
    let [identity, zcash_box, solana_box] = &candidate.public_keys;
    let paired = PairedSeat {
        wallet_id: candidate.request.wallet_id(),
        seat: candidate.request.seat(),
        identity,
        zcash_box,
        solana_box,
    };
    roster_consent::require_paired_seat(&roster, &paired).map_err(|_| ())?;
    LedgerPublicCrypto.sha256(&[bytes]).map_err(|_| ())
}

/// Reference verification of public identity signatures in Zigs Test.
pub(crate) struct TestIdentityVerifier;

impl VerifyIdentity for TestIdentityVerifier {
    fn verify(&self, identity: &[u8], message: &[u8], signature: &[u8; 64]) -> bool {
        let Ok(key_bytes) = identity.try_into() else {
            return false;
        };
        VerifyingKey::from_bytes(key_bytes).is_ok_and(|key| {
            key.verify_strict(message, &Signature::from_bytes(signature))
                .is_ok()
        })
    }
}
