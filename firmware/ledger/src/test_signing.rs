//! Signing inputs and wire layout for the reserved wallet's non-transaction probe.

use crate::{
    dkg_box::Suite,
    proposal::{Path, ProposalScope, PROPOSAL_SCOPE_SIZE},
    solana_private::{PublicCrypto, Refusal},
};

const SHARE_DOMAIN: &[u8] = b"Zigs_HardwareTestShare_v1\0";
const SHARE_MESSAGE_SIZE: usize = SHARE_DOMAIN.len() + 32 + 1 + 8 + 2 * 69 + 32;

pub const BEGIN_BYTES: usize = 2 + 8 + 64;
pub const FINISH_BYTES: usize = 8 + 69 + 64;
pub const SOLANA_TEST_MESSAGE: &[u8] = b"\xffZigs_Flex_Solana_FROST_Test_v1\0";
pub const ZCASH_TEST_MESSAGE: &[u8] = b"Zigs_Flex_Zcash_NON_TX_Test_v1\0";
pub const ZCASH_TEST_ALPHA: [u8; 32] = {
    let mut alpha = [0; 32];
    alpha[0] = 1;
    alpha
};

pub fn scope_digest(crypto: &impl PublicCrypto, suite: Suite) -> Result<[u8; 32], Refusal> {
    crypto.sha256(&[match suite {
        Suite::Zcash => ZCASH_TEST_MESSAGE,
        Suite::Solana => SOLANA_TEST_MESSAGE,
    }])
}

pub fn scope(
    crypto: &impl PublicCrypto,
    suite: Suite,
    pair: [u8; 2],
    generation: u64,
    bindings: [&[u8; 32]; 3],
) -> Result<[u8; PROPOSAL_SCOPE_SIZE], Refusal> {
    let [roster, group, digest] = bindings;
    let suite_id = [suite as u8];
    let proposal = crypto.sha256(&[b"Zigs_TestSigningProposal_v1\0", &suite_id])?;
    let attempt = crypto.sha256(&[
        b"Zigs_TestSigningAttempt_v1\0",
        &suite_id,
        roster,
        &pair,
        &generation.to_be_bytes(),
    ])?;
    let path = match suite {
        Suite::Zcash => Path::ShieldedZcash,
        Suite::Solana => Path::PublicSolana,
    };
    Ok(ProposalScope::encode(
        path,
        [roster, &proposal, &attempt, group, digest],
        pair,
    ))
}

// Bind a public share to the nonce generation and both exact commitments. The caller
// aggregates and verifies the FROST result against the enrolled group and fixed message.
pub fn share_message(
    scope: &[u8; 32],
    seat: u8,
    generation: u64,
    commitments: &[[u8; 69]; 2],
    share: &[u8; 32],
) -> [u8; SHARE_MESSAGE_SIZE] {
    let mut bytes = [0; SHARE_MESSAGE_SIZE];
    let length = SHARE_DOMAIN.len();
    bytes[..length].copy_from_slice(SHARE_DOMAIN);
    let data = &mut bytes[length..];
    data[..32].copy_from_slice(scope);
    data[32] = seat;
    data[33..41].copy_from_slice(&generation.to_be_bytes());
    data[41..110].copy_from_slice(&commitments[0]);
    data[110..179].copy_from_slice(&commitments[1]);
    data[179..].copy_from_slice(share);
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solana_private::tests::Reference;

    #[test]
    fn author_and_share_records_match_the_browser_vectors() {
        let roster =
            hex::decode("7253283bcd9d1b54dbaa2dd77bb80375f09080b000b7d769da4f0211e57a522b")
                .unwrap()
                .try_into()
                .unwrap();
        let group = Reference.sha256(&[[0x5c; 32].as_ref()]).unwrap();
        let generation = (1 << 53) + 1;
        let vectors = [
            (
                Suite::Zcash,
                "45741ffb026630c0e98452fa27718e604b9667243e9d506344d6d45e2b83f194",
                "5085aebc7aae5dc93047992b7b3a806cbd3887975a14aaee69b9a02b74a976b8",
                "845e6c1ae7d365e374231d72eda9c32b730190f99e8ec7eaff77cd899080155f",
                "07f93e80fb16dfa3bdf8e37113a726b85906792c90a9e2de8aaa7ad1b7a0479c",
            ),
            (
                Suite::Solana,
                "2f90be81372b2f0055c29a1d88ac308805c8af17712dc3723f78428147ddc965",
                "e14a97f1d1aa1a550779cfa2a32193ba0721831a99b99e0c40525ce902f6c9a1",
                "ce1cde36da926a6706a92610510993fb4a9ac1da5207349e1e19dab74777a5dc",
                "9d51fb76a10799f979853392f35f9661f906555e65ba438ae45c988019d116b2",
            ),
        ];
        for (suite, expected_scope, expected_author, expected_payment, expected_share) in vectors {
            let digest = scope_digest(&Reference, suite).unwrap();
            let bytes = scope(
                &Reference,
                suite,
                [1, 3],
                generation,
                [&roster, &group, &digest],
            )
            .unwrap();
            let hash = Reference.sha256(&[&bytes]).unwrap();
            assert_eq!(hex::encode(hash), expected_scope);
            let scope = ProposalScope::decode(&bytes).unwrap();
            let author = scope.author_message(1);
            assert_eq!(
                hex::encode(Reference.sha256(&[&author]).unwrap()),
                expected_author
            );
            let payment = scope.payment_author_message(1, generation).unwrap();
            assert_eq!(
                hex::encode(Reference.sha256(&[&payment]).unwrap()),
                expected_payment
            );
            let share = share_message(&hash, 3, generation, &[[0x91; 69], [0xa3; 69]], &[0x71; 32]);
            assert_eq!(
                hex::encode(Reference.sha256(&[&share]).unwrap()),
                expected_share
            );
        }
    }
}
