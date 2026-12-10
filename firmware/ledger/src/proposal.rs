const DOMAIN: &[u8] = b"Zigs_HardwareProposal_v1\0";
const HASHES: usize = 32 * 5;
pub const PROPOSAL_SCOPE_SIZE: usize = DOMAIN.len() + HASHES + 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Path {
    ShieldedZcash = 1,
    PublicSolana = 2,
    PrivateSolana = 3,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ScopeError {
    Encoding,
    UnsupportedPath,
    InvalidPair,
    WrongBinding,
}

/// A parsed scope is still untrusted. The proposal writer's authentication and the device's
/// independent transaction review must succeed before the device can create nonce commitments.
pub struct ProposalScope<'a> {
    encoded: &'a [u8; PROPOSAL_SCOPE_SIZE],
    pub path: Path,
    pair: [u8; 2],
}

impl<'a> ProposalScope<'a> {
    pub fn decode(bytes: &'a [u8]) -> Result<Self, ScopeError> {
        let encoded: &[u8; PROPOSAL_SCOPE_SIZE] =
            bytes.try_into().map_err(|_| ScopeError::Encoding)?;
        if encoded[..DOMAIN.len()] != *DOMAIN {
            return Err(ScopeError::Encoding);
        }
        let path = match encoded[DOMAIN.len() + 32] {
            1 => Path::ShieldedZcash,
            2 => Path::PublicSolana,
            3 => Path::PrivateSolana,
            _ => return Err(ScopeError::UnsupportedPath),
        };
        let [first, second] = [
            encoded[PROPOSAL_SCOPE_SIZE - 2],
            encoded[PROPOSAL_SCOPE_SIZE - 1],
        ];
        if first < 1 || first >= second || second > 3 {
            return Err(ScopeError::InvalidPair);
        }
        let scope = Self {
            encoded,
            path,
            pair: [first, second],
        };
        if scope
            .hashes()
            .iter()
            .any(|hash| hash.iter().all(|byte| *byte == 0))
        {
            return Err(ScopeError::Encoding);
        }
        Ok(scope)
    }

    pub fn encoded(&self) -> &'a [u8] {
        self.encoded
    }

    pub fn selected_pair(&self) -> [u8; 2] {
        self.pair
    }

    pub fn hashes(&self) -> [&'a [u8]; 5] {
        let data = &self.encoded[DOMAIN.len()..];
        [
            &data[..32],
            &data[33..65],
            &data[65..97],
            &data[97..129],
            &data[129..161],
        ]
    }

    pub fn verify_review(&self, review: &TrustedReview<'_>) -> Result<(), ScopeError> {
        let [roster, _, _, group, transaction] = self.hashes();
        if self.path != review.path
            || roster != review.roster_hash
            || group != review.group_key_hash
            || transaction != review.transaction_digest
        {
            return Err(ScopeError::WrongBinding);
        }
        if !self.pair.contains(&review.local_seat) {
            return Err(ScopeError::InvalidPair);
        }
        Ok(())
    }

    pub fn verify_signing_pair(&self, commitments_from: [u8; 2]) -> Result<(), ScopeError> {
        if self.pair != commitments_from {
            return Err(ScopeError::InvalidPair);
        }
        Ok(())
    }
}

/// Values derived by the device from its enrolled wallet and verified transaction bytes.
pub struct TrustedReview<'a> {
    pub roster_hash: &'a [u8; 32],
    pub group_key_hash: &'a [u8; 32],
    pub transaction_digest: &'a [u8; 32],
    pub path: Path,
    pub local_seat: u8,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vector() -> [u8; PROPOSAL_SCOPE_SIZE] {
        let mut bytes = [0; PROPOSAL_SCOPE_SIZE];
        bytes[..DOMAIN.len()].copy_from_slice(DOMAIN);
        let data = &mut bytes[DOMAIN.len()..];
        data[..32].fill(42);
        data[32] = 2;
        data[33..65].fill(43);
        data[65..97].fill(44);
        data[97..129].fill(45);
        data[129..161].fill(46);
        data[161..].copy_from_slice(&[1, 3]);
        bytes
    }

    #[test]
    fn compares_device_review_and_selected_signing_pair() {
        let bytes = vector();
        let scope = ProposalScope::decode(&bytes).unwrap();
        let review = TrustedReview {
            roster_hash: &[42; 32],
            group_key_hash: &[45; 32],
            transaction_digest: &[46; 32],
            path: Path::PublicSolana,
            local_seat: 3,
        };
        assert_eq!(scope.verify_review(&review), Ok(()));
        assert_eq!(scope.verify_signing_pair([1, 3]), Ok(()));
        assert_eq!(
            scope.verify_signing_pair([1, 2]),
            Err(ScopeError::InvalidPair)
        );
        let other_path = TrustedReview {
            path: Path::PrivateSolana,
            ..review
        };
        assert_eq!(
            scope.verify_review(&other_path),
            Err(ScopeError::WrongBinding)
        );
        let other_seat = TrustedReview {
            local_seat: 2,
            ..review
        };
        assert_eq!(
            scope.verify_review(&other_seat),
            Err(ScopeError::InvalidPair)
        );
        let other_message = TrustedReview {
            transaction_digest: &[47; 32],
            ..review
        };
        assert_eq!(
            scope.verify_review(&other_message),
            Err(ScopeError::WrongBinding)
        );
    }
}
