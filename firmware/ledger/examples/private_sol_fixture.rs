use std::io::{self, Read};

use curve25519_dalek::constants::X25519_BASEPOINT;
use curve25519_dalek::edwards::CompressedEdwardsY;
use hkdf::Hkdf;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;
use zigs_ledger::solana_private::{PublicCrypto, Refusal};
use zigs_ledger::solana_private_statement::build_host_fixture;
use zigs_ledger::solana_receiving::{ReceiveCrypto, Refusal as ReceiveRefusal};

struct HostCrypto;

impl ReceiveCrypto for HostCrypto {
    fn seed_key(&self, seed: &[u8; 32], info: &[&[u8]]) -> Result<Zeroizing<[u8; 32]>, ReceiveRefusal> {
        let mut key = Zeroizing::new([0; 32]);
        Hkdf::<Sha256>::new(None, seed)
            .expand_multi_info(info, key.as_mut())
            .map_err(|_| ReceiveRefusal::Crypto)?;
        Ok(key)
    }

    fn viewing_public_key(&self, viewing_key: &[u8; 32]) -> Result<[u8; 32], ReceiveRefusal> {
        Ok(X25519_BASEPOINT.mul_clamped(*viewing_key).to_bytes())
    }
}

impl PublicCrypto for HostCrypto {
    fn sha256(&self, parts: &[&[u8]]) -> Result<[u8; 32], Refusal> {
        let mut hasher = Sha256::new();
        for part in parts {
            hasher.update(part);
        }
        Ok(hasher.finalize().into())
    }

    fn program_address(&self, program: &[u8; 32], seeds: &[&[u8]]) -> Result<([u8; 32], u8), Refusal> {
        for bump in (0..=u8::MAX).rev() {
            let mut hasher = Sha256::new();
            for seed in seeds {
                hasher.update(seed);
            }
            let candidate: [u8; 32] = hasher
                .chain_update([bump])
                .chain_update(program)
                .chain_update(b"ProgramDerivedAddress")
                .finalize()
                .into();
            if CompressedEdwardsY(candidate).decompress().is_none() {
                return Ok((candidate, bump));
            }
        }
        Err(Refusal::Crypto)
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn parse_key(text: &str) -> [u8; 32] {
    assert_eq!(text.len(), 64, "expected 32-byte hex key");
    let mut out = [0u8; 32];
    for (index, chunk) in text.as_bytes().chunks_exact(2).enumerate() {
        out[index] = u8::from_str_radix(std::str::from_utf8(chunk).unwrap(), 16).unwrap();
    }
    out
}

fn sign_share(input: &str) {
    use std::collections::BTreeMap;
    use frost_ed25519::{
        keys::KeyPackage,
        round1::{SigningCommitments, SigningNonces},
        round2, Identifier, SigningPackage,
    };
    let mut lines = input.lines();
    let digest = parse_key(lines.next().expect("digest hex").trim());
    let key_json = lines.next().expect("keyPackage json");
    let nonces_json = lines.next().expect("nonces json");
    let commits_json = lines.next().expect("commitments json");
    let key: KeyPackage = serde_json::from_str(key_json).expect("key package");
    let nonces_hex: String = serde_json::from_str(nonces_json).expect("nonces hex");
    let mut nonces_bytes = Vec::with_capacity(nonces_hex.len() / 2);
    for chunk in nonces_hex.as_bytes().chunks_exact(2) {
        nonces_bytes.push(u8::from_str_radix(std::str::from_utf8(chunk).unwrap(), 16).unwrap());
    }
    let nonces = SigningNonces::deserialize(&nonces_bytes[32..]).expect("nonces");
    let raw_commits: BTreeMap<String, String> =
        serde_json::from_str(commits_json).expect("commitments map");
    let mut map = BTreeMap::new();
    for (seat, hex_val) in raw_commits {
        let id = Identifier::try_from(seat.parse::<u16>().expect("seat")).expect("id");
        let mut bytes = Vec::with_capacity(hex_val.len() / 2);
        for chunk in hex_val.as_bytes().chunks_exact(2) {
            bytes.push(u8::from_str_radix(std::str::from_utf8(chunk).unwrap(), 16).unwrap());
        }
        let commit = SigningCommitments::deserialize(&bytes).expect("commit bytes");
        map.insert(id, commit);
    }
    let pkg = SigningPackage::new(map, &digest);
    let share = round2::sign(&pkg, &nonces, &key).expect("round2 sign");
    println!("{}", hex(&share.serialize()));
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    if std::env::args().any(|arg| arg == "--share") {
        sign_share(&input);
        return;
    }
    let mut parts = input.split_whitespace();
    let group = parse_key(parts.next().expect("group key hex"));
    let viewing_seed = parse_key(parts.next().expect("viewing seed hex"));
    let fixture = build_host_fixture(&HostCrypto, &group, &viewing_seed)
        .expect("build private SOL fixture");
    println!(
        "{{\"payer\":\"{}\",\"proposalExpiry\":{},\"transactExpiry\":{},\"blindingSeed\":\"{}\",\
\"outputs\":[\"change\",\"payee\"],\"payee\":\"{}\",\"amount\":{},\"change\":{},\
\"notes\":[{{\"amount\":{},\"blinding\":\"{}\"}}],\"proposalAddress\":\"{}\",\
\"proposalData\":\"{}\",\"transactBytes\":\"{}\",\"approvalDigest\":\"{}\",\
\"recipientHex\":\"{}\"}}",
        hex(&fixture.payer),
        fixture.proposal_expiry,
        fixture.transact_expiry,
        hex(&fixture.blinding_seed),
        hex(&fixture.payee),
        fixture.amount,
        fixture.change,
        fixture.note_amount,
        hex(&fixture.note_blinding),
        hex(&fixture.proposal_address),
        hex(&fixture.proposal_data),
        hex(&fixture.transact_bytes),
        hex(&fixture.approval_digest),
        fixture.recipient_hex,
    );
}
