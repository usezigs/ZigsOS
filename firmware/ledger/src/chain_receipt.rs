use crate::dkg_box::Suite;

const DOMAIN: &[u8] = b"Zigs_HardwareChainReady_v1\0";
pub const BYTES: usize = DOMAIN.len() + 32 + 1 + 32 + 32 + 1;

pub struct ChainReceipt<'a> {
    pub roster_hash: &'a [u8; 32],
    pub suite: Suite,
    pub package_hash: &'a [u8; 32],
    pub addresses_hash: &'a [u8; 32],
    pub seat: u8,
}

impl ChainReceipt<'_> {
    pub fn encoded(&self) -> [u8; BYTES] {
        let mut bytes = [0; BYTES];
        bytes[..DOMAIN.len()].copy_from_slice(DOMAIN);
        let fields = &mut bytes[DOMAIN.len()..];
        fields[..32].copy_from_slice(self.roster_hash);
        fields[32] = self.suite as u8;
        fields[33..65].copy_from_slice(self.package_hash);
        fields[65..97].copy_from_slice(self.addresses_hash);
        fields[97] = self.seat;
        bytes
    }
}
