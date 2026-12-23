//! Test-only ZIP 273 interoperability probes. Never issue these synthetic destinations.
use orchard::keys::{FullViewingKey, Scope, SpendingKey};
use zcash_address::unified::{
    Address as Container, Bech32mZip316, Container as _, Encoding, Revision,
};
use zcash_keys::address::Address;
use zcash_protocol::consensus::Network::{MainNetwork, TestNetwork};

// ZIP 316, Example of PQ IVK derivation (complete ZIP 48 policy), then
// the synthetic 2-of-3 body checked independently by pq-approvals.test.mjs.
#[test]
fn script_commitments_match_receiver_bytes() {
    let vectors: serde_json::Value =
        serde_json::from_str(include_str!("../../scripts/pq-vectors.json")).unwrap();
    for name in ["zip316", "synthetic"] {
        let body = hex::decode(vectors[name]["body"].as_str().unwrap()).unwrap();
        let digest = blake2b_simd::Params::new()
            .hash_length(32)
            .personal(b"ZcashIP273Script")
            .hash(&body);
        assert_eq!(hex::encode(digest.as_bytes()), vectors[name]["commitment"]);
        let mut raw = vec![4, 33, 1];
        raw.extend(digest.as_bytes());
        let encoded = envelope(raw.clone(), "tutest");
        assert_eq!(probe::inspect(&encoded, TestNetwork).unwrap().scheme, 1);
        let (_, _, ua) = Container::decode(&encoded).unwrap();
        assert!(matches!(ua.items().as_slice(),
            [zcash_address::unified::Receiver::Unknown { typecode: 4, data }]
            if data == &raw[2..]));
    }
}

// Current zcash_address treats type 4 as unknown, so its encoder cannot select
// the draft-required transparent prefix. Construct the envelope independently.
fn fixture(orchard: bool, len: usize) -> String {
    custom(orchard, len, "tu", 1, false)
}

fn custom(orchard: bool, len: usize, prefix: &str, scheme: u8, legacy: bool) -> String {
    let mut raw = Vec::new();
    if legacy {
        raw.extend([0, 20]);
        raw.extend([0x42; 20]);
    }
    if orchard {
        let sk = SpendingKey::from_bytes([7; 32]).unwrap();
        let receiver = FullViewingKey::from(&sk).address_at(0u32, Scope::External);
        raw.extend([3, 43]);
        raw.extend(receiver.to_raw_address_bytes());
    }
    raw.extend([4, len as u8, scheme]);
    raw.extend(vec![0x42; len - 1]);
    envelope(raw, prefix)
}

fn envelope(mut raw: Vec<u8>, prefix: &str) -> String {
    let mut padding = [0; 16];
    padding[..prefix.len()].copy_from_slice(prefix.as_bytes());
    raw.extend(padding);
    let bytes = f4jumble::f4jumble(&raw).unwrap();
    bech32::encode::<Bech32mZip316>(bech32::Hrp::parse(prefix).unwrap(), &bytes).unwrap()
}

#[test]
fn draft_receiver_survives_parsing_but_is_not_a_supported_destination() {
    for paired in [false, true] {
        let encoded = fixture(paired, 33);
        let (_, revision, _) = Container::decode(&encoded).unwrap();
        assert_eq!(revision, Revision::R2);
        assert!(Address::decode(&TestNetwork, &encoded).is_none());
        let Some(Address::Unified(ua)) = Address::decode(&MainNetwork, &encoded) else {
            panic!("R2 decoding changed");
        };
        let mut item = vec![0x42; 33];
        item[0] = 1;
        assert_eq!(ua.unknown(), &[(4, item)]);
        assert_eq!(ua.orchard().is_some(), paired);
    }
}

#[test]
fn generic_decoding_is_not_draft_validation() {
    for len in [32, 34] {
        let Some(Address::Unified(ua)) = Address::decode(&MainNetwork, &fixture(true, len)) else {
            panic!("Reassess ZIP 273 support when the address library changes");
        };
        assert_eq!(ua.unknown()[0].1.len(), len);
        assert!(ua.orchard().is_some());
    }
}

#[path = "../examples/pq_inspect.rs"]
mod probe;

#[test]
fn offline_inspector_enforces_the_draft_profile() {
    for paired in [false, true] {
        let encoded = fixture(paired, 33);
        let shape = probe::inspect(&encoded, MainNetwork).unwrap();
        assert_eq!(
            shape,
            probe::Shape {
                scheme: 1,
                paired,
                expiry_height: None,
                expiry_time: None
            }
        );
        assert!(probe::inspect(&encoded, TestNetwork).is_err());
        assert!(probe::inspect(&encoded[..encoded.len() - 1], MainNetwork).is_err());
        for len in [32, 34] {
            assert!(probe::inspect(&fixture(paired, len), MainNetwork).is_err());
        }
    }
}

#[test]
fn separate_networks_and_preserve_unrecognized_scheme_bytes() {
    let test = custom(true, 33, "tutest", 253, false);
    assert_eq!(probe::inspect(&test, TestNetwork).unwrap().scheme, 253);
    assert!(probe::inspect(&test, MainNetwork).is_err());
    let forbidden = custom(true, 33, "tu", 1, true);
    assert_eq!(
        probe::inspect(&forbidden, MainNetwork),
        Err("forbidden receiver combination")
    );
    assert!(probe::inspect(&custom(true, 33, "zu", 1, false), MainNetwork).is_err());
}

fn metadata_fixture(meta: &[u8]) -> String {
    let mut data = vec![4, 33, 1];
    data.extend([0x42; 32]);
    data.extend_from_slice(meta);
    envelope(data, "tutest")
}

#[test]
fn expiry_is_checked_without_changing_transaction_lifetime() {
    let mut meta = vec![0xe0, 4];
    meta.extend(500u32.to_le_bytes());
    meta.extend([0xe1, 8]);
    meta.extend(1000u64.to_le_bytes());
    let shape = probe::inspect(&metadata_fixture(&meta), TestNetwork).unwrap();
    assert_eq!(shape.expiry_height, Some(500));
    assert_eq!(shape.expiry_time, Some(1000));
    assert!(probe::check_window(&shape, 490, 1000, 500, 500).is_ok());
    for (tip, now, tx, limit) in [
        (490, 1001, 500, 500),
        (490, 999, 501, 600),
        (490, 999, 500, 499),
        (501, 999, 502, 600),
        (490, 999, 0, 500),
        (490, 999, 490, 500),
    ] {
        assert!(probe::check_window(&shape, tip, now, tx, limit).is_err());
    }
}

#[test]
fn metadata_policy_is_fail_closed() {
    assert!(probe::inspect(&metadata_fixture(&[0xc1, 1, 1]), TestNetwork).is_ok());
    assert!(probe::inspect(&metadata_fixture(&[0xe2, 1, 1]), TestNetwork).is_err());
    assert!(probe::inspect(&metadata_fixture(&[0xe0, 2, 1, 2]), TestNetwork).is_err());
    assert!(probe::inspect(&metadata_fixture(&[0xe1, 1, 0]), TestNetwork).is_err());
}
