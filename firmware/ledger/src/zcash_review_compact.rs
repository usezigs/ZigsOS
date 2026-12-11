//! Bounded payment data for the Flex. The shape can encode one shielded pool and no other effects.

extern crate alloc;

use alloc::vec::Vec;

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
use zcash_note_encryption::note_bytes::NoteBytesData;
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
            balance,
            count,
        })
    }
}

enum Input {
    Wallet(SpendTarget),
    Dummy(Signature<SpendAuth>),
}

struct Checked {
    inputs: u64,
    actions: Vec<Action<()>>,
    spends: Vec<SpendTarget>,
    dummies: Vec<(VerificationKey<SpendAuth>, Signature<SpendAuth>)>,
    outputs: Vec<Output>,
}

#[inline(never)]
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
    action: &Action<()>,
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
    let alpha = reader.array::<32>()?;
    let randomizer = Option::from(PrimeField::from_repr(alpha)).ok_or(Refusal::Spend)?;
    let randomized = SpendValidatingKey::from(fvk.clone()).randomize(&randomizer);
    if fvk.scope_for_address(&note.recipient()).is_none()
        || note.nullifier(fvk) != *action.nullifier()
        || randomized != *action.rk()
    {
        return Err(Refusal::Spend);
    }
    Ok(Input::Wallet(SpendTarget {
        action: index,
        alpha,
        randomized_key: action.rk().into(),
    }))
}

#[inline(never)]
fn read_action(reader: &mut Reader<'_>) -> Result<Action<()>, Refusal> {
    let cv = ValueCommitment::from_bytes(&reader.array()?)
        .into_option()
        .ok_or(Refusal::Encoding)?;
    let nullifier = Nullifier::from_bytes(&reader.array()?)
        .into_option()
        .ok_or(Refusal::Encoding)?;
    let key = VerificationKey::try_from(reader.array::<32>()?).map_err(|_| Refusal::Encoding)?;
    let cmx = ExtractedNoteCommitment::from_bytes(&reader.array()?)
        .into_option()
        .ok_or(Refusal::Encoding)?;
    Action::from_parts(nullifier, key, cmx, read_ciphertext(reader)?, cv, ())
        .map_err(|_| Refusal::Encoding)
}

#[inline(never)]
fn read_openings(
    reader: &mut Reader<'_>,
    header: &Header,
    action: &Action<()>,
    context: (&FullViewingKey, usize),
) -> Result<(u64, Input, Output), Refusal> {
    let input_value = reader.u64()?;
    let output_value = reader.u64()?;
    let blind = ValueCommitTrapdoor::from_bytes(reader.array()?)
        .into_option()
        .ok_or(Refusal::Fee)?;
    let difference = NoteValue::from_raw(input_value) - NoteValue::from_raw(output_value);
    if ValueCommitment::derive(difference, blind).to_bytes() != action.cv_net().to_bytes() {
        return Err(Refusal::Fee);
    }
    let input = read_input(reader, header, action, context, input_value)?;
    let rho = Rho::from_bytes(&action.nullifier().to_bytes())
        .into_option()
        .ok_or(Refusal::Output)?;
    let note = read_note(reader, output_value, rho, header)?;
    if ExtractedNoteCommitment::from(note.commitment()) != *action.cmx() {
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

#[inline(never)]
fn read_actions(
    reader: &mut Reader<'_>,
    header: &Header,
    fvk: &FullViewingKey,
) -> Result<Checked, Refusal> {
    let mut checked = Checked {
        inputs: 0,
        actions: Vec::with_capacity(header.count),
        spends: Vec::new(),
        dummies: Vec::new(),
        outputs: Vec::with_capacity(header.count),
    };
    for index in 0..header.count {
        let action = read_action(reader)?;
        if checked
            .actions
            .iter()
            .any(|old| old.nullifier() == action.nullifier())
        {
            return Err(Refusal::Spend);
        }
        let (value, input, output) = read_openings(reader, header, &action, (fvk, index))?;
        match input {
            Input::Wallet(target) => checked.spends.push(target),
            Input::Dummy(signature) => checked.dummies.push((action.rk().clone(), signature)),
        }
        checked.inputs = checked.inputs.checked_add(value).ok_or(Refusal::Fee)?;
        checked.actions.push(action);
        checked.outputs.push(output);
    }
    if checked.spends.is_empty() || !reader.is_empty() {
        return Err(Refusal::Encoding);
    }
    Ok(checked)
}

/// Reconstructs all effecting bytes and previews the device-verified payment.
/// The caller supplies the device-enrolled viewing key and an authenticated Testnet tip.
#[inline(never)]
pub fn inspect(bytes: &[u8], fvk: &FullViewingKey, tip: u32) -> Result<Review, Refusal> {
    if bytes.len() > MAX_BYTES {
        return Err(Refusal::Encoding);
    }
    let mut reader = Reader::new(bytes);
    let header = Header::read(&mut reader, tip)?;
    let checked = read_actions(&mut reader, &header, fvk)?;
    inspect_checked(header, checked, fvk)
}

#[inline(never)]
fn inspect_checked(
    header: Header,
    checked: Checked,
    fvk: &FullViewingKey,
) -> Result<Review, Refusal> {
    let Checked {
        inputs,
        actions,
        spends,
        dummies,
        outputs,
    } = checked;
    let bundle = Bundle::from_parts(
        NonEmpty::from_vec(actions).ok_or(Refusal::Encoding)?,
        header.flags,
        header.balance,
        header.anchor,
        EffectsOnly,
        header.bundle_version,
    )
    .map_err(|_| Refusal::Encoding)?;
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
