# Public ZEC balance of a wallet: design

Status: proposal. No code in this change. Phase 5 of the private / public balances work.
Each later step is its own pull request and needs human security review before merge.

## Goal

Give every v3 Zigs wallet a real, user-selectable public ZEC balance alongside its private
(Ironwood) ZEC balance, using the wallet's existing approval rule (`t` of `n` devices):

- **Hold & view** public ZEC on Overview (already shown in Phase 2).
- **Make private** (public ZEC → private ZEC, already works via sweep).
- **Make public** (private ZEC → public ZEC, to the wallet's own group transparent address).
- **Send from public ZEC** (public ZEC → any transparent or shielded ZEC address).
- **Receive public ZEC** (Private | Public switch on Receive → ZEC, matching SOL and USDC).

No new smart contract or new wallet key ceremony is needed.

## What exists today

| Fact | Source |
| --- | --- |
| Every v3 wallet has a deterministic ZIP-48 `t`-of-`n` P2SH `sortedmulti` transparent address (`t3…` mainnet, `t2…` testnet), derived from each seat's FROST `key_package` (`Zigs_P2shSeed_v1`, or `Zigs_P2shSeed_v2` with seat identifier when `t = 1`) | `wasm/src/p2sh.rs` |
| Each device publishes its signed BIP-388 key info expression at `groups/<gid>/p2sh/<seat>` and pins the first key seen per seat in `zf-signpins` (`p2sh:<gid>:<net>:<seat>`); every device derives the address locally once all `n` keys are present | `web/app-taddress.js` |
| Public ZEC UTXOs and total balance are read via `Z.transparentUtxos(url, address)` and already feed Overview's split bar | `web/app-taddress.js`, `web/app-balance-sides.js` |
| **Make private** already exists: `build_sweep` / `sweep_check` / `sweep_sign` / `sweep_finish` sweeps up to `MAX_SWEEP_INPUTS` (50) UTXOs (skipping dust) from the group P2SH address to the wallet's external Ironwood address under `t` ECDSA signatures (`SighashType::ALL`) and Halo2 proving | `wasm/src/p2sh.rs`, `web/app-sweep.js` |
| **Shielded → transparent outputs** already exist in `wasm/src/lib.rs`: `payee_address` / `chain::parse_to` accepts both P2PKH and P2SH transparent addresses (`To::Transparent`), `build_ironwood_pczt` calls `builder.add_transparent_output(t, az)`, and `inspect_pczt` lists transparent outputs | `wasm/src/lib.rs` |
| **Send from public ZEC** does not exist: `check_sweep` rejects any transparent output (`p.transparent().outputs().is_empty()`) and requires the single Ironwood output to pay the wallet's own external address | `wasm/src/p2sh.rs` |
| **Receive public ZEC** is currently buried in a collapsed `<details>` (`taddressSection`) labeled "Public address and swap refunds" | `web/app-taddress.js` |

## Design

### 1. The address (no key or ceremony change)

The wallet's public ZEC address stays its existing ZIP-48 P2SH `sortedmulti` address
(`groupTaddress()`). Backups, safety numbers, key-pinning (`zf-signpins`), and the `t`-of-`n`
approval rule do not change. If fewer than `n` devices have published their `p2sh/<seat>` key,
the UI shows the existing waiting state (`k of n devices published their key`) rather than
falling back to a single-device address.

### 2. Make public: private ZEC → group P2SH address (no WASM change)

Because `build_ironwood_pczt` already supports `To::Transparent` for P2SH addresses (`t3…` /
`t2…`), Make public needs **no changes to `wasm/`**:

- From Overview's Move dialog (`dir = "public"`, `asset = "zec"`), once `groupTaddress().address`
  is ready, prefill the existing shielded ZEC Send flow with the recipient **locked** to
  `groupTaddress().address` (matching Phase 3's locked Make public SOL flow).
- Every device reviews and approves the payment through the existing FROST / RedPallas
  approval screen, which already displays the transparent destination and public-on-chain
  disclosure (`ZEC_EXPOSURE` / `"The recipient address and amount are public on chain."`).
- If `groupTaddress()` is not ready (older non-v3 wallet, missing seat keys, or key-pin
  mismatch), Move explains why instead of offering the action.

### 3. Send from public ZEC (step 2, `wasm/src/p2sh.rs` + rebuilt `web/pkg/`)

Add a general P2SH spend path alongside `sweep` without weakening `check_sweep`:

1. **Builder (`build_p2sh_send`):**
   - Selects UTXOs from `coins` (largest-first, capped at `MAX_SWEEP_INPUTS = 50`, skipping dust)
     until `selected >= amount + fee` under ZIP 317 (`zip317::FeeRule::standard()`).
   - Pays one recipient (`To::Transparent` or `To::Shielded`, rejecting TEX addresses just as
     `chain::parse_to` does; memo allowed only for shielded recipients).
   - If `selected - amount - fee` exceeds the dust/marginal-fee threshold, adds a **change
     output** back to the wallet's own group P2SH address (see Open Question 1).
   - Sets a non-zero `expiry_height` (`terms.expiry`).
2. **Checker (`p2sh_send_check`) and signer (`p2sh_send_sign`):**
   - Verifies `TxVersion::V6`, matching `Network`, non-zero `expiry_height`, no Sapling or
     Orchard parts, and `inputs <= MAX_SWEEP_INPUTS`.
   - Reuses `sweep_inputs` so every input spends only from the group's P2SH address with the
     group's redeem script, `SighashType::ALL`, and no pre-existing signatures.
   - Verifies exact output count: 1 recipient output (`amount`, address, optional memo if
     shielded) + 0 or 1 change output strictly to the group's own P2SH address (or wallet
     shielded address if Option B is chosen).
   - Verifies exact ZIP 317 fee (`total_in - total_out == fee`).
   - Uses a **separate** PCZT digest personalization (`Zigs_P2shSend_01`, distinct from
     `Zigs_SweepMove01`) and enforces `expiry::check(&p, tip)` before signing each input with the
     seat's ZIP-48 key.
3. **Finalizer (`p2sh_send_finish`):**
   - Collects `t` verified distinct-key signature sets (reusing `verified_set` / `append_set` so
     one malformed seat cannot block others).
   - If the transaction has a shielded output, runs Halo2 proving via `finalize`; if it is
     purely transparent-to-transparent, finalizes without Halo2 proving.

### 4. App wiring & Receive (steps 3 and 4, `web/`)

- **Coordination records:** Store public ZEC send proposals under a separate collection
  (`groups/<gid>/p2sh_send/<id>`) with signed documents (`proposal`, `<seat>`, `sent`), keeping
  `groups/<gid>/sweep/` exclusively for Make private.
- **Send page (`web/app-send.js`):** Add a **Pay from** (`Private balance` | `Public balance`)
  switch on Send → ZEC when `groupTaddress().address` is ready (mirroring Phase 3's SOL/USDC
  switch).
- **Approvals & Activity:** Surface pending public ZEC sends in Approvals with each device
  independently verifying the PCZT via `p2sh_send_check`, and show sent public ZEC transactions
  in Activity.
- **Receive (`web/app-send.js`, `web/app-taddress.js`):** Add the **Private | Public** switch to
  Receive → ZEC (defaulting to Private, resetting to Private on close, showing the group P2SH
  address, QR, copy, `zcash:` amount request link, and public-on-chain disclosure). Ship Receive
  last (step 4), only after Send from public ZEC and Make public are verified.

## Security analysis to confirm in review

| Question | Current answer |
| --- | --- |
| Does `sweep` (Make private) change? | No. `check_sweep`, `sweep_sign`, `sweep_finish`, and `Zigs_SweepMove01` keep their exact rules and bytes. Tests must pin this. |
| Can a sweep approval be replayed as a public send (or vice versa)? | No. ZIP 244 binds every ECDSA signature to the exact transaction outputs, values, and scripts; additionally, `p2sh_send_sign` uses `Zigs_P2shSend_01` and a separate Firestore path. |
| Can a proposer divert change to another address? | No. Every approving device runs `p2sh_send_check`, which rejects any second output whose script does not equal the wallet's locally derived group P2SH address (or wallet FVK external/internal address). |
| Can one seat sign twice or block signing? | No. `group_script` enforces `distinct_keys` (`Zigs_P2shSeed_v2` binds seat identifier for `t = 1`), `verified_set` deduplicates by compressed pubkey, and bad signature sets are skipped rather than blocking `t` good seats. |
| Can a malicious relay swap `p2sh/<seat>` keys? | Existing `zf-signpins` key pinning rejects any seat key that changes after first observation and blocks address display. |
| Relay boundary | Unchanged. Devices broadcast finalized transactions to lightwalletd / chain infrastructure; the relay stores signed coordination records only. |
| Privacy | Public ZEC balances, UTXOs, change outputs, and every Move to/from the public address are visible on the Zcash chain. Receive and Send must state this before showing the address or requesting approval. |
| Tor / private-session wallets | Confirm whether `broadcastVerifiedFinal` applies identically to public ZEC sends when `globalThis.zigsTorWallet` is set, matching `app-sweep.js:151-154`. |

## Open questions for human decision before step 2

1. **Change destination for Send from public ZEC:**
   - *Option A (transparent change to group P2SH address):* Pure transparent-to-transparent sends
     need no Halo2 proof (instant finalize), and remaining funds stay on the public side the user
     chose. Trade-off: reuses the group P2SH address on chain.
   - *Option B (shielded change to wallet's internal Ironwood address):* Avoids transparent
     change reuse, but every public send requires ~1 minute of Halo2 proving and moves leftover
     public ZEC into the private balance unexpectedly.
   - Recommendation: **Option A** (transparent change to group P2SH), with a clear note that the
     public address is reused until funds are made private.
2. **Make public ordering:** Because Make public needs no `wasm/` changes, it can ship either
   before step 2 or bundled into step 3 alongside Send from public ZEC. Recommendation: keep step
   2 strictly `wasm/` + Rust tests, and wire Make public + Send from public together in step 3.
3. **Public ZEC in Receive for non-v3 wallets:** Non-v3 wallets have unsigned documents and no
   P2SH address (`app-taddress.js:125`). Receive → ZEC should simply omit the Private | Public
   toggle for non-v3 wallets.

## Steps

| Step | Change | Security-critical files |
| --- | --- | --- |
| 1 | This design note | none |
| 2 | `build_p2sh_send`, `p2sh_send_check`, `p2sh_send_sign`, `p2sh_send_finish`, Rust unit tests on testnet/regtest fixtures, rebuilt `web/pkg/` WASM | `wasm/src/p2sh.rs`, `wasm/src/lib.rs`, `web/pkg/` |
| 3 | App wiring: Make public ZEC (Move dialog), Send from public ZEC (`groups/<gid>/p2sh_send/`), Approvals & Activity integration | `web/app-sweep.js`, `web/app-taddress.js`, `web/app-send.js`, `web/app-balance-sides.js` |
| 4 | Receive public ZEC toggle (Private \| Public on ZEC tab) | none expected |

No step deploys anything, adds a smart contract, or uses real funds in tests.
