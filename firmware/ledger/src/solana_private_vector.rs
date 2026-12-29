//! Published private-payment fixture used by the standalone review image.

use crate::{
    bytes::Reader,
    solana_private::PublicCrypto,
    solana_private_statement::{
        inspect, OwnedNote, Plan, Role, ShieldedRecipient, Statement, Wallet,
    },
};

const METADATA_BYTES: usize = 6 * 32 + 31 + 99 + 3 * 8;
const VECTOR: &[u8] = include_bytes!("../vectors/private-sol-change.bin");

/// Review the exact SDK fixture with the device's hashing implementation.
pub fn review_fixture(crypto: &impl PublicCrypto) -> Option<Statement> {
    let (metadata, wire) = VECTOR.split_at_checked(METADATA_BYTES)?;
    let mut reader = Reader::new(metadata);
    let owner = reader.array().ok()?;
    let nullifier = reader.array().ok()?;
    let viewing = reader.array().ok()?;
    let recipient = ShieldedRecipient::read(&mut reader).ok()?;
    let notes = [OwnedNote {
        amount: reader.u64().ok()?,
        blinding: reader.array().ok()?,
    }];
    let amount = reader.u64().ok()?;
    let expiry = reader.u64().ok()?;
    let blinding = reader.array().ok()?;
    let private = reader.array::<32>().ok()?;
    let external = reader.array::<32>().ok()?;
    let wallet = Wallet {
        owner: &owner,
        nullifier_secret: &nullifier,
        viewing_key: &viewing,
        notes: &notes,
    };
    let plan = Plan {
        payee: &recipient,
        amount,
        expiry,
        blinding_seed: &blinding,
        outputs: [Role::Change, Role::Payee],
    };
    let reviewed = inspect(crypto, &wallet, &plan, wire).ok()?;
    if reviewed.recipient != recipient
        || reviewed.amount != amount
        || reviewed.change != notes[0].amount.checked_sub(amount)?
        || reviewed.private_hash != private
        || reviewed.external_hash != external
    {
        return None;
    }
    Some(reviewed)
}

#[cfg(test)]
mod tests {
    #[test]
    fn reviews_the_sdk_fixture_selected_for_the_device() {
        let reviewed = super::review_fixture(&crate::solana_private::tests::Reference).unwrap();
        assert_eq!(reviewed.amount, 2_000_000);
        assert_eq!(reviewed.change, 3_000_000);
    }
}
