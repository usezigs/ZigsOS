# Encrypted public policy rehearsal

Run `node --test scripts/pq-backup.test.mjs` with the web wallet WASM build.
The test uses the wallet's existing `backupSeal` and `backupOpen` functions
in two independent WASM instances. Each run generates a temporary passphrase
and keeps the encrypted files in memory. All roster entries are synthetic.

The encrypted payload contains a test-only version marker and the canonical
[public enrollment policy](pq-approvals.md). Restoration checks the entire
record against a separate simulated device's trusted enrollment. Changing
seat order preserves the sorted script but breaks that enrollment match.
The suite also exercises corrupted files, an incorrect passphrase, missing
enrollment, substituted keys, unrelated payloads and noncanonical copies.

This rehearsal cannot recover signing keys or establish device identity.
The independent record and seat reports are simulated. Shipping recovery
requires authenticating the enrollment source, restoring each device's own
secrets, and proving a replacement device can participate in a real spend.
The wallet's normal backup format and import flow are unchanged.
