use core::mem::{size_of, MaybeUninit};
use ledger_device_sdk::{
    ecc::Secret,
    hmac::{sha2::Sha2_256, HMACInit},
};
use ledger_secure_sdk_sys::{
    cx_aes_gcm_context_t, cx_aes_gcm_decrypt_and_auth, cx_aes_gcm_encrypt_and_tag, cx_aes_gcm_init,
    cx_aes_gcm_set_key, cx_x25519, explicit_bzero, CX_OK,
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

#[cfg(feature = "solana-viewing")]
fn hkdf_block(
    salt: &[u8; 32],
    input: &[u8],
    info: &[&[u8]],
) -> Result<zeroize::Zeroizing<[u8; 32]>, ()> {
    let mut parts = [&[][..]; 9];
    if info.len() >= parts.len() {
        return Err(());
    }
    parts[..info.len()].copy_from_slice(info);
    parts[info.len()] = &[1];
    let prk = hmac(salt, &[input])?;
    let block = hmac(prk.as_ref(), &parts[..=info.len()])?;
    let mut seed = zeroize::Zeroizing::new([0; 32]);
    seed.copy_from_slice(block.as_ref());
    Ok(seed)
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

#[inline(never)]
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

#[inline(never)]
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

pub(crate) fn x25519(local: &[u8], peer: &[u8; 32]) -> Result<Secret<32>, ()> {
    const FIELD: [u8; 32] = {
        let mut upper = [0xff; 32];
        upper[0] = 0x7f;
        upper[31] = 0xed;
        upper
    };
    let mut result = Secret::new();
    result.as_mut().copy_from_slice(peer);
    result.as_mut().reverse();
    if local.len() != 32 || result.as_ref() >= FIELD.as_slice() {
        return Err(());
    }
    // The syscall decodes the peer from RFC 7748 bytes and exports the resulting BN in
    // big-endian order. Keep the RFC byte order on the wire and in the derived key input.
    result.as_mut().copy_from_slice(peer);
    let status = unsafe { cx_x25519(result.as_mut().as_mut_ptr(), local.as_ptr(), local.len()) };
    if status != CX_OK || result.as_ref().iter().all(|byte| *byte == 0) {
        return Err(());
    }
    result.as_mut().reverse();
    Ok(result)
}

#[cfg(feature = "frost-reference")]
pub(crate) mod peer {
    use super::*;
    use ledger_device_sdk::random;
    use zigs_ledger::dkg_box::Packet;

    pub const PLAINTEXT_BYTES: usize = 37;

    pub(super) fn shared_key(local: &Secret<32>, peer: &[u8; 32]) -> Result<Secret<32>, ()> {
        x25519(local.as_ref(), peer)
    }

    pub fn wrap<const P: usize, const W: usize>(
        scope: &Scope,
        local: &Secret<32>,
        peer: &[u8; 32],
        plain: &mut [u8; P],
    ) -> Result<[u8; W], ()> {
        if P + NONCE_BYTES + TAG_BYTES != W {
            return Err(());
        }
        let shared = shared_key(local, peer)?;
        let context = scope.context().map_err(|_| ())?;
        let mut nonce = [0; NONCE_BYTES];
        random::rand_bytes(&mut nonce);
        if nonce == [0; NONCE_BYTES] {
            return Err(());
        }
        let mut ciphertext = [0; P];
        let mut tag = [0; TAG_BYTES];
        seal(
            shared.as_ref().try_into().map_err(|_| ())?,
            &context,
            &nonce,
            plain,
            &mut ciphertext,
            &mut tag,
        )?;
        let mut packet = [0; W];
        packet[..NONCE_BYTES].copy_from_slice(&nonce);
        packet[NONCE_BYTES..NONCE_BYTES + P].copy_from_slice(&ciphertext);
        packet[NONCE_BYTES + P..].copy_from_slice(&tag);
        Ok(packet)
    }

    pub fn unwrap<const P: usize, const W: usize>(
        scope: &Scope,
        local: &Secret<32>,
        peer: &[u8; 32],
        bytes: &[u8; W],
    ) -> Result<Secret<P>, ()> {
        let shared = shared_key(local, peer)?;
        let context = scope.context().map_err(|_| ())?;
        let packet = Packet::parse(bytes).map_err(|_| ())?;
        let mut ciphertext: [u8; P] = packet.ciphertext.try_into().map_err(|_| ())?;
        let mut plain = Secret::new();
        open(
            shared.as_ref().try_into().map_err(|_| ())?,
            &context,
            packet.nonce,
            &mut ciphertext,
            packet.tag,
            plain.as_mut(),
        )?;
        Ok(plain)
    }

    pub fn shared_key_reference() -> bool {
        // RFC 7748 section 6.1. All inputs are published test data.
        let mut alice = Secret::new();
        alice.as_mut().copy_from_slice(&[
            0x77, 0x07, 0x6d, 0x0a, 0x73, 0x18, 0xa5, 0x7d, 0x3c, 0x16, 0xc1, 0x72, 0x51, 0xb2,
            0x66, 0x45, 0xdf, 0x4c, 0x2f, 0x87, 0xeb, 0xc0, 0x99, 0x2a, 0xb1, 0x77, 0xfb, 0xa5,
            0x1d, 0xb9, 0x2c, 0x2a,
        ]);
        let bob = [
            0xde, 0x9e, 0xdb, 0x7d, 0x7b, 0x7d, 0xc1, 0xb4, 0xd3, 0x5b, 0x61, 0xc2, 0xec, 0xe4,
            0x35, 0x37, 0x3f, 0x83, 0x43, 0xc8, 0x5b, 0x78, 0x67, 0x4d, 0xad, 0xfc, 0x7e, 0x14,
            0x6f, 0x88, 0x2b, 0x4f,
        ];
        let expected = [
            0x4a, 0x5d, 0x9d, 0x5b, 0xa4, 0xce, 0x2d, 0xe1, 0x72, 0x8e, 0x3b, 0xf4, 0x80, 0x35,
            0x0f, 0x25, 0xe0, 0x7e, 0x21, 0xc9, 0x47, 0xd1, 0x9e, 0x33, 0x76, 0xf0, 0x9b, 0x3c,
            0x1e, 0x16, 0x17, 0x42,
        ];
        shared_key(&alice, &bob).is_ok_and(|computed| computed.as_ref() == expected)
    }
}

#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
pub(crate) struct LedgerViewingCrypto;

#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
impl zigs_ledger::viewing_seed::ViewingCrypto for LedgerViewingCrypto {
    fn sha256(&self, parts: &[&[u8]]) -> Result<[u8; 32], zigs_ledger::viewing_seed::Refusal> {
        LedgerPublicCrypto
            .sha256(parts)
            .map_err(|_| zigs_ledger::viewing_seed::Refusal::Crypto)
    }

    fn hkdf(
        &self,
        salt: &[u8; 32],
        input: &[u8; 96],
        info: &[&[u8]],
    ) -> Result<zeroize::Zeroizing<[u8; 32]>, zigs_ledger::viewing_seed::Refusal> {
        hkdf_block(salt, input, info).map_err(|_| zigs_ledger::viewing_seed::Refusal::Crypto)
    }
}

#[cfg(feature = "solana-viewing")]
impl zigs_ledger::solana_receiving::ReceiveCrypto for LedgerPublicCrypto {
    fn seed_key(
        &self,
        seed: &[u8; 32],
        info: &[&[u8]],
    ) -> Result<zeroize::Zeroizing<[u8; 32]>, zigs_ledger::solana_receiving::Refusal> {
        hkdf_block(&[0; 32], seed, info).map_err(|_| zigs_ledger::solana_receiving::Refusal::Crypto)
    }

    fn viewing_public_key(
        &self,
        seed: &[u8; 32],
    ) -> Result<[u8; 32], zigs_ledger::solana_receiving::Refusal> {
        use zigs_ledger::solana_receiving::Refusal;

        let mut local = Secret::new();
        local.as_mut().copy_from_slice(seed);
        let mut basepoint = [0; 32];
        basepoint[0] = 9;
        let public = peer::shared_key(&local, &basepoint).map_err(|_| Refusal::Crypto)?;
        public.as_ref().try_into().map_err(|_| Refusal::Crypto)
    }
}
