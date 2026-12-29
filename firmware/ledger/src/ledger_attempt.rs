//! Durable nonce tickets for the two chains of the saved disposable test wallet.

use ledger_device_sdk::{
    io::{Command, Reply, StatusWords},
    nvm::{AtomicStorage, SingleStorage},
};
use zigs_ledger::{
    attempt::{Attempt, AttemptError, Journal, Record, JOURNAL_SIZE},
    dkg_box::Suite,
    solana_private::PublicCrypto,
};

use crate::{
    ledger_public_crypto::LedgerPublicCrypto,
    ledger_test_store::{self, Status},
};

const DIGEST_OFFSET: usize = JOURNAL_SIZE;
const NVM_SIZE: usize = DIGEST_OFFSET + 32;

const COUNTER_OFFSET: usize = NVM_SIZE * 2;
const STORAGE_BYTES: usize = COUNTER_OFFSET + 8;
type Store = AtomicStorage<[u8; STORAGE_BYTES]>;

ledger_device_sdk::nvm_data! {
    static mut TEST_STATE: AtomicStorage<[u8; STORAGE_BYTES]> =
        AtomicStorage::new(&[0; STORAGE_BYTES]);
}

fn with_state<T>(action: impl FnOnce(&mut Store) -> T) -> T {
    // The command loop is serial, and no borrowed NVM value escapes this call.
    let slot = unsafe { &mut *core::ptr::addr_of_mut!(TEST_STATE) };
    action(slot.get_mut())
}

fn read(slot: &mut Store) -> [u8; STORAGE_BYTES] {
    *slot.get_or_init(&[0; STORAGE_BYTES])
}

#[inline(never)]
fn persist(slot: &mut Store, bytes: &[u8; STORAGE_BYTES]) -> Result<(), AttemptError> {
    slot.update(bytes);
    if slot.get_ref() == bytes {
        Ok(())
    } else {
        Err(AttemptError::Storage)
    }
}

#[cfg(not(feature = "payment-signing"))]
pub fn counter() -> [u8; 8] {
    with_state(|slot| read(slot)[COUNTER_OFFSET..].try_into().unwrap())
}

#[cfg(not(feature = "payment-signing"))]
pub fn advance_counter() -> Option<[u8; 8]> {
    with_state(|slot| {
        let mut bytes = read(slot);
        let old = u64::from_be_bytes(bytes[COUNTER_OFFSET..].try_into().unwrap());
        let next = old.checked_add(1)?.to_be_bytes();
        bytes[COUNTER_OFFSET..].copy_from_slice(&next);
        persist(slot, &bytes).ok()?;
        Some(next)
    })
}

pub struct TestJournal {
    suite: Suite,
    wallet: [u8; 32],
}

impl TestJournal {
    pub fn resume(suite: Suite, wallet: [u8; 32]) -> Result<Self, AttemptError> {
        let mut journal = Self { suite, wallet };
        // Open only with no volatile nonce. A power cut must never resume an old FROST round.
        Attempt::abandon(&mut journal)?;
        Ok(journal)
    }

    fn digest(&self, record: &[u8]) -> Result<[u8; 32], AttemptError> {
        LedgerPublicCrypto
            .sha256(&[
                b"Zigs_TestAttemptRecord_v1\0",
                &self.wallet,
                &[self.suite as u8],
                record,
            ])
            .map_err(|_| AttemptError::Storage)
    }

    fn offset(&self) -> usize {
        (self.suite as usize - 1) * NVM_SIZE
    }
}

impl Journal for TestJournal {
    fn read(&self) -> Result<[u8; JOURNAL_SIZE], AttemptError> {
        let offset = self.offset();
        let data = with_state(read);
        let stored = &data[offset..offset + NVM_SIZE];
        if stored == [0; NVM_SIZE] {
            return Ok([0; JOURNAL_SIZE]);
        }
        let record = &stored[..DIGEST_OFFSET];
        if self.digest(record)? != stored[DIGEST_OFFSET..] {
            return Err(AttemptError::Corrupt);
        }
        Ok(record.try_into().unwrap())
    }

    fn write(&mut self, record: &[u8; JOURNAL_SIZE]) -> Result<(), AttemptError> {
        let mut stored = [0; NVM_SIZE];
        stored[..DIGEST_OFFSET].copy_from_slice(record);
        stored[DIGEST_OFFSET..].copy_from_slice(&self.digest(record)?);
        with_state(|slot| {
            let mut next = read(slot);
            let offset = self.offset();
            next[offset..offset + NVM_SIZE].copy_from_slice(&stored);
            persist(slot, &next)
        })
    }
}

pub(super) fn suite(value: u8) -> Result<Suite, ()> {
    match value {
        1 => Ok(Suite::Zcash),
        2 => Ok(Suite::Solana),
        _ => Err(()),
    }
}

fn signing_status(selected: Suite) -> Result<[u8; 41], ()> {
    let Status::Present(wallet_hash) = ledger_test_store::status() else {
        return Err(());
    };
    let journal = TestJournal::resume(selected, wallet_hash).map_err(|_| ())?;
    let record = Record::read(&journal).map_err(|_| ())?;
    let mut result = [0; 41];
    result[..32].copy_from_slice(&wallet_hash);
    result[32..40].copy_from_slice(&record.generation.to_be_bytes());
    result[40] = record.status as u8;
    Ok(result)
}

pub fn status(command: Command) {
    match suite(command.get_data()[0]).and_then(signing_status) {
        Ok(result) => {
            let _ = command.reply(&result, StatusWords::Ok);
        }
        Err(()) => {
            let _ = command.reply(&[], Reply(0x6982));
        }
    }
}
