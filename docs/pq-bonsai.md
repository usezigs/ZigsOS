# Bonsai receivers for Zigs

## Decision

Keep issuance and public PQ payments off. [ZIP 273](https://zips.z.cash/zip-0273) is a draft that puts these outputs in v7 transactions under NU8. [ZIP 333](https://zips.z.cash/zip-0333) is a draft single-key derivation profile that excludes threshold scripts. A network enabling Ironwood alone does not enable these outputs. The wallet needs verified network activation, compatible consensus rules, signing devices and recovery support before displaying a deposit address.

Bonsai secures spending authorization. The destination, amount and subsequent spend are publicly observable. A combined address can also receive shielded payments. Tell users which route the sender selected and keep the two balances distinct.

## How Zigs handles destinations today

- The WASM lockfile pins `zcash_address` 0.14.0. Its typecode parser classifies `0x04` as unknown, so a generic Revision 2 codec does not establish support for this transparent receiver.
- `wasm/src/chain.rs` resolves a Unified Address to Orchard in `parse_recipient`. The transparent path in `parse_to` handles established transparent destinations. `wasm/src/lib.rs` re-encodes the selected Orchard receiver for comparisons. This normalization loses other receiver data and must not become the storage format for a mixed address.
- Zigs already shows an external Orchard receiver at index zero. Existing wallets should default to a separate PQ-only address when issuance becomes safe. Verify previous disclosures and pre-activation payments before pairing Orchard. An incomplete restore cannot demonstrate that the receiver is fresh.
- `web/recipients.js` saves normalized shielded addresses. `web/payment-request-model.js` restricts the address prefixes it accepts. Keep these restrictions until the engine can supply a typed destination and a verified network. Review `firmware/ledger/src/zcash_review.rs` and native address handling for the same assumptions.

## Phased integration

1. **Read-only compatibility.** Adopt an upstream [ZIP 316 Revision 2](https://zips.z.cash/zip-0316) codec with explicit PQ support. Verify network, checksum, ordering, lengths, expiry and mandatory metadata before selecting a receiver. Preserve the complete address and separately store the selected route. For PQ, require the transparent-enabled Revision 2 family, exactly one `0x04` item of 33 bytes and no P2PKH, P2SH or Sapling item. Producers may pair Orchard. Consumers ignore unknown receiver types. Keep unfamiliar scheme bytes intact during decoding.
2. **Monitoring and recovery.** Store issuance history per network, account and receiver. Import finite incoming viewing key lists, validate index mapping metadata and union historical watch sets without granting new issuance rights. Check the indexer can identify v7 PQ outputs, track spent outpoints and reverse reorgs. Demonstrate restoration from a clean profile before enabling Receive.
3. **Single-key issuance.** Once both specifications are final, follow the [ZIP 274](https://zips.z.cash/zip-0274) signer and ZIP 333 profile. The initial external index is zero. Ask for explicit consent to linked payments before reusing a receiver. Never repurpose an existing transparent key or substitute a single-device address for a multi-device wallet. A threshold wallet needs an independently reviewed derivation, policy agreement and recovery design.
4. **Spending.** Prefer Orchard when available, selecting Ironwood after NU6.3. Require explicit public-payment consent and activated format and scheme support for PQ outputs. The v7 output includes a value, format zero, and the original scheme and 32-byte commitment. Bind these fields and the network to every device's independent review. Reject an unsupported route without substituting a legacy payment. Verify v7 fees, change, dust, scanner results and signer displays against independent upstream vectors on an activated test network.

## Offline checks

Run `node --test audit-tests/pq-bonsai.mjs` from the repository root. These synthetic checks model post-decoding routing and issuance policy. They assume an upstream decoder already validated the container and an independent signer already verified ownership. They do not encode a usable address, generate keys, validate a signature or submit a transaction. No production path calls the model.

## Watch-only import fixtures

`scripts/pq-watch.mjs` models the [ZIP 316](https://zips.z.cash/zip-0316)
Revision 2 incoming viewing key after decoding and authenticating the export
for one account. The regtest source label only separates fixtures. The model
does no authentication and cannot issue addresses. Pass the raw PQ IVK item
data and optional 0xE2 data without their typecodes or lengths.

The model watches every 33-byte receiver. An explicit empty mapping records
no issuance pairs. Omission implies identity positions and is forbidden
alongside legacy transparent items. Reordered exports resolve positions
locally before merging. Conflicts in either direction reject the entire
change. The model never discards an earlier pair. Production integration
still needs authenticated account binding, a durable atomic update and a
separate full viewing key validator that checks child keys, script pattern,
and the initial index-zero issuance restriction for ZIP 48 and ZIP 333.
