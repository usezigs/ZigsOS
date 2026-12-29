use core::mem::MaybeUninit;
use ledger_device_sdk::hash::{sha2::Sha2_256, HashInit};
#[cfg(feature = "frost-reference")]
use ledger_secure_sdk_sys::CX_INTERNAL_ERROR;
use ledger_secure_sdk_sys::{
    cx_bn_lock, cx_bn_unlock, cx_ecpoint_alloc, cx_ecpoint_decompress, cx_ecpoint_t,
    CX_CURVE_Ed25519, CX_NO_RESIDUE, CX_OK,
};
use zigs_ledger::solana_private::{PublicCrypto, Refusal};

const DOMAIN: &[u8] = b"ProgramDerivedAddress";
const EDWARDS_FIELD: [u8; 32] = {
    let mut bytes = [0xff; 32];
    bytes[0] = 0x7f;
    bytes[31] = 0xed;
    bytes
};

pub struct LedgerPublicCrypto;

impl PublicCrypto for LedgerPublicCrypto {
    fn sha256(&self, parts: &[&[u8]]) -> Result<[u8; 32], Refusal> {
        let mut hash = Sha2_256::new();
        hash_parts(&mut hash, parts)?;
        let mut output = [0; 32];
        hash.finalize(&mut output).map_err(|_| Refusal::Crypto)?;
        Ok(output)
    }

    fn program_address(
        &self,
        program: &[u8; 32],
        seeds: &[&[u8]],
    ) -> Result<([u8; 32], u8), Refusal> {
        if seeds.len() >= 16 || seeds.iter().any(|seed| seed.len() > 32) {
            return Err(Refusal::Crypto);
        }
        for bump in (0..=u8::MAX).rev() {
            let mut hash = Sha2_256::new();
            hash_parts(&mut hash, seeds)?;
            hash_parts(&mut hash, &[&[bump], program, DOMAIN])?;
            let mut address = [0; 32];
            hash.finalize(&mut address).map_err(|_| Refusal::Crypto)?;
            if !on_edwards_curve(&address)? {
                return Ok((address, bump));
            }
        }
        Err(Refusal::Crypto)
    }
}

fn hash_parts(hash: &mut Sha2_256, parts: &[&[u8]]) -> Result<(), Refusal> {
    for part in parts {
        hash.update(part).map_err(|_| Refusal::Crypto)?;
    }
    Ok(())
}

fn on_edwards_curve(encoded: &[u8; 32]) -> Result<bool, Refusal> {
    let mut y = *encoded;
    y[31] &= 0x7f;
    y.reverse();
    // Reject noncanonical coordinates instead of guessing how a validator decodes them.
    if y >= EDWARDS_FIELD || unsafe { cx_bn_lock(32, 0) } != CX_OK {
        return Err(Refusal::Crypto);
    }
    let decompressed = edwards_point(&y);
    if unsafe { cx_bn_unlock() } != CX_OK {
        return Err(Refusal::Crypto);
    }
    match decompressed? {
        Some(on_curve) => Ok(on_curve),
        #[cfg(feature = "frost-reference")]
        // API 27's emulator maps a public non-residue to an internal SDK error.
        // Classify these public bytes with the pinned Edwards decoder used for test identities.
        None => Ok(ed25519_dalek::VerifyingKey::from_bytes(encoded).is_ok()),
        #[cfg(not(feature = "frost-reference"))]
        None => Err(Refusal::Crypto),
    }
}

fn edwards_point(y: &[u8; 32]) -> Result<Option<bool>, Refusal> {
    let mut buffer = MaybeUninit::<cx_ecpoint_t>::uninit();
    let point = buffer.as_mut_ptr();
    // The successful allocation initializes the SDK point in the caller's locked BN scope.
    let status = unsafe { cx_ecpoint_alloc(point, CX_CURVE_Ed25519) };
    if status != CX_OK {
        return Err(Refusal::Crypto);
    }
    // The sign of x has no bearing on whether y is on the curve.
    match unsafe { cx_ecpoint_decompress(point, y.as_ptr(), y.len(), 0) } {
        CX_NO_RESIDUE => Ok(Some(false)),
        #[cfg(feature = "frost-reference")]
        CX_INTERNAL_ERROR => Ok(None),
        // A successful SDK decompression recovered a point from a canonical y coordinate.
        CX_OK => Ok(Some(true)),
        _ => Err(Refusal::Crypto),
    }
}
