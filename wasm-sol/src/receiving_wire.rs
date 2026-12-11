//! Compact address and HKDF labels shared by the software wallet and device verification.

pub(crate) const INFO_VIEWING: &[u8] = b"zigs-sol/viewing-x25519/v1";
pub(crate) const INFO_PDA_NULLIFIER: &[u8] = b"zigs-sol/pda-nullifier-secret/v1";

pub(crate) fn pda_address_bytes(
    pda: &[u8; 32],
    nullifier: &[u8; 32],
    viewing: &[u8; 33],
) -> [u8; 99] {
    let mut address = [0; 99];
    address[0] = 2;
    address[1..33].copy_from_slice(pda);
    address[34..66].copy_from_slice(nullifier);
    address[66..].copy_from_slice(viewing);
    address
}
