const DOMAIN: &[u8] = b"Zigs_HardwareRoster_v1\0";
const PROFILE: [u8; 3] = [1, 2, 3];
const WALLET_AND_CEREMONIES: usize = 10 + 2 * 32;
const SEAT_SIZE: usize = 2 + 3 * 32;
pub const ROSTER_SIZE: usize = DOMAIN.len() + PROFILE.len() + WALLET_AND_CEREMONIES + 3 * SEAT_SIZE;

#[derive(Debug, PartialEq, Eq)]
pub enum RosterError {
    Encoding,
    Seat,
    Key,
    Ceremony,
}

/// The canonical roster in wire order. A decoded roster still needs authentication.
pub struct Roster<'a> {
    encoded: &'a [u8; ROSTER_SIZE],
}

#[derive(Clone, Copy)]
pub struct Seat<'a> {
    pub number: u8,
    pub hardware: bool,
    pub identity: &'a [u8],
    pub zcash_box: &'a [u8],
    pub solana_box: &'a [u8],
}

impl<'a> Roster<'a> {
    pub fn decode(bytes: &'a [u8]) -> Result<Self, RosterError> {
        let encoded: &[u8; ROSTER_SIZE] = bytes.try_into().map_err(|_| RosterError::Encoding)?;
        if encoded[..DOMAIN.len()] != *DOMAIN
            || encoded[DOMAIN.len()..DOMAIN.len() + PROFILE.len()] != PROFILE
        {
            return Err(RosterError::Encoding);
        }
        let roster = Self { encoded };
        let [zec, sol] = roster.ceremonies();
        if empty(roster.wallet_id()) || empty(zec) || empty(sol) || zec == sol {
            return Err(RosterError::Ceremony);
        }
        roster.check_seats()?;
        Ok(roster)
    }

    pub fn encoded(&self) -> &'a [u8] {
        self.encoded
    }

    pub fn wallet_id(&self) -> &'a [u8] {
        let start = DOMAIN.len() + PROFILE.len();
        &self.encoded[start..start + 10]
    }

    pub fn ceremonies(&self) -> [&'a [u8]; 2] {
        let start = DOMAIN.len() + PROFILE.len() + 10;
        [
            &self.encoded[start..start + 32],
            &self.encoded[start + 32..start + 64],
        ]
    }

    pub fn seats(&self) -> impl Iterator<Item = Seat<'a>> {
        self.seat_bytes().map(|bytes| Seat {
            number: bytes[0],
            hardware: bytes[1] == 2,
            identity: &bytes[2..34],
            zcash_box: &bytes[34..66],
            solana_box: &bytes[66..98],
        })
    }

    fn seat_bytes(&self) -> impl Iterator<Item = &'a [u8]> {
        let start = DOMAIN.len() + PROFILE.len() + WALLET_AND_CEREMONIES;
        self.encoded[start..].chunks_exact(SEAT_SIZE)
    }

    fn check_seats(&self) -> Result<(), RosterError> {
        let mut hardware = 0;
        for (index, seat) in self.seat_bytes().enumerate() {
            if seat[0] != index as u8 + 1 || !matches!(seat[1], 1 | 2) {
                return Err(RosterError::Seat);
            }
            hardware += u8::from(seat[1] == 2);
        }
        if hardware != 1 {
            return Err(RosterError::Seat);
        }
        let mut keys: [&[u8]; 9] = [&[]; 9];
        for (index, key) in self
            .seats()
            .flat_map(|seat| [seat.identity, seat.zcash_box, seat.solana_box])
            .enumerate()
        {
            if empty(key) || keys[..index].contains(&key) {
                return Err(RosterError::Key);
            }
            keys[index] = key;
        }
        Ok(())
    }
}

fn empty(bytes: &[u8]) -> bool {
    bytes.iter().all(|byte| *byte == 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEATS: usize = DOMAIN.len() + PROFILE.len() + WALLET_AND_CEREMONIES;

    fn vector() -> [u8; ROSTER_SIZE] {
        let mut bytes = [0; ROSTER_SIZE];
        bytes[..DOMAIN.len()].copy_from_slice(DOMAIN);
        let data = &mut bytes[DOMAIN.len()..];
        let (header, seats) = data.split_at_mut(PROFILE.len() + WALLET_AND_CEREMONIES);
        header[..3].copy_from_slice(&PROFILE);
        header[3..13].fill(0x20);
        header[13..45].fill(0x21);
        header[45..77].fill(0x22);
        for (index, seat) in seats.chunks_exact_mut(SEAT_SIZE).enumerate() {
            let number = index as u8 + 1;
            seat[0] = number;
            seat[1] = if number == 3 { 2 } else { 1 };
            seat[2..34].fill(number);
            seat[34..66].fill(number + 3);
            seat[66..98].fill(number + 6);
        }
        bytes
    }

    #[test]
    fn accepts_the_web_roster_vector() {
        let bytes = vector();
        let roster = Roster::decode(&bytes).unwrap();
        assert_eq!(roster.wallet_id(), &[0x20; 10]);
        assert_eq!(roster.ceremonies(), [&[0x21; 32], &[0x22; 32]]);
        let third = roster.seats().nth(2).unwrap();
        assert_eq!(third.number, 3);
        assert!(third.hardware);
        assert_eq!(third.identity, &[3; 32]);
        assert_eq!(third.zcash_box, &[6; 32]);
        assert_eq!(third.solana_box, &[9; 32]);
    }

    #[test]
    fn refuses_unsupported_profiles_duplicate_seats_and_shared_chain_keys() {
        let mut profile = vector();
        profile[DOMAIN.len()] = 2;
        assert_eq!(Roster::decode(&profile).err(), Some(RosterError::Encoding));

        let mut order = vector();
        order[SEATS + SEAT_SIZE] = 1;
        assert_eq!(Roster::decode(&order).err(), Some(RosterError::Seat));

        let mut reused = vector();
        reused[SEATS + 66..SEATS + SEAT_SIZE].fill(4);
        assert_eq!(Roster::decode(&reused).err(), Some(RosterError::Key));
    }
}
