use core::mem::MaybeUninit;
use ledger_secure_sdk_sys::{
    cx_bn_lock, cx_bn_unlock, cx_curve_t, cx_ecpoint_alloc, cx_ecpoint_export, cx_ecpoint_init,
    cx_ecpoint_is_on_curve, cx_ecpoint_rnd_scalarmul, cx_ecpoint_t, CX_CURVE_Ed25519,
    CX_CURVE_PALLAS, CX_OK,
};

use crate::vectors::{Vector, ED25519, REDPALLAS, SCALAR};

pub fn check() -> [u8; 2] {
    [
        check_vector(CX_CURVE_PALLAS, &REDPALLAS) as u8,
        check_vector(CX_CURVE_Ed25519, &ED25519) as u8,
    ]
}

fn check_vector(curve: cx_curve_t, vector: &Vector) -> bool {
    if unsafe { cx_bn_lock(32, 0) } != CX_OK {
        return false;
    }
    let valid = multiply(curve, vector);
    // The device API releases and clears all allocated curve state in this BN scope.
    let unlocked = unsafe { cx_bn_unlock() } == CX_OK;
    valid && unlocked
}

fn multiply(curve: cx_curve_t, vector: &Vector) -> bool {
    let mut memory = MaybeUninit::<cx_ecpoint_t>::uninit();
    let point = memory.as_mut_ptr();
    let mut on_curve = false;
    let [mut x, mut y] = [[0u8; 32]; 2];
    // All buffers below are fixed-size app-owned public test vectors. A successful
    // SDK allocation initializes the point while the caller owns the BN lock.
    unsafe {
        cx_ecpoint_alloc(point, curve) == CX_OK
            && cx_ecpoint_init(
                point,
                vector.x.as_ptr(),
                vector.x.len(),
                vector.y.as_ptr(),
                vector.y.len(),
            ) == CX_OK
            && cx_ecpoint_is_on_curve(point, &mut on_curve) == CX_OK
            && on_curve
            && cx_ecpoint_rnd_scalarmul(point, SCALAR.as_ptr(), SCALAR.len()) == CX_OK
            && cx_ecpoint_export(point, x.as_mut_ptr(), x.len(), y.as_mut_ptr(), y.len()) == CX_OK
            && x == vector.result_x
            && y == vector.result_y
    }
}
