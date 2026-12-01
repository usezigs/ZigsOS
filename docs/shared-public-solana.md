# Shared public Solana balance of a private wallet: design

Status: proposal. No code in this change. Phase 3 of the private / public balances work.
Each later step is its own pull request and needs human security review before merge.

## Goal

A private wallet also holds public SOL and USDC at one address that the whole wallet controls
under its approval rule. The owner can receive there, send from there, and move funds between
the public and the private balance ("Make private", "Make public"). No new on-chain program.

## What exists today

| Fact | Source |
| --- | --- |
| Every Solana wallet has one Ed25519 FROST group key from the second DKG | `ZOLANA.md` 4.1 |
| A public ("plain") wallet uses that group key as an ordinary System account; USDC sits in its associated token account; no Zigs program is involved | `wasm-sol/src/plain.rs` |
| The plain signer accepts five intents: create nonce, send SOL, send token, enable token, cancel | `PlainIntent` in `wasm-sol/src/plain.rs` |
| The plain signer signs only for a wallet whose label is `devnet-plain` or `mainnet-plain`; the digest hashes that label | `wasm-sol/src/plain_sign.rs` |
| In a private wallet the group key signs the 32-byte approval digest `SHA-256("Zigs_SolApproval_v1" ‖ genesis ‖ program ‖ proposal ‖ body)`, which cannot parse as a Solana message | `wasm-sol/src/program.rs` |
| Add SOL (`Intent::Shield`) is a pool deposit whose source and only signer is the fee key of one device; the group does not approve it | `wasm-sol/src/intent.rs`, `template.rs` |
| A withdrawal from the private balance pays any public recipient and needs the approvals of the wallet | `Intent::Withdrawal` |
| The page treats the two modes as exclusive: "a private wallet never falls back to plain" | `web/app-sol.js`, `solMode` |

## Design

### The address

The shared public address of a private wallet is its existing group key, used as a System
account, exactly as in a plain wallet. No second ceremony and no new key: the roster, the safety
number and the backups stay as they are. The address is new to the user, so it is shown only
after step 3 below works end to end.

### Signer (step 2, `wasm-sol`)

1. **A third plain wallet row for each cluster**: plain rules for the group key of a private
   wallet. It gets its own label (`devnet-private-public`, `mainnet-private-public`) so its
   digest never equals the digest of a plain wallet or of a pool message. The pins carry the
   same three values (wallet, group key, payer).
2. **The existing five plain intents** apply unchanged to that row.
3. **One new plain intent, "make private"** (`ShieldSol { k, nonce, lamports }`): advance nonce
   `k`, then the pool deposit of `template.rs::shield` with the group key as the source of the
   lamports and the fee key as the fee payer. The checker compiles the one accepted message, as
   for every plain intent. The deposit credits the same identity as Add SOL does today.
4. **Make public** needs no signer change: it is the existing withdrawal with the group key as
   recipient. The page fixes the recipient; the approval screen already shows it.

### Page (steps 3 and 4, `web/sol`, `web/app-sol.js`)

- A private wallet starts the plain controller next to the pool controller, scoped to the new
  row. The mode of the wallet stays "private"; nothing falls back.
- Overview reads SOL and USDC of the group address and feeds the public side that
  `web/app-balance-sides.js` already draws.
- Send gets a "from public balance" source. The move dialog runs "make private" (new intent)
  and "make public" (withdrawal to the group address).
- Receive offers the public address last, after sending and both moves pass on Devnet.

## Security analysis to confirm in review

| Question | Current answer |
| --- | --- |
| Can one signature serve both sides? | The approval digest is 32 bytes under its own domain and never parses as a Solana message. A plain message is signed only after the plain checker compiled the same bytes. Review must confirm no pool-side message that the group key signs on Devnet (`beta.rs`) is also a valid plain message. |
| Do nonces of one side sign for the other? | Nonces are stored under a digest; the two digests use different personalizations and labels. |
| Does a plain wallet change? | No. Its rows, labels, pins and digests keep their bytes. Tests must pin this. |
| Does the pool path change? | No. `check.rs`, `template.rs`, `Pins` and `Intent` keep their bytes, except that `shield` is reused by the new plain template. |
| Relay boundary | Unchanged. Devices submit to chain infrastructure; the relay carries coordination records only. |
| Privacy | The group key becomes a funded public account. Every deposit to it, payment from it and move to or from the private balance is public and links to the wallet. The page must say so before the address is shown. |
| Stuck funds | Funds at the address need a nonce account, fee SOL on a device and, for USDC, the token account. Receive stays hidden until these are checked. |
| Per-wallet cap | A deployment row may cap the private balance; "make private" must check `held + amount` as Add SOL does. |

## Open questions

1. **USDC "make private".** The mainnet asset table is empty and SPL deposits fail closed.
   This design covers SOL only; public USDC can be held, sent and received, and "make public"
   works for USDC through the existing canonical USDC withdrawal. A USDC deposit needs its own
   design.
2. **Existing private wallets.** Their `soldone` documents carry the pool program label only.
   Step 2 must decide whether the new row is derived from that label or needs a new signed
   document from each seat.
3. **Server gating.** Private mainnet is served only where the server enables it. The public
   side of a private wallet needs the same decision.

## Steps

| Step | Change | Security-critical files |
| --- | --- | --- |
| 1 | This note | none |
| 2 | Signer rows, "make private" intent, checker, display lines, Rust tests on Devnet fixtures, rebuilt WASM | `wasm-sol/src/plain*.rs`, `web/sol/wasm/` |
| 3 | Controllers, balances, Send from public, both moves | `web/sol/plain/*`, `web/sol/*`, `web/app-sol.js` |
| 4 | Receive public SOL and USDC | none expected |

No step deploys anything, adds a program, or uses real funds in tests.
