# Transparent bundle fixtures

Run `node --test scripts/pq-bundle.test.mjs` from the repository root.
The offline codec models the transparent effecting and authorizing payloads
inside [draft ZIP 248](https://zips.z.cash/zip-0248), type 0, variant 0.
The fixture uses the [ZIP 273](https://zips.z.cash/zip-0273) format 0,
scheme 1 output and the same synthetic commitment checked in Rust.

The tests compare exact bytes for an output-only deposit and a mixed
legacy/PQ transfer. The legacy output precedes the PQ output, so the first
PQ output has index 1 in that mixed bundle. Hashes are supplied in wire
order. Inputs require a lock time and one authorization record each in
legacy then PQ order. The only supported sighash information is a single
zero variant byte. A placeholder matching the 2-of-3 witness size exercises
the length prefix without generating a signature.

Fixture limits are 1,024 entries per list and 2,000,000 bytes across both
payloads. Scripts are opaque. Successful decoding establishes framing only.
A live implementation still needs a transaction envelope, authenticated
previous outputs, pool reconciliation, fees, script and signature validation,
and an independent node accepting the resulting transaction. Recheck the
drafts and replace local byte expectations with independent vectors before
integration. No wallet route imports this codec.
