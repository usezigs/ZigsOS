#![no_std]

#[cfg(feature = "solana-payment-review")]
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/address.rs"]
mod address;
pub mod attempt;
pub mod chain_receipt;
pub mod dkg_box;
pub mod dkg_records;
#[cfg(feature = "frost-reference")]
pub mod frost_dkg;
#[cfg(feature = "frost-reference")]
pub mod frost_probe;
#[cfg(feature = "frost-reference")]
pub mod frost_signing;
#[cfg(feature = "solana-payment-review")]
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/hashes.rs"]
mod hashes;
pub mod pairing;
#[cfg(feature = "payment-signing")]
pub mod payment_wire;
pub mod proposal;
#[cfg(feature = "solana-viewing")]
#[path = "../../../wasm-sol/src/receiving_wire.rs"]
mod receiving_wire;
#[cfg(feature = "review-stream")]
pub mod review_stream;
pub mod roster;
pub mod roster_consent;
pub mod solana_private;
#[cfg(feature = "solana-payment-review")]
pub mod solana_private_statement;
#[cfg(all(feature = "solana-payment-review", not(feature = "payment-signing")))]
pub mod solana_private_vector;
pub mod solana_public;
#[cfg(feature = "solana-viewing")]
pub mod solana_receiving;
#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
pub mod test_signing;
#[cfg(feature = "solana-payment-review")]
#[allow(dead_code)]
#[path = "../../../wasm-sol/src/viewing.rs"]
mod viewing;
#[cfg(feature = "frost-reference")]
pub mod viewing_seed;
#[cfg(all(test, feature = "zcash-review-fixture"))]
mod zcash_fixture_builder;
#[cfg(feature = "zcash-review")]
pub mod zcash_review;
#[cfg(feature = "zcash-compact-review")]
pub mod zcash_review_compact;
#[cfg(feature = "zcash-review-fixture")]
pub mod zcash_review_vector;
#[cfg(any(
    feature = "zcash-transaction-fixture",
    all(test, feature = "zcash-review-fixture")
))]
pub mod zcash_synthetic;

#[cfg(feature = "zcash-review")]
#[path = "../../../wasm/src/zip2005.rs"]
mod zip2005;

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
pub const ROSTER_PREFIX_BYTES: usize = 224;
const PROTOCOL_MINOR: u8 = if cfg!(feature = "payment-signing") {
    11
} else if cfg!(feature = "zcash-transaction-fixture") {
    10
} else if cfg!(all(feature = "zcash-review", feature = "solana-viewing")) {
    9
} else if cfg!(feature = "frost-reference") {
    5
} else {
    2
};
const CAPABILITIES_LO: u8 = if cfg!(feature = "payment-signing") {
    0x07
} else {
    0x00
};
pub const APP_INFO: [u8; 12] = [
    b'Z',
    b'I',
    b'G',
    b'S',
    1,
    PROTOCOL_MINOR,
    0,
    9,
    0,
    1,
    0,
    CAPABILITIES_LO,
];

#[derive(Debug, PartialEq, Eq)]
pub enum Instruction {
    AppInfo,
    #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
    FixedVectors,
    #[cfg(all(
        feature = "solana-payment-review",
        not(feature = "payment-signing"),
        any(not(feature = "zcash-review"), feature = "all-review-fixtures")
    ))]
    FixedPrivateReview,
    #[cfg(feature = "solana-public-review-fixture")]
    FixedPublicReview,
    #[cfg(all(feature = "zcash-review-fixture", not(feature = "all-review-fixtures")))]
    FixedZcashReview,
    #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
    TestReviewStart,
    #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
    TestReviewChunk,
    #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
    TestReviewFinish,
    #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
    TestReviewAbort,
    #[cfg(feature = "zcash-transaction-fixture")]
    TestZcashFixtureFinish,
    #[cfg(feature = "payment-signing")]
    PaymentFinish,
    #[cfg(all(
        feature = "frost-reference",
        not(all(feature = "zcash-review", feature = "solana-viewing"))
    ))]
    FixedFrost,
    #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
    StorageStatus,
    #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
    AdvanceStorage,
    PairPrepare,
    PairConfirm,
    #[cfg(feature = "frost-reference")]
    RosterStart,
    #[cfg(feature = "frost-reference")]
    RosterReview,
    #[cfg(feature = "frost-reference")]
    RosterVerify,
    #[cfg(feature = "frost-reference")]
    DkgBegin,
    #[cfg(feature = "frost-reference")]
    DkgBroadcast,
    #[cfg(feature = "frost-reference")]
    DkgRead,
    #[cfg(feature = "frost-reference")]
    DkgContribution,
    #[cfg(feature = "frost-reference")]
    DkgFinish,
    #[cfg(feature = "frost-reference")]
    ViewBegin,
    #[cfg(feature = "frost-reference")]
    ViewCommitment,
    #[cfg(feature = "frost-reference")]
    ViewRead,
    #[cfg(feature = "frost-reference")]
    ViewReveal,
    #[cfg(feature = "frost-reference")]
    ViewFinish,
    #[cfg(feature = "frost-reference")]
    ViewReceipts,
    #[cfg(feature = "frost-reference")]
    TestSave,
    #[cfg(feature = "frost-reference")]
    TestRead,
    #[cfg(all(
        feature = "zcash-review",
        feature = "solana-viewing",
        not(feature = "all-review-fixtures")
    ))]
    TestSignStatus,
    #[cfg(all(
        feature = "zcash-review",
        feature = "solana-viewing",
        not(any(
            feature = "all-review-fixtures",
            feature = "zcash-transaction-fixture",
            feature = "payment-signing"
        ))
    ))]
    TestSignBegin,
    #[cfg(all(
        feature = "zcash-review",
        feature = "solana-viewing",
        not(any(
            feature = "all-review-fixtures",
            feature = "zcash-transaction-fixture",
            feature = "payment-signing"
        ))
    ))]
    TestSignFinish,
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    TestWalletProof,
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
            #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
            (2, 0, 0) => Ok(Self::FixedVectors),
            #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
            (3, 0, 0) => Ok(Self::StorageStatus),
            #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
            (4, 0, 0) => Ok(Self::AdvanceStorage),
            #[cfg(all(
                feature = "solana-payment-review",
                not(feature = "payment-signing"),
                any(not(feature = "zcash-review"), feature = "all-review-fixtures")
            ))]
            (8, 0, 0) => Ok(Self::FixedPrivateReview),
            #[cfg(all(
                feature = "solana-payment-review",
                not(feature = "payment-signing"),
                any(not(feature = "zcash-review"), feature = "all-review-fixtures")
            ))]
            (8, _, _) => Err(Refusal::WrongParameter),
            #[cfg(all(feature = "zcash-review-fixture", not(feature = "all-review-fixtures")))]
            (9, 0, 0) => Ok(Self::FixedZcashReview),
            #[cfg(all(feature = "zcash-review-fixture", not(feature = "all-review-fixtures")))]
            (9, _, _) => Err(Refusal::WrongParameter),
            #[cfg(feature = "solana-public-review-fixture")]
            (0x0a, 0, 0) => Ok(Self::FixedPublicReview),
            #[cfg(feature = "solana-public-review-fixture")]
            (0x0a, _, _) => Err(Refusal::WrongParameter),
            #[cfg(all(
                feature = "frost-reference",
                not(all(feature = "zcash-review", feature = "solana-viewing"))
            ))]
            (5, 0, 0) => Ok(Self::FixedFrost),
            #[cfg(all(
                feature = "frost-reference",
                not(all(feature = "zcash-review", feature = "solana-viewing"))
            ))]
            (5, _, _) => Err(Refusal::WrongParameter),
            (0x10, 0, 0) => Ok(Self::PairPrepare),
            (0x11, 0, 0) => Ok(Self::PairConfirm),
            #[cfg(feature = "frost-reference")]
            (0x20, 0, 0) => Ok(Self::RosterStart),
            #[cfg(feature = "frost-reference")]
            (0x21, 0, 0) => Ok(Self::RosterReview),
            #[cfg(feature = "frost-reference")]
            (0x22, 0, 0) => Ok(Self::RosterVerify),
            #[cfg(feature = "frost-reference")]
            (0x23, 0, 0) => Ok(Self::DkgBegin),
            #[cfg(feature = "frost-reference")]
            (0x24, 0, 0) => Ok(Self::DkgBroadcast),
            #[cfg(feature = "frost-reference")]
            (0x25, 0, 0) => Ok(Self::DkgRead),
            #[cfg(feature = "frost-reference")]
            (0x26, 0, 0) => Ok(Self::DkgContribution),
            #[cfg(feature = "frost-reference")]
            (0x27, 0, 0) => Ok(Self::DkgFinish),
            #[cfg(feature = "frost-reference")]
            (0x28, 0, 0) => Ok(Self::ViewBegin),
            #[cfg(feature = "frost-reference")]
            (0x29, 0, 0) => Ok(Self::ViewCommitment),
            #[cfg(feature = "frost-reference")]
            (0x2a, 0, 0) => Ok(Self::ViewRead),
            #[cfg(feature = "frost-reference")]
            (0x2b, 0, 0) => Ok(Self::ViewReveal),
            #[cfg(feature = "frost-reference")]
            (0x2c, 0, 0) => Ok(Self::ViewFinish),
            #[cfg(feature = "frost-reference")]
            (0x2d, 0, 0) => Ok(Self::ViewReceipts),
            #[cfg(feature = "frost-reference")]
            (0x2e, 0, 0) => Ok(Self::TestSave),
            #[cfg(feature = "frost-reference")]
            (0x2f, 0, 0) => Ok(Self::TestRead),
            #[cfg(feature = "frost-reference")]
            (0x20..=0x2f, _, _) => Err(Refusal::WrongParameter),
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(feature = "all-review-fixtures")
            ))]
            (0x30, 0, 0) => Ok(Self::TestSignStatus),
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(any(
                    feature = "all-review-fixtures",
                    feature = "zcash-transaction-fixture",
                    feature = "payment-signing"
                ))
            ))]
            (0x31, 0, 0) => Ok(Self::TestSignBegin),
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(any(
                    feature = "all-review-fixtures",
                    feature = "zcash-transaction-fixture",
                    feature = "payment-signing"
                ))
            ))]
            (0x32, 0, 0) => Ok(Self::TestSignFinish),
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (0x33, 0, 0) => Ok(Self::TestWalletProof),
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(any(
                    feature = "all-review-fixtures",
                    feature = "zcash-transaction-fixture",
                    feature = "payment-signing"
                ))
            ))]
            (0x31..=0x32, _, _) => Err(Refusal::WrongParameter),
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(feature = "all-review-fixtures")
            ))]
            (0x30, _, _) => Err(Refusal::WrongParameter),
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (0x33, _, _) => Err(Refusal::WrongParameter),
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            (0x40, 0, 0) => Ok(Self::TestReviewStart),
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            (0x41, 0, 0) => Ok(Self::TestReviewChunk),
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            (0x42, 0, 0) => Ok(Self::TestReviewFinish),
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            (0x43, 0, 0) => Ok(Self::TestReviewAbort),
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            (0x40..=0x43, _, _) => Err(Refusal::WrongParameter),
            #[cfg(feature = "zcash-transaction-fixture")]
            (0x44, 0, 0) => Ok(Self::TestZcashFixtureFinish),
            #[cfg(feature = "zcash-transaction-fixture")]
            (0x44, _, _) => Err(Refusal::WrongParameter),
            #[cfg(feature = "payment-signing")]
            (0x44, 0, 0) => Ok(Self::PaymentFinish),
            #[cfg(feature = "payment-signing")]
            (0x44, _, _) => Err(Refusal::WrongParameter),
            #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
            (2..=4, _, _) => Err(Refusal::WrongParameter),
            (1 | 0x10 | 0x11, _, _) => Err(Refusal::WrongParameter),
            _ => Err(Refusal::UnsupportedInstruction),
        }
    }

    pub fn check_payload(&self, payload: &[u8]) -> Result<(), Refusal> {
        #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
        if self == &Self::TestReviewChunk {
            return if (review_stream::CHUNK_PREFIX + 1..=255).contains(&payload.len()) {
                Ok(())
            } else {
                Err(Refusal::WrongLength)
            };
        }
        #[cfg(feature = "payment-signing")]
        if self == &Self::PaymentFinish {
            return if (test_signing::FINISH_BYTES..=255).contains(&payload.len()) {
                Ok(())
            } else {
                Err(Refusal::WrongLength)
            };
        }
        let expected = match self {
            #[cfg(feature = "solana-public-review-fixture")]
            Self::FixedPublicReview => 1,
            Self::PairPrepare => pairing::REQUEST_SIZE,
            Self::PairConfirm => 32,
            #[cfg(feature = "frost-reference")]
            Self::RosterStart => ROSTER_PREFIX_BYTES,
            #[cfg(feature = "frost-reference")]
            Self::RosterReview => roster::ROSTER_SIZE - ROSTER_PREFIX_BYTES,
            #[cfg(feature = "frost-reference")]
            Self::RosterVerify => 3 * 64,
            #[cfg(feature = "frost-reference")]
            Self::DkgBegin | Self::DkgRead => 1,
            #[cfg(feature = "frost-reference")]
            Self::DkgBroadcast => 1 + dkg_records::ROUND_ONE_BYTES + 64,
            #[cfg(feature = "frost-reference")]
            Self::DkgContribution => 1 + dkg_records::ROUND_TWO_BYTES + 64,
            #[cfg(feature = "frost-reference")]
            Self::ViewCommitment => 1 + dkg_records::VIEW_COMMITMENT_BYTES + 64,
            #[cfg(feature = "frost-reference")]
            Self::ViewRead => 1,
            #[cfg(feature = "frost-reference")]
            Self::ViewReveal => 1 + dkg_records::VIEW_REVEAL_BYTES + 64,
            #[cfg(feature = "frost-reference")]
            Self::ViewReceipts => 3 * 64,
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(feature = "all-review-fixtures")
            ))]
            Self::TestSignStatus => 1,
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(any(
                    feature = "all-review-fixtures",
                    feature = "zcash-transaction-fixture",
                    feature = "payment-signing"
                ))
            ))]
            Self::TestSignBegin => test_signing::BEGIN_BYTES,
            #[cfg(all(
                feature = "zcash-review",
                feature = "solana-viewing",
                not(any(
                    feature = "all-review-fixtures",
                    feature = "zcash-transaction-fixture",
                    feature = "payment-signing"
                ))
            ))]
            Self::TestSignFinish => test_signing::FINISH_BYTES,
            #[cfg(feature = "zcash-transaction-fixture")]
            Self::TestZcashFixtureFinish => test_signing::FINISH_BYTES,
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            Self::TestWalletProof => 32,
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            Self::TestReviewStart => review_stream::HEADER_BYTES,
            #[cfg(any(feature = "zcash-review-fixture", feature = "payment-signing"))]
            Self::TestReviewFinish | Self::TestReviewAbort => review_stream::ID_BYTES,
            _ => 0,
        };
        if payload.len() == expected {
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
        #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
        assert_eq!(
            Instruction::from_header(2, 0, 0),
            Ok(Instruction::FixedVectors)
        );
        #[cfg(not(any(feature = "all-review-fixtures", feature = "payment-signing")))]
        assert_eq!(
            Instruction::from_header(2, 1, 0),
            Err(Refusal::WrongParameter)
        );
        assert_eq!(
            Instruction::from_header(6, 0, 0),
            Err(Refusal::UnsupportedInstruction)
        );
        #[cfg(all(
            feature = "frost-reference",
            not(all(feature = "zcash-review", feature = "solana-viewing"))
        ))]
        {
            assert_eq!(
                Instruction::from_header(5, 0, 0),
                Ok(Instruction::FixedFrost)
            );
            assert_eq!(
                Instruction::FixedFrost.check_payload(&[1]),
                Err(Refusal::WrongLength)
            );
        }
        assert_eq!(
            Instruction::AppInfo.check_payload(&[1]),
            Err(Refusal::WrongLength)
        );
    }

    #[test]
    fn probe_firmware_does_not_claim_signing_capabilities() {
        assert_eq!(&APP_INFO[..5], b"ZIGS\x01");
        assert_eq!(APP_INFO[5], PROTOCOL_MINOR);
        assert_eq!(&APP_INFO[6..9], &[0, 9, 0]);
        assert_eq!(env!("CARGO_PKG_VERSION"), "0.9.0");
        assert_eq!(&APP_INFO[9..], &[1, 0, CAPABILITIES_LO]);
    }
}
