//! Secure Element storage for the reserved disposable test wallet only.

use ledger_device_sdk::{
    ecc::edwards::Ed25519,
    io::{Command, Reply, StatusWords},
    nvm::{AtomicStorage, SingleStorage},
};
use zeroize::Zeroizing;
use zigs_ledger::{
    roster::{Roster, ROSTER_SIZE},
    solana_private::PublicCrypto,
};

#[cfg(not(feature = "all-review-fixtures"))]
use zigs_ledger::dkg_box::Suite;

use crate::ledger_public_crypto::LedgerPublicCrypto;

const MAGIC: &[u8; 4] = b"ZGT1";
const ROSTER_OFFSET: usize = MAGIC.len();
const IDENTITY_OFFSET: usize = ROSTER_OFFSET + ROSTER_SIZE;
const ZCASH_OFFSET: usize = IDENTITY_OFFSET + 32;
const SOLANA_OFFSET: usize = ZCASH_OFFSET + CHAIN_BYTES;
const CHECKSUM_OFFSET: usize = SOLANA_OFFSET + CHAIN_BYTES;
const RECORD_BYTES: usize = CHECKSUM_OFFSET + 32;
const CHAIN_BYTES: usize = 96 + KEY_PACKAGE_BYTES;
pub const KEY_PACKAGE_BYTES: usize = 134;

ledger_device_sdk::nvm_data! {
    static mut TEST_WALLET: AtomicStorage<[u8; RECORD_BYTES]> =
        AtomicStorage::new(&[0; RECORD_BYTES]);
}

pub enum Status {
    Empty,
    Present([u8; 32]),
    Unverified,
}

#[cfg(not(feature = "all-review-fixtures"))]
pub struct SavedSigner {
    pub wallet_hash: [u8; 32],
    pub roster: [u8; ROSTER_SIZE],
    pub identity: Zeroizing<[u8; 32]>,
    pub key_package: Zeroizing<[u8; KEY_PACKAGE_BYTES]>,
    pub addresses_hash: [u8; 32],
    pub viewing_seed: Zeroizing<[u8; 32]>,
}

pub struct PreparedChain {
    pub public_package_hash: [u8; 32],
    pub address_hash: [u8; 32],
    pub key_package: Zeroizing<[u8; KEY_PACKAGE_BYTES]>,
    pub viewing_seed: Zeroizing<[u8; 32]>,
}

fn write_chain(output: &mut [u8], chain: &PreparedChain) {
    output[..32].copy_from_slice(&chain.public_package_hash);
    output[32..64].copy_from_slice(&chain.address_hash);
    output[64..96].copy_from_slice(chain.viewing_seed.as_ref());
    output[96..].copy_from_slice(chain.key_package.as_ref());
}

fn with_slot<T>(consume: impl FnOnce(&mut AtomicStorage<[u8; RECORD_BYTES]>) -> T) -> T {
    // The test app processes commands serially, and the borrowed slot never outlives this call.
    let slot = unsafe { &mut *core::ptr::addr_of_mut!(TEST_WALLET) };
    consume(slot.get_mut())
}

fn checksum(payload: &[u8]) -> Result<[u8; 32], ()> {
    LedgerPublicCrypto
        .sha256(&[b"Zigs_TestWalletRecord_v1\0", payload])
        .map_err(|_| ())
}

fn public_summary(record: &[u8; RECORD_BYTES]) -> Result<[u8; 32], ()> {
    if record.get(..MAGIC.len()) != Some(MAGIC.as_slice())
        || checksum(&record[..CHECKSUM_OFFSET])? != record[CHECKSUM_OFFSET..]
    {
        return Err(());
    }
    let roster = Roster::decode(&record[ROSTER_OFFSET..IDENTITY_OFFSET]).map_err(|_| ())?;
    if roster.wallet_id() != &[0x42; 10] {
        return Err(());
    }
    LedgerPublicCrypto
        .sha256(&[
            b"Zigs_TestWalletSummary_v1\0",
            roster.encoded(),
            &record[ZCASH_OFFSET..ZCASH_OFFSET + 64],
            &record[SOLANA_OFFSET..SOLANA_OFFSET + 64],
        ])
        .map_err(|_| ())
}

pub fn status() -> Status {
    with_slot(|slot| {
        let record = slot.get_or_init(&[0; RECORD_BYTES]);
        if record.iter().all(|byte| *byte == 0) {
            return Status::Empty;
        }
        public_summary(record).map_or(Status::Unverified, Status::Present)
    })
}

const PROOF_DOMAIN: &[u8] = b"Zigs_TestWalletReadback_v1\0";

#[inline(never)]
fn prove_saved_wallet(challenge: [u8; 32]) -> Result<[u8; 96], ()> {
    if challenge == [0; 32] {
        return Err(());
    }
    with_slot(|slot| {
        let record = slot.get_or_init(&[0; RECORD_BYTES]);
        let hash = public_summary(record)?;
        let identity = Ed25519::from(&record[IDENTITY_OFFSET..ZCASH_OFFSET]);
        let mut message = [0; PROOF_DOMAIN.len() + 64];
        message[..PROOF_DOMAIN.len()].copy_from_slice(PROOF_DOMAIN);
        let scope = &mut message[PROOF_DOMAIN.len()..];
        scope[..32].copy_from_slice(&hash);
        scope[32..].copy_from_slice(&challenge);
        let (signature, length) = identity.sign(&message).map_err(|_| ())?;
        if length != 64 {
            return Err(());
        }
        let mut result = [0; 96];
        result[..32].copy_from_slice(&hash);
        result[32..].copy_from_slice(&signature);
        Ok(result)
    })
}

/// Prove the saved public record to a fresh challenge from the phone.
pub fn respond_with_proof(command: Command) {
    let proof = command
        .get_data()
        .try_into()
        .map_err(|_| ())
        .and_then(prove_saved_wallet);
    match proof {
        Ok(proof) => {
            let _ = command.reply(&proof, StatusWords::Ok);
        }
        Err(()) => {
            let _ = command.reply(&[], Reply(0x6982));
        }
    }
}

#[cfg(not(feature = "all-review-fixtures"))]
pub fn signing_wallet(suite: Suite) -> Result<SavedSigner, ()> {
    with_slot(|slot| {
        let record = slot.get_or_init(&[0; RECORD_BYTES]);
        let wallet_hash = public_summary(record)?;
        let offset = match suite {
            Suite::Zcash => ZCASH_OFFSET,
            Suite::Solana => SOLANA_OFFSET,
        };
        Ok(SavedSigner {
            wallet_hash,
            roster: record[ROSTER_OFFSET..IDENTITY_OFFSET]
                .try_into()
                .map_err(|_| ())?,
            identity: Zeroizing::new(
                record[IDENTITY_OFFSET..ZCASH_OFFSET]
                    .try_into()
                    .map_err(|_| ())?,
            ),
            key_package: Zeroizing::new(
                record[offset + 96..offset + CHAIN_BYTES]
                    .try_into()
                    .map_err(|_| ())?,
            ),
            addresses_hash: record[offset + 32..offset + 64]
                .try_into()
                .map_err(|_| ())?,
            viewing_seed: Zeroizing::new(
                record[offset + 64..offset + 96]
                    .try_into()
                    .map_err(|_| ())?,
            ),
        })
    })
}

/// The caller checks all six receipts and asks the user to save the reserved test wallet.
pub fn save(
    roster: &[u8; ROSTER_SIZE],
    identity: &[u8; 32],
    zcash: PreparedChain,
    solana: PreparedChain,
) -> Result<[u8; 32], ()> {
    let mut record = Zeroizing::new([0; RECORD_BYTES]);
    record[..MAGIC.len()].copy_from_slice(MAGIC);
    record[ROSTER_OFFSET..IDENTITY_OFFSET].copy_from_slice(roster);
    record[IDENTITY_OFFSET..ZCASH_OFFSET].copy_from_slice(identity);
    write_chain(&mut record[ZCASH_OFFSET..SOLANA_OFFSET], &zcash);
    write_chain(&mut record[SOLANA_OFFSET..CHECKSUM_OFFSET], &solana);
    let digest = checksum(&record[..CHECKSUM_OFFSET])?;
    record[CHECKSUM_OFFSET..].copy_from_slice(&digest);
    let expected = public_summary(&record)?;
    with_slot(|slot| {
        let previous = slot.get_or_init(&[0; RECORD_BYTES]);
        if previous.iter().any(|byte| *byte != 0) {
            return Err(());
        }
        slot.update(&record);
        // Read back the entire record before acknowledging the durable result.
        if slot.get_ref() != &*record {
            return Err(());
        }
        Ok(expected)
    })
}
