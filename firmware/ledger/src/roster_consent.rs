use crate::{dkg_records::VerifyIdentity, roster::Roster};

const DOMAIN: &[u8] = b"Zigs_HardwareRosterConsent_v1\0";
pub const CONSENT_BYTES: usize = DOMAIN.len() + 32 + 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Pairing,
    InvalidSignature,
}

/// The device sources these keys and routing details from its local candidate, not an APDU.
pub struct PairedSeat<'a> {
    pub wallet_id: &'a [u8; 10],
    pub seat: u8,
    pub identity: &'a [u8; 32],
    pub zcash_box: &'a [u8; 32],
    pub solana_box: &'a [u8; 32],
}

pub fn require_paired_seat(roster: &Roster<'_>, paired: &PairedSeat<'_>) -> Result<(), Refusal> {
    let seat = roster
        .seats()
        .find(|candidate| candidate.number == paired.seat)
        .ok_or(Refusal::Pairing)?;
    if roster.wallet_id() != paired.wallet_id
        || !seat.hardware
        || seat.identity != paired.identity
        || seat.zcash_box != paired.zcash_box
        || seat.solana_box != paired.solana_box
    {
        return Err(Refusal::Pairing);
    }
    Ok(())
}

pub fn consent_bytes(hash: &[u8; 32], seat: u8) -> [u8; CONSENT_BYTES] {
    let mut bytes = [0; CONSENT_BYTES];
    bytes[..DOMAIN.len()].copy_from_slice(DOMAIN);
    bytes[DOMAIN.len()..DOMAIN.len() + 32].copy_from_slice(hash);
    bytes[CONSENT_BYTES - 1] = seat;
    bytes
}

/// The hardware seat must have previously displayed and authorized this specific roster hash.
pub fn verify_all(
    roster: &Roster<'_>,
    hash: &[u8; 32],
    signatures: &[[u8; 64]; 3],
    crypto: &impl VerifyIdentity,
) -> Result<(), Refusal> {
    for (seat, signature) in roster.seats().zip(signatures) {
        if !crypto.verify(seat.identity, &consent_bytes(hash, seat.number), signature) {
            return Err(Refusal::InvalidSignature);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::roster::ROSTER_SIZE;

    struct TestIdentity;

    impl VerifyIdentity for TestIdentity {
        fn verify(&self, identity: &[u8], message: &[u8], signature: &[u8; 64]) -> bool {
            identity[0] == signature[0]
                && message[message.len() - 1] == signature[1]
                && message[DOMAIN.len()] == signature[2]
        }
    }

    fn bytes() -> [u8; ROSTER_SIZE] {
        let domain = b"Zigs_HardwareRoster_v1\0";
        let mut bytes = [0; ROSTER_SIZE];
        bytes[..domain.len()].copy_from_slice(domain);
        let fields = &mut bytes[domain.len()..];
        fields[..3].copy_from_slice(&[1, 2, 3]);
        fields[3..13].fill(0x20);
        fields[13..45].fill(0x21);
        fields[45..77].fill(0x22);
        for (index, slot) in fields[77..].chunks_exact_mut(98).enumerate() {
            slot[0] = index as u8 + 1;
            slot[1] = if index == 2 { 2 } else { 1 };
            slot[2..34].fill(1 + index as u8);
            slot[34..66].fill(4 + index as u8);
            slot[66..98].fill(7 + index as u8);
        }
        bytes
    }

    #[test]
    fn verifies_the_local_pair_and_ordered_enrollment_consents() {
        let bytes = bytes();
        let roster = Roster::decode(&bytes).unwrap();
        let paired = PairedSeat {
            wallet_id: &[0x20; 10],
            seat: 3,
            identity: &[3; 32],
            zcash_box: &[6; 32],
            solana_box: &[9; 32],
        };
        let hash = [0x42; 32];
        let consents = [1, 2, 3].map(|seat| {
            let mut signature = [0; 64];
            signature[..3].copy_from_slice(&[seat, seat, hash[0]]);
            signature
        });
        assert_eq!(require_paired_seat(&roster, &paired), Ok(()));
        assert_eq!(verify_all(&roster, &hash, &consents, &TestIdentity), Ok(()));
        let mut altered = consents;
        altered.swap(0, 1);
        assert_eq!(
            verify_all(&roster, &hash, &altered, &TestIdentity),
            Err(Refusal::InvalidSignature)
        );
        assert_eq!(
            verify_all(&roster, &[0x41; 32], &consents, &TestIdentity),
            Err(Refusal::InvalidSignature)
        );
        let substitute = PairedSeat {
            zcash_box: &[5; 32],
            ..paired
        };
        assert_eq!(
            require_paired_seat(&roster, &substitute),
            Err(Refusal::Pairing)
        );
    }
}
