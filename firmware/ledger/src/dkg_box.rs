const DOMAIN: &[u8] = b"Zigs_HardwareDkgBox_v1\0";
pub const CONTEXT_SIZE: usize = DOMAIN.len() + 3 + 4 + 3 * 32;
pub const NONCE_BYTES: usize = 12;
pub const TAG_BYTES: usize = 16;
pub const MAX_PAYLOAD_BYTES: usize = 2_048;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Suite {
    Zcash = 1,
    Solana = 2,
}

pub struct Scope {
    pub suite: Suite,
    pub sender: u8,
    pub recipient: u8,
    pub sequence: u32,
    pub roster_hash: [u8; 32],
    pub ceremony_id: [u8; 32],
    pub transcript_hash: [u8; 32],
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Scope,
    Size,
}

impl Scope {
    /// This exact context is HKDF info and AES-GCM associated data.
    pub fn context(&self) -> Result<[u8; CONTEXT_SIZE], Refusal> {
        if !(1..=3).contains(&self.sender)
            || !(1..=3).contains(&self.recipient)
            || self.sender == self.recipient
            || self.sequence == 0
            || [self.roster_hash, self.ceremony_id, self.transcript_hash].contains(&[0; 32])
        {
            return Err(Refusal::Scope);
        }
        let mut bytes = [0; CONTEXT_SIZE];
        let (domain, fields) = bytes.split_at_mut(DOMAIN.len());
        domain.copy_from_slice(DOMAIN);
        fields[..3].copy_from_slice(&[self.suite as u8, self.sender, self.recipient]);
        fields[3..7].copy_from_slice(&self.sequence.to_be_bytes());
        fields[7..39].copy_from_slice(&self.roster_hash);
        fields[39..71].copy_from_slice(&self.ceremony_id);
        fields[71..].copy_from_slice(&self.transcript_hash);
        Ok(bytes)
    }
}

/// A packet that fits the private payload policy. Authentication must precede decoding the share.
pub struct Packet<'a> {
    pub nonce: &'a [u8; NONCE_BYTES],
    pub ciphertext: &'a [u8],
    pub tag: &'a [u8; TAG_BYTES],
}

impl<'a> Packet<'a> {
    pub fn parse(bytes: &'a [u8]) -> Result<Self, Refusal> {
        let overhead = NONCE_BYTES + TAG_BYTES;
        if bytes.len() <= overhead || bytes.len() > overhead + MAX_PAYLOAD_BYTES {
            return Err(Refusal::Size);
        }
        let (nonce, rest) = bytes.split_at(NONCE_BYTES);
        let (ciphertext, tag) = rest.split_at(rest.len() - TAG_BYTES);
        Ok(Self {
            nonce: nonce.try_into().map_err(|_| Refusal::Size)?,
            ciphertext,
            tag: tag.try_into().map_err(|_| Refusal::Size)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dkg_context_matches_the_browser_field_order() {
        let scope = Scope {
            suite: Suite::Zcash,
            sender: 1,
            recipient: 3,
            sequence: 4,
            roster_hash: [0x42; 32],
            ceremony_id: [0x43; 32],
            transcript_hash: [0x44; 32],
        };
        let bytes = scope.context().unwrap();
        assert_eq!(&bytes[..DOMAIN.len()], DOMAIN);
        let fields = &bytes[DOMAIN.len()..];
        assert_eq!(&fields[..7], &[1, 1, 3, 0, 0, 0, 4]);
        assert_eq!(&fields[7..39], &[0x42; 32]);
        assert_eq!(&fields[39..71], &[0x43; 32]);
        assert_eq!(&fields[71..], &[0x44; 32]);
    }

    #[test]
    fn nonce_and_tag_are_bounded_before_decryption() {
        let bytes = [0x42; NONCE_BYTES + TAG_BYTES + 7];
        let packet = Packet::parse(&bytes).unwrap();
        assert_eq!(packet.nonce, &[0x42; NONCE_BYTES]);
        assert_eq!(packet.ciphertext, &[0x42; 7]);
        assert_eq!(packet.tag, &[0x42; TAG_BYTES]);
        assert_eq!(Packet::parse(&bytes[..27]).err(), Some(Refusal::Size));
    }
}
