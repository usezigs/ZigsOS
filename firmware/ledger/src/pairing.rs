const DOMAIN: &[u8] = b"Zigs_HardwarePair_v1\0";
const PROFILE: [u8; 3] = [1, 2, 3];
pub const REQUEST_SIZE: usize = 3 + 10 + 1 + 32;
pub const KEY_SIZE: usize = 3 * 32;
pub const TRANSCRIPT_SIZE: usize = DOMAIN.len() + REQUEST_SIZE + KEY_SIZE;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PairingError {
    Request,
    Keys,
}

pub struct PairingRequest {
    encoded: [u8; REQUEST_SIZE],
}

impl PairingRequest {
    pub fn decode(bytes: &[u8]) -> Result<Self, PairingError> {
        let encoded: [u8; REQUEST_SIZE] = bytes.try_into().map_err(|_| PairingError::Request)?;
        if encoded[..3] != PROFILE
            || encoded[3..13].iter().all(|byte| *byte == 0)
            || !(1..=3).contains(&encoded[13])
            || encoded[14..].iter().all(|byte| *byte == 0)
        {
            return Err(PairingError::Request);
        }
        Ok(Self { encoded })
    }

    pub fn wallet_id(&self) -> &[u8; 10] {
        self.encoded[3..13].try_into().unwrap()
    }

    pub fn seat(&self) -> u8 {
        self.encoded[13]
    }

    pub fn transcript(&self, keys: &[[u8; 32]; 3]) -> Result<[u8; TRANSCRIPT_SIZE], PairingError> {
        let mut encoded = [0; TRANSCRIPT_SIZE];
        encoded[..DOMAIN.len()].copy_from_slice(DOMAIN);
        let (request, values) = encoded[DOMAIN.len()..].split_at_mut(REQUEST_SIZE);
        request.copy_from_slice(&self.encoded);
        for (index, key) in keys.iter().enumerate() {
            if *key == [0; 32] || keys[..index].contains(key) {
                return Err(PairingError::Keys);
            }
            values[index * 32..(index + 1) * 32].copy_from_slice(key);
        }
        Ok(encoded)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairs_an_independent_identity_and_two_peer_keys_for_one_fresh_challenge() {
        let mut request = [0x42; REQUEST_SIZE];
        request[..3].copy_from_slice(&PROFILE);
        request[13] = 3;
        let pairing = PairingRequest::decode(&request).unwrap();
        let data = pairing.transcript(&[[1; 32], [2; 32], [3; 32]]).unwrap();
        assert_eq!(&data[DOMAIN.len()..DOMAIN.len() + REQUEST_SIZE], &request);
        assert_eq!(&data[data.len() - 32..], &[3; 32]);
        assert_eq!(pairing.transcript(&[[1; 32]; 3]), Err(PairingError::Keys));
        request[13] = 0;
        assert_eq!(
            PairingRequest::decode(&request).err(),
            Some(PairingError::Request)
        );
    }
}
