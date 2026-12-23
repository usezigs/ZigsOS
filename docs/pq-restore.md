# Shared wallet recovery before NU8

Run `node --test scripts/pq-restore.test.mjs` with Node 26 and the repository's web WASM build.
Each of six cases uses a fresh process, an in-memory relay and a disposable two-of-three
wallet. Mainnet and testnet refer to address and network parameters. Chain access is
stubbed and no funds move. Only the test stage is reported on failure.

For each network, the harness creates a current v3 group or reconstructs a v1 or v2
group header and runs the existing three-device setup in one simulated browser. It
exports one device's Zcash backup, seals and reopens it using the wallet engine, removes
that device locally and restores it through the page controller. It checks the stored
share, public package, original address and another device's unchanged share. Pending
nonces must stay out of the backup. A wrong passphrase must fail. The saved-file
checker must reject a different group version, network or threshold.

* A v1 device has no setup secret. After restoration, the test starts a move using
  the existing wallet creation API. The new v3 wallet must have a different address
  and a setup secret. The move links must agree and reopening the v1 wallet must
  verify the original address with its original share. Keep that wallet and its
  backups until any transfer settles and the replacement has been backed up.
* Both v2 and v3 groups use the v2 wallet verifier. It must reject a different setup
  secret. The saved-file checker must reject a missing or substituted secret. A
  restored v3 device must also be able to write signed documents with a key matching
  its registered public key.

This covers a missing device share in an existing browser. Independent clean installs,
cross-platform backup portability, seed accounts, transfer settlement and reorgs
need separate tests. These cases exercise existing Zcash wallets only. They provide no
evidence of NU8 activation or recovery of funds under a future spending policy.
