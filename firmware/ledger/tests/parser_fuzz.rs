#![cfg(feature = "payment-signing")]

use zigs_ledger::payment_wire::{
    parse_finish_payload, parse_private_solana_body, parse_public_solana_body, parse_zcash_body,
};
use zigs_ledger::proposal::ProposalScope;
use zigs_ledger::roster::Roster;
use zigs_ledger::solana_public::{inspect, ChainView};

struct Lcg(u64);

impl Lcg {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0
    }

    fn fill(&mut self, buf: &mut [u8]) {
        for chunk in buf.chunks_mut(8) {
            let v = self.next_u64().to_le_bytes();
            let n = chunk.len();
            chunk.copy_from_slice(&v[..n]);
        }
    }
}

#[test]
fn fuzz_payment_wire_parsers_never_panic() {
    let mut rng = Lcg(0x5a49_4753_4655_5a5a);
    let mut buf = vec![0u8; 4096];

    for len in 0..=256 {
        rng.fill(&mut buf[..len]);
        let _ = parse_zcash_body(&buf[..len]);
        let _ = parse_public_solana_body(&buf[..len]);
        let _ = parse_private_solana_body(&buf[..len]);
        let _ = parse_finish_payload(&buf[..len], 1);
        let _ = parse_finish_payload(&buf[..len], 2);
        let _ = Roster::decode(&buf[..len]);
        let _ = ProposalScope::decode(&buf[..len]);
    }

    for _ in 0..2000 {
        let len = (rng.next_u64() as usize) % buf.len();
        rng.fill(&mut buf[..len]);
        let _ = parse_zcash_body(&buf[..len]);
        let _ = parse_public_solana_body(&buf[..len]);
        let _ = parse_private_solana_body(&buf[..len]);
        let actions = ((rng.next_u64() as usize) % 6).max(1);
        let _ = parse_finish_payload(&buf[..len], actions);
        let _ = Roster::decode(&buf[..len]);
        let _ = ProposalScope::decode(&buf[..len]);
    }
}

#[test]
fn fuzz_solana_public_inspector_never_panics() {
    let mut rng = Lcg(0x534f_4c50_5542_465a);
    let genesis = [0xce; 32];
    let group = [0x11; 32];
    let payer = [0x22; 32];
    let recipient = [0x66; 32];
    let nonce_account = [0x33; 32];
    let nonce_value = [0x44; 32];
    let nonce_authority = [0x77; 32];
    let chain = ChainView {
        genesis: &genesis,
        group: &group,
        payer: &payer,
        recipient: &recipient,
        nonce_account: &nonce_account,
        nonce_value: &nonce_value,
        nonce_authority: &nonce_authority,
        lamports_per_signature: 5_000,
        source_balance: 50_000_000,
        token_accounts: None,
    };
    let mut buf = vec![0u8; 2048];
    for i in 0..2000 {
        let len = if i < 256 { i } else { (rng.next_u64() as usize) % buf.len() };
        rng.fill(&mut buf[..len]);
        let _ = inspect(&buf[..len], &chain);
    }
}
