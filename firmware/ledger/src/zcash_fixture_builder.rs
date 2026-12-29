//! Host builder for the disposable Ironwood payment fixture.

use orchard::{
    keys::{FullViewingKey, Scope, SpendingKey},
    tree::MerklePath,
    Anchor, Note,
};
use pczt::{
    roles::{creator::Creator, io_finalizer::IoFinalizer},
    Pczt,
};
use rand::{rngs::StdRng, SeedableRng};
use zcash_primitives::transaction::{
    builder::{BuildConfig, Builder, BundlePadding},
    fees::zip317,
};
use zcash_protocol::{consensus::Network, memo::MemoBytes, value::Zatoshis};

use super::zcash_synthetic::{AMOUNT, CHANGE, TIP};

pub fn build_payment(fvk: &FullViewingKey, funding: (Note, MerklePath, Anchor)) -> Pczt {
    let mut rng = StdRng::seed_from_u64(44);
    let (note, path, anchor) = funding;
    let mut builder = Builder::new(
        Network::TestNetwork,
        (TIP + 1).into(),
        BuildConfig::Standard {
            sapling_anchor: None,
            orchard_anchor: None,
            ironwood_anchor: Some(anchor),
            orchard_padding: BundlePadding::DEFAULT,
            ironwood_padding: BundlePadding::DEFAULT,
        },
    )
    .with_expiry_height((TIP + 20).into());
    builder
        .add_ironwood_spend::<zip317::FeeRule>(fvk.clone(), note, path)
        .unwrap();
    let recipient = FullViewingKey::from(&SpendingKey::from_bytes([8; 32]).unwrap());
    for (scope, destination, amount) in [
        (Scope::External, &recipient, AMOUNT),
        (Scope::Internal, fvk, CHANGE),
    ] {
        builder
            .add_ironwood_output::<zip317::FeeRule>(
                Some(fvk.to_ovk(scope)),
                destination.address_at(0u32, scope),
                Zatoshis::from_u64(amount).unwrap(),
                MemoBytes::empty(),
            )
            .unwrap();
    }
    let parts = builder
        .build_for_pczt(&mut rng, &zip317::FeeRule::standard())
        .unwrap()
        .pczt_parts;
    IoFinalizer::new(Creator::build_from_parts(parts).unwrap())
        .finalize_io(&mut rng)
        .unwrap()
}
