# Post-quantum work in Zigs

Start with Ironwood verification. Build the receiver and multi-device paths together before letting a shared wallet accept a deposit. No calendar date, account version or user setting can activate consensus rules.

| Phase | Deliverable | Exit condition |
| --- | --- | --- |
| 1 · Current baseline | [Ironwood inventory](pq-ironwood.md), [receiver research](pq-bonsai.md), [approval prototype](pq-approvals.md), synthetic interoperability tests | Reproduce the engine tests below. Keep all draft functionality outside the released app. |
| 2 · Recovery and parsing | Restore v2/v3 wallets from disposable backups across platforms. Exercise v1 migration and seed accounts independently. Add receiver classification in the shared engine after review. | Check local key provenance, both networks, expiry, mandatory metadata, malformed receivers, mixed pools, change and reorgs. Reject unknown payment routes. Retain the old wallet until migration settles. |
| 3 · Shared policy | Agree an ordered key roster, threshold and exact script on every device. Restore the complete policy from a fresh device. Compare the output commitment independently. | Reviewed key derivation and encrypted backup design for groups, official vectors, independent verifier and signer interoperability. Never infer a group from the single-key profile. |
| 4 · Spending before deposits | Construct and review v7 payments on an isolated compatible network. Exercise signing, submission, scanning, recovery and fee estimation. | All signer combinations, refusal, missing and rotated devices, retry, altered destination, fee changes, offline restore and rollback pass. Show the privacy cost before disclosure. |
| 5 · Network release | Ship verified receive, spend and restore together per network and platform. | Published consensus parameters and activation evidence, compatible node and indexer, audited signer support and explicit human release review. Preserve existing spend and recovery paths if issuance is suspended. |

## Work completed offline

* **Phase 2.** [Restore tests](pq-restore.md) exercise six shared-wallet
  configurations with the real wallet WASM and simulated devices. The Rust
  probe checks receiver combinations, network, mandatory metadata and expiry.
  The [watch-only model](pq-bonsai.md#watch-only-import-fixtures) checks
  mapping conflicts. Cross-platform restore, seed accounts, production
  parsing, authenticated imports and indexer integration remain open.
* **Phase 3.** The [policy harness](pq-approvals.md) preserves enrollment
  order during backup and sorts script keys separately. The Rust suite uses
  the [ZIP 316 complete policy example](https://zips.z.cash/zip-0316) to
  check the ZIP 273 commitment, then repeats the check with the same
  synthetic 2-of-3 body tested in JavaScript. [Encrypted backup checks](pq-backup.md)
  seal and reopen the public policy with the wallet engine. No device generates
  or signs with Bonsai keys.
  The read-only `scripts/pq-export.mjs` fixture parser checks the
  [ZIP 48](https://zips.z.cash/zip-0048) complete and partial Testnet
  examples, preserving cosigner order and incomplete ranges. It accepts
  only network byte 1, 1-of-2 or 2-of-3 policies and at most 64 KiB.
  It does not authenticate exports or authorize setup, change or issuance.
* **Phase 4.** The [payment rehearsal](pq-rehearsal.md) exercises all
  signer pairs and rollback with synthetic inputs. The [bundle tests](pq-bundle.md)
  reconcile the encoded transparent payload with the [draft fee estimate](pq-fees.md)
  and change. A full transaction envelope, independent node validation,
  actual signing, network submission and recovery of funds remain open.

## Reproduce the baseline

Run from the repository root with Node 26 and the engine Rust toolchain.

```sh
node --test audit-tests/pq-bonsai.mjs scripts/pq-*.test.mjs
cargo test --locked --manifest-path wasm/Cargo.toml --test pq_receiver
cargo test --locked --manifest-path wasm/Cargo.toml --lib
```

The test-only inspector takes a synthetic address over standard input. Run
`cargo run --locked --manifest-path wasm/Cargo.toml --example pq_inspect -- testnet`
or choose `mainnet`. It performs local structure checks only, omits the address
from its output, and declines unknown mandatory metadata and inputs over
4096 bytes. For expiry metadata, append four decimal arguments after the
network in order – current height, Unix time in seconds, ordinary transaction
expiry height and estimated height in 24 hours. Supply synthetic values
directly. The probe does not query a node, authorize payment or establish spendability.

The current address dependency retains type 4 as unknown. In a combined
address, the ordinary Orchard decoder can succeed with a malformed PQ item.
The inspector demonstrates why future ZIP 273 support must validate the whole
container before choosing a supported receiver. Keep the existing pre-ZIP 273
wallet behavior until that review. The inspector uses no real wallet secrets.

The ten Node suites run under `scripts/test-fast.sh`. The shipped WASM
fixtures and native tests check separate artifacts. Neither substitutes for
live interoperability or physical signer testing.
