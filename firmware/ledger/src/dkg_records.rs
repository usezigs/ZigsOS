use crate::{dkg_box::Suite, roster::Roster};

const RECORD: &[u8] = b"Zigs_HardwareDkgRecord_v1\0";
pub const TRANSCRIPT: &[u8] = b"Zigs_HardwareDkgTranscript_v1\0";
const FIELDS_BYTES: usize = 32 + 32 + 4 + 32;
pub const HEADER_BYTES: usize = RECORD.len() + FIELDS_BYTES;
pub const ROUND_ONE_BYTES: usize = 135;
pub const ROUND_TWO_BYTES: usize = 65;
pub const VIEW_COMMITMENT_BYTES: usize = 32;
pub const VIEW_REVEAL_BYTES: usize = 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Encoding,
    Scope,
    Authentication,
}

/// Implemented by the trusted device's Ed25519 verifier.
pub trait VerifyIdentity {
    fn verify(&self, identity: &[u8], message: &[u8], signature: &[u8; 64]) -> bool;
}

#[derive(Clone, Copy)]
pub struct Ceremony<'a> {
    roster: &'a Roster<'a>,
    roster_hash: &'a [u8; 32],
    suite: Suite,
    ceremony_id: &'a [u8],
}

impl<'a> Ceremony<'a> {
    /// The caller checks the roster against device pairing evidence and computes the hash locally.
    pub fn from_roster(roster: &'a Roster<'a>, roster_hash: &'a [u8; 32], suite: Suite) -> Self {
        Self {
            roster,
            roster_hash,
            suite,
            ceremony_id: roster.ceremonies()[suite as usize - 1],
        }
    }

    pub fn encode_broadcast(
        &self,
        seat: u8,
        payload: &[u8; ROUND_ONE_BYTES],
    ) -> [u8; HEADER_BYTES + ROUND_ONE_BYTES] {
        self.encode([self.suite as u8, 1, seat, 0], &[0; 32], payload)
    }

    pub fn encode_contribution(
        &self,
        route: &Contribution<'_>,
        payload: &[u8; ROUND_TWO_BYTES],
    ) -> [u8; HEADER_BYTES + ROUND_TWO_BYTES] {
        self.encode(
            [self.suite as u8, 2, route.sender, route.recipient],
            route.transcript,
            payload,
        )
    }

    pub fn encode_view_commitment(
        &self,
        seat: u8,
        transcript: &[u8; 32],
        payload: &[u8; VIEW_COMMITMENT_BYTES],
    ) -> [u8; HEADER_BYTES + VIEW_COMMITMENT_BYTES] {
        self.encode([self.suite as u8, 3, seat, 0], transcript, payload)
    }

    pub fn encode_view_reveal(
        &self,
        route: &Contribution<'_>,
        payload: &[u8; VIEW_REVEAL_BYTES],
    ) -> [u8; HEADER_BYTES + VIEW_REVEAL_BYTES] {
        self.encode(
            [self.suite as u8, 4, route.sender, route.recipient],
            route.transcript,
            payload,
        )
    }

    pub fn verify_view_commitment(
        &self,
        sender: u8,
        transcript: &[u8; 32],
        bytes: &[u8; HEADER_BYTES + VIEW_COMMITMENT_BYTES],
        signature: &[u8; 64],
        crypto: &impl VerifyIdentity,
    ) -> Result<(), Refusal> {
        self.check_header(bytes, sender, 3, 0, transcript, VIEW_COMMITMENT_BYTES)?;
        self.authenticate(sender, bytes, signature, crypto)
    }

    pub fn verify_view_reveal(
        &self,
        route: &Contribution<'_>,
        bytes: &[u8; HEADER_BYTES + VIEW_REVEAL_BYTES],
        signature: &[u8; 64],
        crypto: &impl VerifyIdentity,
    ) -> Result<(), Refusal> {
        if !(1..=3).contains(&route.recipient) || route.recipient == route.sender {
            return Err(Refusal::Scope);
        }
        self.check_header(
            bytes,
            route.sender,
            4,
            route.recipient,
            route.transcript,
            VIEW_REVEAL_BYTES,
        )?;
        self.authenticate(route.sender, bytes, signature, crypto)
    }

    fn encode<const N: usize>(
        &self,
        route: [u8; 4],
        transcript: &[u8; 32],
        payload: &[u8],
    ) -> [u8; N] {
        let mut bytes = [0; N];
        bytes[..RECORD.len()].copy_from_slice(RECORD);
        let fields = &mut bytes[RECORD.len()..];
        fields[..32].copy_from_slice(self.roster_hash);
        fields[32..64].copy_from_slice(self.ceremony_id);
        fields[64..68].copy_from_slice(&route);
        fields[68..100].copy_from_slice(transcript);
        fields[100..].copy_from_slice(payload);
        bytes
    }

    pub fn broadcast<'bytes>(
        &self,
        signer: u8,
        bytes: &'bytes [u8],
        signature: &[u8; 64],
        crypto: &impl VerifyIdentity,
    ) -> Result<Broadcast<'bytes>, Refusal> {
        self.check_header(bytes, signer, 1, 0, &[0; 32], ROUND_ONE_BYTES)?;
        self.authenticate(signer, bytes, signature, crypto)?;
        Ok(Broadcast { signer, bytes })
    }

    /// The caller retains the transcript from the three authenticated broadcast records.
    pub fn contribution<'bytes>(
        &self,
        route: Contribution<'_>,
        bytes: &'bytes [u8],
        signature: &[u8; 64],
        crypto: &impl VerifyIdentity,
    ) -> Result<&'bytes [u8], Refusal> {
        if !(1..=3).contains(&route.recipient)
            || route.recipient == route.sender
            || *route.transcript == [0; 32]
        {
            return Err(Refusal::Scope);
        }
        self.check_header(
            bytes,
            route.sender,
            2,
            route.recipient,
            route.transcript,
            ROUND_TWO_BYTES,
        )?;
        self.authenticate(route.sender, bytes, signature, crypto)?;
        Ok(&bytes[HEADER_BYTES..])
    }

    /// Hash the parts in order inside the device. The payloads are complete canonical broadcasts.
    pub fn transcript_parts<'bytes>(
        &'bytes self,
        broadcasts: [Broadcast<'bytes>; 3],
    ) -> Result<[&'bytes [u8]; 7], Refusal> {
        if broadcasts.map(|item| item.signer) != [1, 2, 3] {
            return Err(Refusal::Scope);
        }
        for broadcast in &broadcasts {
            self.check_header(
                broadcast.bytes,
                broadcast.signer,
                1,
                0,
                &[0; 32],
                ROUND_ONE_BYTES,
            )?;
        }
        Ok([
            TRANSCRIPT,
            self.roster_hash,
            self.ceremony_id,
            match self.suite {
                Suite::Zcash => &[1],
                Suite::Solana => &[2],
            },
            broadcasts[0].payload(),
            broadcasts[1].payload(),
            broadcasts[2].payload(),
        ])
    }

    fn authenticate(
        &self,
        sender: u8,
        bytes: &[u8],
        signature: &[u8; 64],
        crypto: &impl VerifyIdentity,
    ) -> Result<(), Refusal> {
        let seat = self
            .roster
            .seats()
            .find(|seat| seat.number == sender)
            .ok_or(Refusal::Scope)?;
        crypto
            .verify(seat.identity, bytes, signature)
            .then_some(())
            .ok_or(Refusal::Authentication)
    }

    fn check_header(
        &self,
        bytes: &[u8],
        sender: u8,
        round: u8,
        recipient: u8,
        transcript: &[u8; 32],
        payload_bytes: usize,
    ) -> Result<(), Refusal> {
        if bytes.len() != HEADER_BYTES + payload_bytes || !bytes.starts_with(RECORD) {
            return Err(Refusal::Encoding);
        }
        let fields = &bytes[RECORD.len()..];
        if &fields[..32] != self.roster_hash
            || &fields[32..64] != self.ceremony_id
            || fields[64..68] != [self.suite as u8, round, sender, recipient]
            || &fields[68..100] != transcript
        {
            return Err(Refusal::Scope);
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
pub struct Broadcast<'a> {
    signer: u8,
    bytes: &'a [u8],
}

impl<'a> Broadcast<'a> {
    pub fn payload(self) -> &'a [u8] {
        &self.bytes[HEADER_BYTES..]
    }
}

pub struct Contribution<'a> {
    pub sender: u8,
    pub recipient: u8,
    pub transcript: &'a [u8; 32],
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::roster::ROSTER_SIZE;
    use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
    use sha2::{Digest, Sha256};

    struct HostVerifier;

    impl VerifyIdentity for HostVerifier {
        fn verify(&self, identity: &[u8], message: &[u8], signature: &[u8; 64]) -> bool {
            let Ok(key_bytes) = identity.try_into() else {
                return false;
            };
            VerifyingKey::from_bytes(key_bytes).is_ok_and(|key| {
                key.verify_strict(message, &Signature::from_bytes(signature))
                    .is_ok()
            })
        }
    }

    fn roster_bytes(keys: &[SigningKey; 3]) -> [u8; ROSTER_SIZE] {
        let domain = b"Zigs_HardwareRoster_v1\0";
        let mut bytes = [0; ROSTER_SIZE];
        bytes[..domain.len()].copy_from_slice(domain);
        let fields = &mut bytes[domain.len()..];
        fields[..3].copy_from_slice(&[1, 2, 3]);
        fields[3..13].fill(0x20);
        fields[13..45].fill(0x21);
        fields[45..77].fill(0x22);
        for (index, seat) in fields[77..].chunks_exact_mut(98).enumerate() {
            seat[0] = index as u8 + 1;
            seat[1] = if index == 2 { 2 } else { 1 };
            seat[2..34].copy_from_slice(keys[index].verifying_key().as_bytes());
            seat[34..66].fill(4 + index as u8);
            seat[66..98].fill(7 + index as u8);
        }
        bytes
    }

    fn record<const N: usize>(
        context: Ceremony<'_>,
        route: [u8; 3],
        transcript: [u8; 32],
        payload: u8,
    ) -> [u8; N] {
        let mut bytes = [0; N];
        bytes[..RECORD.len()].copy_from_slice(RECORD);
        let fields = &mut bytes[RECORD.len()..];
        fields[..32].copy_from_slice(context.roster_hash);
        fields[32..64].copy_from_slice(context.ceremony_id);
        fields[64] = context.suite as u8;
        fields[65..68].copy_from_slice(&route);
        fields[68..100].copy_from_slice(&transcript);
        fields[100..].fill(payload);
        bytes
    }

    fn transcript_digest(parts: [&[u8]; 7]) -> [u8; 32] {
        let mut hash = Sha256::new();
        for part in parts {
            hash.update(part);
        }
        hash.finalize().into()
    }

    #[test]
    fn transcript_matches_browser_bytes_and_rejects_mixed_chain_broadcasts() {
        let keys = [1, 2, 3].map(|seat| SigningKey::from_bytes(&[seat; 32]));
        let bytes = roster_bytes(&keys);
        let roster = Roster::decode(&bytes).unwrap();
        let roster_hash = Sha256::digest(bytes).into();
        let zcash = Ceremony::from_roster(&roster, &roster_hash, Suite::Zcash);
        let solana = Ceremony::from_roster(&roster, &roster_hash, Suite::Solana);
        let records =
            [1, 2, 3].map(|seat| zcash.encode_broadcast(seat, &[0x41 + seat; ROUND_ONE_BYTES]));
        let broadcasts = [0, 1, 2].map(|index| {
            let signature = keys[index].sign(&records[index]).to_bytes();
            zcash
                .broadcast(index as u8 + 1, &records[index], &signature, &HostVerifier)
                .unwrap()
        });
        let digest = transcript_digest(zcash.transcript_parts(broadcasts).unwrap());
        assert_eq!(
            digest,
            [
                0x9d, 0x18, 0xf0, 0x10, 0x60, 0xb7, 0xdc, 0x0c, 0xed, 0x7d, 0xf0, 0x39, 0x60, 0xa9,
                0xab, 0xcf, 0x74, 0x6f, 0x70, 0xb6, 0xad, 0x8f, 0x2c, 0xf8, 0x52, 0x9a, 0x9a, 0x83,
                0x22, 0x40, 0xc1, 0xe0,
            ]
        );
        assert_eq!(
            solana.transcript_parts(broadcasts).err(),
            Some(Refusal::Scope)
        );
    }

    #[test]
    fn refuses_contributions_for_another_recipient_or_common_transcript() {
        let keys = [1, 2, 3].map(|seat| SigningKey::from_bytes(&[seat; 32]));
        let bytes = roster_bytes(&keys);
        let roster = Roster::decode(&bytes).unwrap();
        let roster_hash = Sha256::digest(bytes).into();
        let ceremony = Ceremony::from_roster(&roster, &roster_hash, Suite::Zcash);
        let bytes =
            record::<{ HEADER_BYTES + ROUND_TWO_BYTES }>(ceremony, [2, 1, 3], [0x43; 32], 0x42);
        let signature = keys[0].sign(&bytes).to_bytes();
        let route = |recipient, transcript| Contribution {
            sender: 1,
            recipient,
            transcript,
        };
        let open = |route, bytes: &[u8]| {
            ceremony
                .contribution(route, bytes, &signature, &HostVerifier)
                .map(|p| p[0])
        };
        assert_eq!(open(route(3, &[0x43; 32]), &bytes), Ok(0x42));
        assert_eq!(open(route(2, &[0x43; 32]), &bytes), Err(Refusal::Scope));
        assert_eq!(open(route(3, &[0x44; 32]), &bytes), Err(Refusal::Scope));
        let mut tampered = bytes;
        tampered[HEADER_BYTES] ^= 1;
        assert_eq!(
            open(route(3, &[0x43; 32]), &tampered),
            Err(Refusal::Authentication)
        );
    }
}
