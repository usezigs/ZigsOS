//! An artificial Ironwood funding note whose witness does not come from a chain.

use orchard::{
    keys::{FullViewingKey, Scope},
    note::{NoteVersion, RandomSeed, Rho},
    tree::{MerkleHashOrchard, MerklePath},
    value::NoteValue,
    Anchor, Note,
};

pub const TIP: u32 = 4_500_000;
pub const NOTE: u64 = 1_000_000;
pub const AMOUNT: u64 = 100_000;
pub const FEE: u64 = 10_000;
pub const CHANGE: u64 = NOTE - AMOUNT - FEE;

#[inline(never)]
fn fixture_note(fvk: &FullViewingKey) -> Option<Note> {
    let rho = Rho::from_bytes(&[6; 32]).into_option()?;
    let seed = RandomSeed::from_bytes([7; 32], &rho).into_option()?;
    Note::from_parts(
        fvk.address_at(0u32, Scope::External),
        NoteValue::from_raw(NOTE),
        rho,
        seed,
        NoteVersion::V3,
    )
    .into_option()
}

/// The all-zero synthetic sibling path is deliberately different from a real empty-tree path.
pub fn funded_note(fvk: &FullViewingKey) -> Option<(Note, MerklePath, Anchor)> {
    let note = fixture_note(fvk)?;
    let sibling = MerkleHashOrchard::from_bytes(&[0; 32]).into_option()?;
    let path = MerklePath::from_parts(0, [sibling; 32]);
    let anchor = path.root(note.commitment().into());
    Some((note, path, anchor))
}

#[cfg(feature = "zcash-transaction-fixture")]
/// Avoid copying a full witness onto the small device stack.
#[inline(never)]
pub(crate) fn funding_commitments(
    fvk: &FullViewingKey,
) -> Option<(Anchor, orchard::note::ExtractedNoteCommitment)> {
    use incrementalmerkletree::Hashable;
    let note = fixture_note(fvk)?;
    let sibling = MerkleHashOrchard::from_bytes(&[0; 32]).into_option()?;
    let commitment = note.commitment().into();
    let mut node = MerkleHashOrchard::from_cmx(&commitment);
    for depth in 0..32_u8 {
        node = MerkleHashOrchard::combine(depth.into(), &node, &sibling);
    }
    Some((node.into(), commitment))
}
