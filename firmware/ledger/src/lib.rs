#![no_std]

pub mod attempt;
pub mod proposal;
pub mod roster;
pub mod solana_private;
pub mod solana_public;
#[cfg(feature = "zcash-review")]
pub mod zcash_review;

#[allow(dead_code)]
#[path = "../../../wasm-sol/src/bytes.rs"]
mod bytes;
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/consts.rs"]
mod consts;
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/rule.rs"]
mod rule;
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/transact.rs"]
mod transact;
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/v1.rs"]
mod v1;

#[cfg(test)]
mod vectors;

pub const CLASS: u8 = 0xe7;
pub const APP_INFO: [u8; 12] = [b'Z', b'I', b'G', b'S', 1, 1, 0, 2, 0, 1, 0, 0];

#[derive(Debug, PartialEq, Eq)]
pub enum Instruction {
    AppInfo,
    FixedVectors,
    StorageStatus,
    AdvanceStorage,
}

#[derive(Debug, PartialEq, Eq)]
#[repr(u16)]
pub enum Refusal {
    UnsupportedInstruction = 0x6d00,
    WrongParameter = 0x6a86,
    WrongLength = 0x6700,
}

impl Instruction {
    pub fn from_header(ins: u8, p1: u8, p2: u8) -> Result<Self, Refusal> {
        match (ins, p1, p2) {
            (1, 0, 0) => Ok(Self::AppInfo),
            (2, 0, 0) => Ok(Self::FixedVectors),
            (3, 0, 0) => Ok(Self::StorageStatus),
            (4, 0, 0) => Ok(Self::AdvanceStorage),
            (1..=4, _, _) => Err(Refusal::WrongParameter),
            _ => Err(Refusal::UnsupportedInstruction),
        }
    }

    pub fn check_payload(&self, payload: &[u8]) -> Result<(), Refusal> {
        if payload.is_empty() {
            Ok(())
        } else {
            Err(Refusal::WrongLength)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_explicit_probe_commands_are_accepted() {
        assert_eq!(Instruction::from_header(1, 0, 0), Ok(Instruction::AppInfo));
        assert_eq!(
            Instruction::from_header(2, 0, 0),
            Ok(Instruction::FixedVectors)
        );
        assert_eq!(
            Instruction::from_header(2, 1, 0),
            Err(Refusal::WrongParameter)
        );
        assert_eq!(
            Instruction::from_header(5, 0, 0),
            Err(Refusal::UnsupportedInstruction)
        );
        assert_eq!(
            Instruction::FixedVectors.check_payload(&[1]),
            Err(Refusal::WrongLength)
        );
    }

    #[test]
    fn probe_firmware_does_not_claim_signing_capabilities() {
        assert_eq!(&APP_INFO[..6], b"ZIGS\x01\x01");
        assert_eq!(&APP_INFO[6..9], &[0, 2, 0]);
        assert_eq!(env!("CARGO_PKG_VERSION"), "0.2.0");
        assert_eq!(&APP_INFO[9..], &[1, 0, 0]);
    }
}
