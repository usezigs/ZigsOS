# Phase 4 rehearsal for a shared transparent payment

Run `node --test scripts/pq-rehearsal.test.mjs` from the repository root.
This test uses the [policy prototype](../scripts/pq-policy.mjs) and synthetic
regtest labels. It does not open a wallet, connect to a node or create a transaction.

## Checks

1. Three device reports agree on one ordered public policy. A replacement device
   loads the public record and compares it with a separate enrollment anchor.
   A changed roster fails even if the altered backup is internally consistent.
2. The simulated deposit requires consent to public disclosure. The scanner
   reads a 42-byte [ZIP 273](https://zips.z.cash/zip-0273) output, checks
   the signed little-endian value, format and scheme, and compares the
   commitment against the synthetic policy fixture verified in Rust.
   Zero-value and unrelated outputs add no balance.
3. Each participant checks the same fixed payment against a fresh replay of the
   synthetic history. All three signer pairs exercise the threshold and witness
   slot planner. One or three contributions, duplicate seats, substituted terms,
   expired approvals and stale rounds fail.
4. The simulated payment consumes the outpoint once. Only the change remains
   in the wallet after rescan. Rolling back the payment restores the deposit.
   Rolling back the deposit removes it. Replaying a deposit does not revive
   approvals collected on the discarded history.
5. A malformed replacement history leaves the prior view intact.
6. The [draft fee calculation](pq-fees.md) uses one PQ input and two PQ
   outputs. Each signer pair must produce the expected 15,761-byte script
   plan before settlement. The 100,000-zatoshi deposit covers a payment
   of 65,000 and a fee of 20,000, leaving 15,000 in change. The two-output
   fixture rejects zero or negative change.

## Limits before network testing

The test uses a fixed proposal in place of an independently decoded payment.
It models one local input and complete
history replay. No secret material, signing, proof
of key possession, transaction digest, live fee quote,
consensus validation or finality is exercised. A restored policy alone cannot
authorize spending.

Before a live trial, compare canonical fixtures from the final ZIP 273 and
ZIP 248 implementations. Verify mixed legacy and PQ outpoints, change,
device-specific signature checks, relay payload limits and expiry across
restarts. Repeat with an independent validator on an activated test network,
using disposable keys and test funds. Confirm inclusion, roll back the scan,
restore from encrypted backups and check balances against the independent node.
Keep issuance disabled until the restored wallet can spend.
