use core::mem::MaybeUninit;
use ledger_device_sdk::hash::{sha2::Sha2_256, HashInit};
use ledger_secure_sdk_sys::{
    cx_bn_lock, cx_bn_unlock, cx_ecpoint_alloc, cx_ecpoint_decompress, cx_ecpoint_is_on_curve,
    cx_ecpoint_t, CX_CURVE_Ed25519, CX_NO_RESIDUE, CX_OK,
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
    let sign = u32::from(encoded[31] >> 7);
    let mut y = *encoded;
    y[31] &= 0x7f;
    y.reverse();
    // Reject noncanonical coordinates instead of guessing how a validator decodes them.
    if y >= EDWARDS_FIELD || unsafe { cx_bn_lock(32, 0) } != CX_OK {
        return Err(Refusal::Crypto);
    }
    let decompressed = edwards_point(&y, sign);
    if unsafe { cx_bn_unlock() } != CX_OK {
        return Err(Refusal::Crypto);
    }
    decompressed
}

fn edwards_point(y: &[u8; 32], sign: u32) -> Result<bool, Refusal> {
    let mut buffer = MaybeUninit::<cx_ecpoint_t>::uninit();
    let point = buffer.as_mut_ptr();
    // The successful allocation initializes the SDK point in the caller's locked BN scope.
    if unsafe { cx_ecpoint_alloc(point, CX_CURVE_Ed25519) } != CX_OK {
        return Err(Refusal::Crypto);
    }
    match unsafe { cx_ecpoint_decompress(point, y.as_ptr(), y.len(), sign) } {
        CX_NO_RESIDUE => Ok(false),
        CX_OK => {
            let mut on_curve = false;
            let status = unsafe { cx_ecpoint_is_on_curve(point, &mut on_curve) };
            if status == CX_OK && on_curve {
                Ok(true)
            } else {
                Err(Refusal::Crypto)
            }
        }
        _ => Err(Refusal::Crypto),
    }
}
