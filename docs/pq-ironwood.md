# Ironwood readiness in Zigs

[NU6.3](https://z.cash/upgrade/nu6.3/) activated on Zcash mainnet on 28 July 2026
at height 3,428,143. [ZIP 258](https://zips.z.cash/zip-0258) specifies deployment.
[ZIP 2005](https://zips.z.cash/zip-2005) is Final. There is no January activation
to configure for this pool. Quantum recoverability is a property of the note
construction and key provenance. It does not provide present-day post-quantum
signing or a deployed emergency recovery service. The future recovery procedure
is only outlined in ZIP 2005.

## Phase 1 — Verify the existing engine

Run `node --test scripts/pq-ironwood.test.mjs` from the repository root. It tests
the checked-in web WASM without network access, user keys or broadcasts.

- The eight shared interoperability fixtures in
  `wasm/test-vectors/zip2005_use_qsk.json` exercise both networks and mismatched
  secrets, addresses, wallet versions and networks. These are community fixtures.
  The public package here is a derivation fixture only. It never signs.
- The four native PCZTs in `wasm/src/testdata/sighash-vectors.json` cover V6
  Ironwood across network branches and legacy V5 Orchard. The test compares
  expiry, version, transaction ID and signature digest and rejects a different FVK.
- Native coverage in `wasm/src/lib.rs` includes the activation boundary and
  two-of-three spends. `wasm/src/chain.rs` handles Ironwood scanning.
  Ledger imports `wasm/src/zip2005.rs` and checks shared vectors in
  `firmware/ledger/src/zcash_review.rs`. Run those native suites separately
  before releasing builds. The new WASM tests do not exercise physical hardware,
  prove note recovery, or demonstrate live settlement.

## Phase 2 — Classify wallets and preserve recovery material

| Wallet | Evidence and integration action |
| --- | --- |
| Web groups v2 and v3 | `web/app-dkg.js` uses `walletCreateV2` and `walletVerifyV2` from `wasm/src/ceremony.rs`. The wallet document can be v2 even for a v3 group. Require verification against the local agreed secret and group key before reporting compatibility. |
| Web v1 and legacy CLI | `wasm/src/lib.rs` and `src/wallet.rs` use donor viewing components for these paths. A V6 spend or valid address alone cannot establish recoverability. Offer an explicit transfer to a freshly verified wallet. Never silently replace a viewing key or mutate backups. |
| Personal seed accounts | `wasm/src/account.rs` uses ZIP 32. Verify external and change addresses after seed restoration separately from shared-wallet checks. |
| Unknown or watch-only | Report recovery status as unverified. A viewing key can scan funds without proving recovery custody. |

ZIP 2005's FROST section requires private agreement and consistent key components.
Each signer with the agreed secret can derive the same quantum spending key.
Today's approval threshold cannot be promised for future quantum recovery.
Keep that secret out of the relay, diagnostics, exports of public wallet
documents and unrelated payment systems. Check encrypted backup restoration
and device replacement using disposable fixtures before any user-facing claim.
Use current migration rules for legacy pool balances. Updating software alone
never moves funds.

## Phase 3 — Upgrade only against verified requirements

The CLI and WASM have separate dependency graphs. The current CLI lock uses
Orchard 0.15.5, PCZT 0.8.0-rc.1 and zcash_protocol 0.10.0. WASM uses Orchard
0.16.0, PCZT 0.10.0 and zcash_protocol 0.11.0. Align the CLI in a separately
reviewed change with independent native, web, mobile and hardware checks.
Preserve existing imports, scan birthdays, reorg handling, change detection,
expiry and signing previews across activation boundaries. Test restoration
and a synthetic migration before enabling new wallet creation paths. Never
infer a final recovery transaction format from this ZIP or a calendar date.
