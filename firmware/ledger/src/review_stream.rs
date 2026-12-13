//! One bounded upload at a time. Completing a transfer never approves a transaction.

extern crate alloc;

use alloc::vec::Vec;
use zeroize::Zeroizing;

use crate::{proposal::Path, solana_private::PublicCrypto};

pub const ID_BYTES: usize = 16;
pub const HEADER_BYTES: usize = 1 + 2 + 32;
pub const CHUNK_PREFIX: usize = ID_BYTES + 2;
pub const MAX_CHUNK: usize = 255 - CHUNK_PREFIX;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    Length,
    WrongTransfer,
    Digest,
}

pub struct Header {
    pub path: Path,
    length: usize,
    digest: [u8; 32],
}

impl Header {
    pub fn parse(bytes: &[u8]) -> Result<Self, Refusal> {
        let header: &[u8; HEADER_BYTES] = bytes.try_into().map_err(|_| Refusal::Encoding)?;
        let (path, limit) = match header[0] {
            1 => (Path::ShieldedZcash, 4_608),
            2 => (Path::PublicSolana, 1_280),
            3 => (Path::PrivateSolana, 4_096),
            _ => return Err(Refusal::Encoding),
        };
        let length = usize::from(u16::from_be_bytes([header[1], header[2]]));
        if length == 0 || length > limit {
            return Err(Refusal::Length);
        }
        let digest: [u8; 32] = header[3..].try_into().map_err(|_| Refusal::Encoding)?;
        if digest == [0; 32] {
            return Err(Refusal::Digest);
        }
        Ok(Self {
            path,
            length,
            digest,
        })
    }
}

pub struct VerifiedUpload {
    pub path: Path,
    bytes: Zeroizing<Vec<u8>>,
}

impl VerifiedUpload {
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
}

/// The receiver owns the bytes. On interruption or refusal the buffer is erased on drop.
pub struct Upload {
    header: Header,
    id: [u8; ID_BYTES],
    bytes: Zeroizing<Vec<u8>>,
}

impl Upload {
    pub fn start(header: Header, id: [u8; ID_BYTES]) -> Result<Self, Refusal> {
        if id == [0; ID_BYTES] {
            return Err(Refusal::WrongTransfer);
        }
        let mut bytes = Zeroizing::new(Vec::new());
        bytes
            .try_reserve_exact(header.length)
            .map_err(|_| Refusal::Length)?;
        Ok(Self { header, id, bytes })
    }

    pub fn received(&self) -> u16 {
        self.bytes.len() as u16
    }

    /// Take ownership so a failed packet cannot leave a partial upload resumable.
    pub fn append(mut self, packet: &[u8]) -> Result<Self, Refusal> {
        let (prefix, payload) = packet
            .split_at_checked(CHUNK_PREFIX)
            .ok_or(Refusal::Encoding)?;
        if !self.matches(&prefix[..ID_BYTES]) {
            return Err(Refusal::WrongTransfer);
        }
        let offset = usize::from(u16::from_be_bytes([prefix[ID_BYTES], prefix[ID_BYTES + 1]]));
        if offset != self.bytes.len() {
            return Err(Refusal::WrongTransfer);
        }
        if payload.is_empty()
            || payload.len() > MAX_CHUNK
            || payload.len() > self.header.length - offset
        {
            return Err(Refusal::Length);
        }
        self.bytes.extend_from_slice(payload);
        Ok(self)
    }

    pub fn matches(&self, id: &[u8]) -> bool {
        id == self.id
    }

    pub fn finish(self, id: &[u8], crypto: &impl PublicCrypto) -> Result<VerifiedUpload, Refusal> {
        if !self.matches(id) {
            return Err(Refusal::WrongTransfer);
        }
        if self.bytes.len() != self.header.length {
            return Err(Refusal::Length);
        }
        let digest = crypto
            .sha256(&[self.bytes.as_ref()])
            .map_err(|_| Refusal::Digest)?;
        if digest != self.header.digest {
            return Err(Refusal::Digest);
        }
        Ok(VerifiedUpload {
            path: self.header.path,
            bytes: self.bytes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solana_private::tests::Reference;

    fn start(length: u16, digest: [u8; 32]) -> Result<Upload, Refusal> {
        let mut bytes = [0; HEADER_BYTES];
        bytes[0] = 1;
        bytes[1..3].copy_from_slice(&length.to_be_bytes());
        bytes[3..].copy_from_slice(&digest);
        Upload::start(Header::parse(&bytes)?, [9; ID_BYTES])
    }

    fn chunk(offset: u16, content: &[u8]) -> Vec<u8> {
        let mut packet = [9; ID_BYTES].to_vec();
        packet.extend(offset.to_be_bytes());
        packet.extend(content);
        packet
    }

    #[test]
    fn exact_order_length_identity_and_hash_are_required() {
        let data = b"public synthetic bytes";
        let digest = Reference.sha256(&[data]).unwrap();
        let id = [9; ID_BYTES];
        let length = u16::try_from(data.len()).unwrap();
        let open = || start(length, digest).unwrap();
        let partial = open().append(&chunk(0, &data[..4])).unwrap();
        assert_eq!(partial.received(), 4);
        let upload = partial.append(&chunk(4, &data[4..])).unwrap();
        assert_eq!(upload.finish(&id, &Reference).unwrap().bytes(), data);
        assert!(matches!(
            open().append(&chunk(7, data)),
            Err(Refusal::WrongTransfer)
        ));
        assert!(matches!(
            open().finish(&id, &Reference),
            Err(Refusal::Length)
        ));
        assert!(matches!(
            open().finish(&[8; ID_BYTES], &Reference),
            Err(Refusal::WrongTransfer)
        ));
        assert!(matches!(start(4_609, digest), Err(Refusal::Length)));
        let wrong = open()
            .append(&chunk(0, &[7; b"public synthetic bytes".len()]))
            .unwrap();
        assert!(matches!(
            wrong.finish(&id, &Reference),
            Err(Refusal::Digest)
        ));
    }
}
