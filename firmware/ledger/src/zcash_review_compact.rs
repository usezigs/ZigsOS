//! Bounded payment data for the Flex. The shape can encode one shielded pool and no other effects.

extern crate alloc;

use alloc::{boxed::Box, vec::Vec};

use ff::PrimeField;
use nonempty::NonEmpty;
use orchard::{
    bundle::{BundleVersion, EffectsOnly, Flags},
    keys::{FullViewingKey, SpendValidatingKey},
    note::{ExtractedNoteCommitment, Nullifier, RandomSeed, Rho, TransmittedNoteCiphertext},
    note_encryption::ENC_CIPHERTEXT_SIZE,
    primitives::redpallas::{Signature, SpendAuth, VerificationKey},
    value::{NoteValue, ValueCommitTrapdoor, ValueCommitment},
    Action, Address, Anchor, Bundle, Note,
};
use zcash_keys::address::UnifiedAddress;
use zcash_note_encryption::{note_bytes::NoteBytesData, OUT_CIPHERTEXT_SIZE};
use zcash_primitives::transaction::{
    txid::{to_txid, TxIdDigester},
    TransactionDigest, TxVersion,
};
use zcash_protocol::{
    consensus::{BranchId, Network, OrchardProtocolRevision},
    value::ZatBalance,
};

use crate::{
    bytes::{Reader, Short},
    zcash_review::{
        check_review_height, recover_outputs, Output, Pool, Refusal, Review, SpendTarget,
        MAX_ACTIONS, MINIMUM_ACTIONS, ZIP_317_MARGINAL_FEE,
    },
};

const MAGIC: [u8; 4] = *b"ZRV1";
const MAX_BYTES: usize = 4_608;
const EFFECT_BYTES: usize = 5 * 32 + ENC_CIPHERTEXT_SIZE + OUT_CIPHERTEXT_SIZE;

impl From<Short> for Refusal {
    fn from(_: Short) -> Self {
        Self::Encoding
    }
}

struct TransactionMetadata {
    version: TxVersion,
    branch: BranchId,
    expiry: u32,
}

type ShieldedEffects = Bundle<EffectsOnly, ZatBalance>;

// Within this format the transaction ID is the signature digest. It cannot represent
// transparent inputs. Reuse the pinned ZIP 244 digester with only the allowed bundle.
#[inline(never)]
fn shielded_sighash(
    metadata: &TransactionMetadata,
    pool: Pool,
    bundle: &ShieldedEffects,
) -> Result<[u8; 32], Refusal> {
    let (version, branch) = (metadata.version, metadata.branch);
    let header_digest = <TxIdDigester as TransactionDigest<pczt::EffectsOnly>>::digest_header(
        &TxIdDigester,
        version,
        branch,
        0,
        metadata.expiry.into(),
    );
    let (orchard_digest, ironwood_digest) = match pool {
        Pool::Orchard => (
            <TxIdDigester as TransactionDigest<pczt::EffectsOnly>>::digest_orchard(
                &TxIdDigester,
                version,
                Some(bundle),
            ),
            None,
        ),
        Pool::Ironwood => (
            None,
            <TxIdDigester as TransactionDigest<pczt::EffectsOnly>>::digest_ironwood(
                &TxIdDigester,
                Some(bundle),
            ),
        ),
    };
    let digests = <TxIdDigester as TransactionDigest<pczt::EffectsOnly>>::combine(
        &TxIdDigester,
        header_digest,
        None,
        None,
        orchard_digest,
        ironwood_digest,
    );
    to_txid(version, branch, &digests)
        .map(|id| *id.as_ref())
        .ok_or(Refusal::Encoding)
}

struct Header {
    metadata: TransactionMetadata,
    pool: Pool,
    bundle_version: BundleVersion,
    flags: Flags,
    anchor: Anchor,
    required_spend: Option<ExtractedNoteCommitment>,
    balance: ZatBalance,
    count: usize,
}

impl Header {
    fn read(reader: &mut Reader<'_>, tip: u32) -> Result<Self, Refusal> {
        if reader.array::<4>()? != MAGIC {
            return Err(Refusal::Encoding);
        }
        let profile = reader.array::<2>()?;
        let branch = BranchId::try_from(reader.u32()?).map_err(|_| Refusal::Network)?;
        let revision = branch.orchard_protocol_revision().ok_or(Refusal::Network)?;
        let (version, pool) = match profile {
            [5, 1] => (TxVersion::V5, Pool::Orchard),
            [6, 1] if revision >= OrchardProtocolRevision::V3 => (TxVersion::V6, Pool::Orchard),
            [6, 2] if revision >= OrchardProtocolRevision::V3 => (TxVersion::V6, Pool::Ironwood),
            _ => return Err(Refusal::Unsupported),
        };
        let bundle_version = match (pool, revision) {
            (Pool::Ironwood, _) => BundleVersion::ironwood_v3(),
            (Pool::Orchard, OrchardProtocolRevision::InsecureV1) => {
                BundleVersion::orchard_insecure_v1()
            }
            (Pool::Orchard, OrchardProtocolRevision::V2) => BundleVersion::orchard_v2(),
            (Pool::Orchard, _) => BundleVersion::orchard_v3(),
        };
        let expiry = reader.u32()?;
        check_review_height(branch, expiry, tip)?;
        let flags = Flags::from_byte(reader.u8()?, bundle_version).ok_or(Refusal::Unsupported)?;
        if !flags.spends_enabled() || !flags.outputs_enabled() || !flags.cross_address_enabled() {
            return Err(Refusal::Unsupported);
        }
        let balance =
            ZatBalance::try_from(i64::from_le_bytes(reader.array()?)).map_err(|_| Refusal::Fee)?;
        let anchor = Anchor::from_bytes(reader.array()?)
            .into_option()
            .ok_or(Refusal::Encoding)?;
        let count = usize::from(reader.u8()?);
        if !(MINIMUM_ACTIONS..=MAX_ACTIONS).contains(&count) {
            return Err(Refusal::Unsupported);
        }
        Ok(Self {
            metadata: TransactionMetadata {
                version,
                branch,
                expiry,
            },
            pool,
            bundle_version,
            flags,
            anchor,
            required_spend: None,
            balance,
            count,
        })
    }
}

enum Input {
    Wallet(SpendTarget),
    Dummy(Signature<SpendAuth>),
}

struct Checked<'a> {
    inputs: u64,
    action_bytes: Vec<&'a [u8]>,
    spends: Vec<SpendTarget>,
    dummies: Vec<(VerificationKey<SpendAuth>, Signature<SpendAuth>)>,
    outputs: Vec<Output>,
}

fn read_ciphertext(reader: &mut Reader<'_>) -> Result<TransmittedNoteCiphertext, Refusal> {
    Ok(TransmittedNoteCiphertext {
        epk_bytes: reader.array()?,
        enc_ciphertext: NoteBytesData(reader.array::<ENC_CIPHERTEXT_SIZE>()?),
        out_ciphertext: reader.array()?,
    })
}

#[inline(never)]
fn read_note(
    reader: &mut Reader<'_>,
    value: u64,
    rho: Rho,
    header: &Header,
) -> Result<Note, Refusal> {
    let address = Address::from_raw_address_bytes(&reader.array()?)
        .into_option()
        .ok_or(Refusal::Encoding)?;
    let seed = RandomSeed::from_bytes(reader.array()?, &rho)
        .into_option()
        .ok_or(Refusal::Encoding)?;
    Note::from_parts(
        address,
        NoteValue::from_raw(value),
        rho,
        seed,
        header.bundle_version.note_version(),
    )
    .into_option()
    .ok_or(Refusal::Encoding)
}

#[inline(never)]
fn read_input(
    reader: &mut Reader<'_>,
    header: &Header,
    effect: &EffectHeader,
    context: (&FullViewingKey, usize),
    value: u64,
) -> Result<Input, Refusal> {
    if value == 0 {
        return Ok(Input::Dummy(Signature::from(reader.array()?)));
    }
    let (fvk, index) = context;
    let rho = Rho::from_bytes(&reader.array()?)
        .into_option()
        .ok_or(Refusal::Spend)?;
    let note = read_note(reader, value, rho, header)?;
    if header
        .required_spend
        .is_some_and(|cmx| ExtractedNoteCommitment::from(note.commitment()) != cmx)
    {
        return Err(Refusal::Spend);
    }
    let alpha = reader.array::<32>()?;
    let randomizer = Option::from(PrimeField::from_repr(alpha)).ok_or(Refusal::Spend)?;
    let randomized = SpendValidatingKey::from(fvk.clone()).randomize(&randomizer);
    if fvk.scope_for_address(&note.recipient()).is_none()
        || note.nullifier(fvk) != effect.nullifier
        || randomized != effect.key
    {
        return Err(Refusal::Spend);
    }
    Ok(Input::Wallet(SpendTarget {
        action: index,
        alpha,
        randomized_key: (&effect.key).into(),
    }))
}

// The note checks only need the small effect header. Keep the ciphertext
// and full Action out of the stack while reconstructing the nullifier.
struct EffectHeader {
    cv: ValueCommitment,
    nullifier: Nullifier,
    key: VerificationKey<SpendAuth>,
    cmx: ExtractedNoteCommitment,
}

impl EffectHeader {
    #[inline(never)]
    fn read(reader: &mut Reader<'_>) -> Result<Self, Refusal> {
        let cv = ValueCommitment::from_bytes(&reader.array()?)
            .into_option()
            .ok_or(Refusal::Encoding)?;
        let nullifier = Nullifier::from_bytes(&reader.array()?)
            .into_option()
            .ok_or(Refusal::Encoding)?;
        let key =
            VerificationKey::try_from(reader.array::<32>()?).map_err(|_| Refusal::Encoding)?;
        let cmx = ExtractedNoteCommitment::from_bytes(&reader.array()?)
            .into_option()
            .ok_or(Refusal::Encoding)?;
        Ok(Self {
            cv,
            nullifier,
            key,
            cmx,
        })
    }
}

#[inline(never)]
fn read_action(reader: &mut Reader<'_>) -> Result<Box<Action<()>>, Refusal> {
    let effect = EffectHeader::read(reader)?;
    Action::from_parts(
        effect.nullifier,
        effect.key,
        effect.cmx,
        read_ciphertext(reader)?,
        effect.cv,
        (),
    )
    .map(Box::new)
    .map_err(|_| Refusal::Encoding)
}

#[inline(never)]
fn read_openings(
    reader: &mut Reader<'_>,
    header: &Header,
    effect: &EffectHeader,
    context: (&FullViewingKey, usize),
) -> Result<(u64, Input, Output), Refusal> {
    let input_value = reader.u64()?;
    let output_value = reader.u64()?;
    let blind = ValueCommitTrapdoor::from_bytes(reader.array()?)
        .into_option()
        .ok_or(Refusal::Fee)?;
    let difference = NoteValue::from_raw(input_value) - NoteValue::from_raw(output_value);
    if ValueCommitment::derive(difference, blind).to_bytes() != effect.cv.to_bytes() {
        return Err(Refusal::Fee);
    }
    let input = read_input(reader, header, effect, context, input_value)?;
    let rho = Rho::from_bytes(&effect.nullifier.to_bytes())
        .into_option()
        .ok_or(Refusal::Output)?;
    let note = read_note(reader, output_value, rho, header)?;
    if ExtractedNoteCommitment::from(note.commitment()) != effect.cmx {
        return Err(Refusal::Output);
    }
    Ok((
        input_value,
        input,
        Output {
            index: context.1,
            address: note.recipient(),
            value: output_value,
        },
    ))
}

// Keep the full bundle allocation out of note validation, where the pinned
// Orchard nullifier hash needs its scratch memory.
#[inline(never)]
fn read_opened_action<'a>(
    reader: &mut Reader<'a>,
    header: &Header,
    context: (&FullViewingKey, usize),
    checked: &mut Checked<'a>,
) -> Result<(), Refusal> {
    let effects = reader.take(EFFECT_BYTES)?;
    let effect = EffectHeader::read(&mut Reader::new(effects))?;
    let (value, input, output) = read_openings(reader, header, &effect, context)?;
    match input {
        Input::Wallet(target) => checked.spends.push(target),
        Input::Dummy(signature) => checked.dummies.push((effect.key, signature)),
    }
    checked.inputs = checked.inputs.checked_add(value).ok_or(Refusal::Fee)?;
    checked.outputs.push(output);
    checked.action_bytes.push(effects);
    Ok(())
}

#[inline(never)]
fn read_actions<'a>(
    reader: &mut Reader<'a>,
    header: &Header,
    fvk: &FullViewingKey,
) -> Result<Checked<'a>, Refusal> {
    let mut checked = Checked {
        inputs: 0,
        action_bytes: Vec::with_capacity(header.count),
        spends: Vec::with_capacity(header.count),
        dummies: Vec::with_capacity(header.count),
        outputs: Vec::with_capacity(header.count),
    };
    for index in 0..header.count {
        read_opened_action(reader, header, (fvk, index), &mut checked)?;
    }
    if checked.spends.is_empty() || !reader.is_empty() {
        return Err(Refusal::Encoding);
    }
    Ok(checked)
}

#[inline(never)]
fn append_effect(effects: &mut NonEmpty<Action<()>>, bytes: &[u8]) -> Result<(), Refusal> {
    let action = read_action(&mut Reader::new(bytes))?;
    if effects
        .iter()
        .any(|old| old.nullifier() == action.nullifier())
    {
        return Err(Refusal::Spend);
    }
    effects.push(*action);
    Ok(())
}

/// Reconstructs all effecting bytes and previews the device-verified payment.
/// The caller supplies the device-enrolled viewing key and an authenticated Testnet tip.
pub fn inspect(bytes: &[u8], fvk: &FullViewingKey, tip: u32) -> Result<Review, Refusal> {
    prepare(bytes, fvk, tip, None)?.finish(fvk)
}

#[cfg(feature = "payment-signing")]
pub fn prepare_live(
    bytes: &[u8],
    fvk: &FullViewingKey,
    tip: u32,
) -> Result<PreparedReview, Refusal> {
    prepare(bytes, fvk, tip, None)
}

/// The fixture command can spend only the artificial note under its fabricated witness.
#[cfg(feature = "zcash-transaction-fixture")]
#[inline(never)]
pub fn inspect_synthetic(bytes: &[u8], fvk: &FullViewingKey) -> Result<Review, Refusal> {
    prepare_synthetic(bytes, fvk)?.finish(fvk)
}

#[cfg(feature = "zcash-transaction-fixture")]
pub fn prepare_synthetic(bytes: &[u8], fvk: &FullViewingKey) -> Result<PreparedReview, Refusal> {
    let funding = crate::zcash_synthetic::funding_commitments(fvk).ok_or(Refusal::Spend)?;
    prepare(bytes, fvk, crate::zcash_synthetic::TIP, Some(funding))
}

#[inline(never)]
fn prepare(
    bytes: &[u8],
    fvk: &FullViewingKey,
    tip: u32,
    required: Option<(Anchor, ExtractedNoteCommitment)>,
) -> Result<PreparedReview, Refusal> {
    if bytes.len() > MAX_BYTES {
        return Err(Refusal::Encoding);
    }
    let mut reader = Reader::new(bytes);
    let mut header = Header::read(&mut reader, tip)?;
    if let Some((anchor, commitment)) = required {
        if header.pool != Pool::Ironwood || header.anchor.to_bytes() != anchor.to_bytes() {
            return Err(Refusal::Spend);
        }
        header.required_spend = Some(commitment);
    }
    let checked = read_actions(&mut reader, &header, fvk)?;
    let bundle = reconstruct_bundle(&header, &checked.action_bytes)?;
    Ok(PreparedReview {
        header,
        bundle,
        inputs: checked.inputs,
        spends: checked.spends,
        dummies: checked.dummies,
        outputs: checked.outputs,
    })
}

// Release the bundle-construction stack before opening the encrypted notes.
#[inline(never)]
fn reconstruct_bundle(
    header: &Header,
    action_bytes: &[&[u8]],
) -> Result<Box<ShieldedEffects>, Refusal> {
    let (first, rest) = action_bytes.split_first().ok_or(Refusal::Encoding)?;
    let mut effects = NonEmpty {
        head: *read_action(&mut Reader::new(first))?,
        tail: Vec::with_capacity(rest.len()),
    };
    for bytes in rest {
        append_effect(&mut effects, bytes)?;
    }
    Bundle::from_parts(
        effects,
        header.flags,
        header.balance,
        header.anchor,
        EffectsOnly,
        header.bundle_version,
    )
    .map(Box::new)
    .map_err(|_| Refusal::Encoding)
}

/// Owned effects and verified openings. The upload can be erased before note recovery.
pub struct PreparedReview {
    header: Header,
    bundle: Box<ShieldedEffects>,
    inputs: u64,
    spends: Vec<SpendTarget>,
    dummies: Vec<(VerificationKey<SpendAuth>, Signature<SpendAuth>)>,
    outputs: Vec<Output>,
}

impl PreparedReview {
    #[inline(never)]
    pub fn finish(self, fvk: &FullViewingKey) -> Result<Review, Refusal> {
        let Self {
            header,
            bundle,
            inputs,
            spends,
            dummies,
            outputs,
        } = self;
        let (payment, change, memo) = recover_outputs(&bundle, fvk, &outputs)?;
        let amount = payment.value;
        let fee = inputs
            .checked_sub(amount.checked_add(change).ok_or(Refusal::Fee)?)
            .ok_or(Refusal::Fee)?;
        let required = ZIP_317_MARGINAL_FEE * header.count as u64;
        if fee != required || i64::from(header.balance) != required as i64 {
            return Err(Refusal::Fee);
        }
        let expiry = header.metadata.expiry;
        let pool = header.pool;
        let sighash = shielded_sighash(&header.metadata, pool, &bundle)?;
        drop(bundle);
        for (key, signature) in dummies {
            key.verify(&sighash, &signature)
                .map_err(|_| Refusal::Spend)?;
        }
        let recipient = UnifiedAddress::from_receivers(Some(payment.address), None, None, None)
            .ok_or(Refusal::Output)?
            .encode(&Network::TestNetwork);
        Ok(Review {
            pool,
            recipient,
            amount,
            change,
            fee,
            expiry,
            memo,
            sighash,
            spends,
        })
    }
}

#[cfg(all(test, feature = "zcash-transaction-fixture"))]
mod tests {
    use super::*;

    #[test]
    fn synthetic_review_requires_the_funding_note_even_with_the_expected_anchor() {
        let (metadata, projection) =
            include_bytes!("../vectors/zcash-ironwood-review.bin").split_at(132);
        let tip = u32::from_le_bytes(metadata[..4].try_into().unwrap());
        let fvk = FullViewingKey::from_bytes(metadata[4..100].try_into().unwrap()).unwrap();
        let header = Header::read(&mut Reader::new(projection), tip).unwrap();
        let (_, synthetic_note) = crate::zcash_synthetic::funding_commitments(&fvk).unwrap();
        assert!(inspect(projection, &fvk, tip).is_ok());
        assert!(matches!(
            prepare(projection, &fvk, tip, Some((header.anchor, synthetic_note))),
            Err(Refusal::Spend)
        ));
    }
}
