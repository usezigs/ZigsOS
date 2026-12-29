#[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
use ledger_device_sdk::nvm::{AtomicStorage, SingleStorage};

#[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
ledger_device_sdk::nvm_data! {
    static mut PROBE_COUNTER: AtomicStorage<[u8; 8]> = AtomicStorage::new(&[0; 8]);
}

#[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
pub fn status() -> [u8; 8] {
    with_counter(|counter| *counter.get_or_init(&[0; 8]))
}

#[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
pub fn advance() -> Option<[u8; 8]> {
    with_counter(|counter| {
        let current = u64::from_be_bytes(*counter.get_or_init(&[0; 8]));
        let next = current.checked_add(1)?.to_be_bytes();
        counter.update(&next);
        (counter.get_ref() == &next).then_some(next)
    })
}

#[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
fn with_counter<T>(action: impl FnOnce(&mut AtomicStorage<[u8; 8]>) -> T) -> T {
    // The APDU loop is single-threaded. This borrow cannot outlive one call, and no UI
    // callbacks access the test record while it is borrowed.
    let counter = unsafe { &mut *core::ptr::addr_of_mut!(PROBE_COUNTER) };
    action(counter.get_mut())
}

#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
pub use crate::ledger_attempt::{advance_counter as advance, counter as status};

pub fn check_entropy_source() -> u8 {
    let [mut left, mut right] = [[0u8; 32]; 2];
    ledger_device_sdk::random::rand_bytes(&mut left);
    ledger_device_sdk::random::rand_bytes(&mut right);
    let distinct = left != [0; 32] && right != [0; 32] && left != right;
    // The response contains only the result of the smoke check.
    unsafe {
        ledger_secure_sdk_sys::explicit_bzero(left.as_mut_ptr().cast(), left.len());
        ledger_secure_sdk_sys::explicit_bzero(right.as_mut_ptr().cast(), right.len());
    }
    distinct as u8
}
