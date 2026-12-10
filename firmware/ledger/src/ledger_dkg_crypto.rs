use core::mem::{size_of, MaybeUninit};
use ledger_device_sdk::{
    ecc::Secret,
    hmac::{sha2::Sha2_256, HMACInit},
};
use ledger_secure_sdk_sys::{
    cx_aes_gcm_context_t, cx_aes_gcm_decrypt_and_auth, cx_aes_gcm_encrypt_and_tag, cx_aes_gcm_init,
    cx_aes_gcm_set_key, explicit_bzero, CX_OK,
};
use zigs_ledger::{
    dkg_box::{Scope, Suite, CONTEXT_SIZE, MAX_PAYLOAD_BYTES, NONCE_BYTES, TAG_BYTES},
    solana_private::PublicCrypto,
};

use crate::ledger_public_crypto::LedgerPublicCrypto;

fn wipe<T>(value: &mut T) {
    // All callers pass SDK buffer contexts which hold only data and fixed-size arrays.
    unsafe { explicit_bzero((value as *mut T).cast(), size_of::<T>()) };
}

fn hmac(key: &[u8], parts: &[&[u8]]) -> Result<Secret<32>, ()> {
    let mut ctx = Sha2_256::new(key);
    let mut output = Secret::new();
    let result = parts
        .iter()
        .try_for_each(|part| ctx.update(part))
        .and_then(|_| ctx.finalize(output.as_mut()));
    wipe(&mut ctx);
    if result == Ok(32) {
        Ok(output)
    } else {
        Err(())
    }
}

fn derived_key(shared: &[u8; 32], context: &[u8; CONTEXT_SIZE]) -> Result<Secret<32>, ()> {
    let salt = LedgerPublicCrypto.sha256(&[context]).map_err(|_| ())?;
    let prk = hmac(&salt, &[shared])?;
    // RFC 5869 with a 32-byte output needs the first expansion block only.
    hmac(prk.as_ref(), &[context, &[1]])
}

fn with_gcm(
    key: &Secret<32>,
    process: impl FnOnce(*mut cx_aes_gcm_context_t) -> u32,
) -> Result<(), ()> {
    let mut state = MaybeUninit::<cx_aes_gcm_context_t>::zeroed();
    let state_ptr = state.as_mut_ptr();
    // The SDK initializes this fixed-size stack context and owns its internal layout.
    unsafe { cx_aes_gcm_init(state_ptr) };
    let status = unsafe { cx_aes_gcm_set_key(state_ptr, key.as_ref().as_ptr(), 32) };
    let result = status == CX_OK && process(state_ptr) == CX_OK;
    wipe(&mut state);
    result.then_some(()).ok_or(())
}

fn seal(
    shared: &[u8; 32],
    context: &[u8; CONTEXT_SIZE],
    nonce: &[u8; NONCE_BYTES],
    plaintext: &mut [u8],
    ciphertext: &mut [u8],
    tag: &mut [u8; TAG_BYTES],
) -> Result<(), ()> {
    if plaintext.len() != ciphertext.len()
        || plaintext.is_empty()
        || plaintext.len() > MAX_PAYLOAD_BYTES
    {
        return Err(());
    }
    let key = derived_key(shared, context)?;
    with_gcm(&key, |state| unsafe {
        cx_aes_gcm_encrypt_and_tag(
            state,
            plaintext.as_mut_ptr(),
            plaintext.len(),
            nonce.as_ptr(),
            nonce.len(),
            context.as_ptr(),
            context.len(),
            ciphertext.as_mut_ptr(),
            tag.as_mut_ptr(),
            tag.len(),
        )
    })
}

fn open(
    shared: &[u8; 32],
    context: &[u8; CONTEXT_SIZE],
    nonce: &[u8; NONCE_BYTES],
    ciphertext: &mut [u8],
    tag: &[u8; TAG_BYTES],
    plaintext: &mut [u8],
) -> Result<(), ()> {
    if plaintext.len() != ciphertext.len()
        || ciphertext.is_empty()
        || ciphertext.len() > MAX_PAYLOAD_BYTES
    {
        return Err(());
    }
    let key = derived_key(shared, context)?;
    let result = with_gcm(&key, |state| unsafe {
        cx_aes_gcm_decrypt_and_auth(
            state,
            ciphertext.as_mut_ptr(),
            ciphertext.len(),
            nonce.as_ptr(),
            nonce.len(),
            context.as_ptr(),
            context.len(),
            plaintext.as_mut_ptr(),
            tag.as_ptr(),
            tag.len(),
        )
    });
    if result.is_err() {
        // The SDK is allowed to write intermediate plaintext before checking the tag.
        unsafe { explicit_bzero(plaintext.as_mut_ptr().cast(), plaintext.len()) };
    }
    result
}

pub fn known_answer() -> bool {
    known_answer_result().is_ok()
}

fn known_answer_result() -> Result<(), ()> {
    let context = Scope {
        suite: Suite::Zcash,
        sender: 1,
        recipient: 3,
        sequence: 4,
        roster_hash: [0x42; 32],
        ceremony_id: [0x43; 32],
        transcript_hash: [0x44; 32],
    }
    .context()
    .map_err(|_| ())?;
    let shared = [0x51; 32];
    let nonce = [1; NONCE_BYTES];
    let example = *b"Hardware DKG test";
    let mut plaintext = example;
    let mut ciphertext = [0; 17];
    let mut tag = [0; TAG_BYTES];
    seal(
        &shared,
        &context,
        &nonce,
        &mut plaintext,
        &mut ciphertext,
        &mut tag,
    )?;
    let expected_ciphertext = [
        0x95, 0x33, 0xc4, 0xdb, 0xac, 0xba, 0x09, 0xba, 0x72, 0x98, 0x39, 0x64, 0x56, 0x36, 0x7c,
        0x3c, 0x2e,
    ];
    let expected_tag = [
        0x70, 0xf5, 0xb8, 0xbe, 0xbe, 0x94, 0xa6, 0xcc, 0xf9, 0xdb, 0x52, 0x40, 0xbc, 0xd2, 0x30,
        0xd3,
    ];
    if ciphertext != expected_ciphertext || tag != expected_tag {
        return Err(());
    }
    let mut output = [0; 17];
    open(
        &shared,
        &context,
        &nonce,
        &mut ciphertext,
        &tag,
        &mut output,
    )?;
    if output != example {
        return Err(());
    }
    tag[0] ^= 1;
    let failed = open(
        &shared,
        &context,
        &nonce,
        &mut ciphertext,
        &tag,
        &mut output,
    )
    .is_err();
    (failed && output == [0; 17]).then_some(()).ok_or(())
}
