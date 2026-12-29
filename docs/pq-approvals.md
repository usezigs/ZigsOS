# Post-quantum multi-device approval plan

[ZIP 273](https://zips.z.cash/zip-0273) is a draft. The receiver typecode is
provisional. Its checking opcodes apply only to PQ inputs in the v7 transparent
bundle. Keep the feature off on every network pending activation and independent
review. Existing deposits retain their current spending rules. A new receiver
cannot upgrade an existing UTXO or confer shielded privacy.

## First milestone

Run `node --test scripts/pq-approvals.test.mjs scripts/pq-rehearsal.test.mjs`
with Node 26. The shared regtest module `scripts/pq-policy.mjs` models the draft 2-of-3 template, with one distinct synthetic 40-byte
public key for each seat. The first key uses OP_CHECKPQSIG, the next two use
OP_CHECKPQSIGADD, and OP_2 OP_NUMEQUAL tests for exactly two valid signatures.
The example requires one slot per key, pushed in reverse script order. A skipped key
uses the empty item. A nonempty invalid signature invalidates the input. If
three approvals arrive, select exactly two independently verified contributions
per input before assembly. Never count duplicates.

The 128-byte body uses three 42-byte key/check pairs and two final opcodes.
Two 7,812-byte signatures plus push overhead, one empty slot and the pushed
body occupy 15,761 bytes per input script, before its length prefix. This
estimate excludes other transaction data and cannot serve as a fee quote.
Measure actual serialized size, transport limits and applicable fee policy.
The fixture checks assignment and shape only. It never signs, verifies a
signature, interprets consensus rules or emits a payment.

## Enrollment and receiver order

The [ZIP 48 revision 1](https://zips.z.cash/zip-0048) prototype covers one
receiver child. Each device records the three keys in the agreed cosigner order.
Only the spending body sorts them in ascending unsigned byte order. For keys
A < B < C enrolled as C, A, B, the script checks A, B, C and the witness
uses C, B, A. If A and C approve, B’s slot remains empty. The rehearsal
supplies approvals by enrollment seat and tests this mapping for all pairs.

The canonical local fixture records the full body and ordered roster. A
restored policy must match an independently trusted enrollment record, even
when a reordered roster produces the same body. All three device reports must
agree before the simulated deposit. No device identity, possession proof or
signature is authenticated here. This local JSON format does not implement a
ZIP 48 policy export or contain key backups. Production still needs authenticated
key batches, child coverage checks, the policy identifier, an independent
receiver commitment check and secure recovery of signing material.

## Integration phases

1. **Enrollment and recovery.** Preserve ZIP 48 sortedmulti and existing
   Orchard signing. In `wasm/src/p2sh.rs`, the current transparent account
   key derives from each seat's FROST material. Use a separate versioned
   Bonsai enrollment and recovery design following [ZIP 274](https://zips.z.cash/zip-0274).
   Require distinct seat keys, authenticated possession, agreed order and
   threshold. Each signer independently checks the exact body, network,
   commitment, format 0 and scheme 1. Back up the full body and policy plus
   each device's own signing material securely. Test restoration with one
   missing device before exposing a receiver. A commitment alone cannot
   recover the spending body. A roster change requires a new destination and
   a spend authorized under the old policy.
2. **Read-only transaction support.** Require reviewed v7 support in the
   engine, scanner, indexer and transaction builder. Resolve coin kind from
   each referenced output, including mixed legacy/PQ lists. Rebuild the
   [ZIP 248](https://zips.z.cash/zip-0248) variant 0 digest for each PQ input.
   Check the entire proposal, including network, expiry, outpoints, amount,
   fees, recipient and change, on each device. Reject mismatches and unsupported
   versions before signing. Keep the UA receiver hidden until recovery and
   spending work end to end.
3. **Isolated device approvals.** Follow the local review pattern of
   `web/app-p2sh-send.js`. Design separate versioned records for PQ approvals.
   Existing P2SH signature parsers require compressed secp256k1 keys.
   Bind each contribution to its enrolled seat, policy, transaction and
   input. Use an audited implementation with the draft ZcashT context. Require
   verified signatures in the chosen slots. Exercise retries, delayed approvals,
   roster changes and stale proposals. Keep secret material local. Preserve the
   relay boundary and submit transactions from devices only.
4. **Activation gates.** Pin the accepted ZIP revisions and test vectors.
   Confirm network activation and node, wallet and hardware compatibility.
   Require consensus and fee tests, independently verified test-network spends,
   recovery drills, device memory and QR transport checks, and human security
   review before enabling funding. Test downgrade refusal, malformed pushes,
   signature and digest mismatches, replay across inputs, and failure after
   partial approval. Existing wallets and their backups must still work.

The draft caps nonempty checks per input at 20 and also applies a size-based
budget. Do not infer broad threshold support from this one template. The
transparent spend reveals the body and participating slots on-chain. Explain
that exposure before funding. This work does not change shielded approvals,
coordination encryption or quantum recovery for shielded ZEC.
