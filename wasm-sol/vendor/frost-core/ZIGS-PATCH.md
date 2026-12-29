# Zigs patch for frost-core 2.2.0

Both wallet engines use this copy of the crates.io release from the
[upstream revision](https://github.com/ZcashFoundation/frost/tree/3ffc19d8f473d5bc4e07ed41bc884bdb42d6c29f/frost-core).
The crate archive SHA-256 is
`2619366c227233c0f817ae01156bd21b8cf74d2bd96cbe0889f4c2e266724e44`.
The crate is available under MIT or Apache-2.0. The upstream Apache-2.0 license is included.
The Cargo manifest credits the upstream project and links to its original metadata.

The DKG entry permits `1 <= t <= n`. With `t = 1` each participant contributes a
constant polynomial and still supplies the ordinary proof of knowledge and
receives and verifies every peer contribution. Threshold-1 participants each
hold the complete group signing scalar. The existing DKG, signing, dealer,
refresh and repair operations retain their algorithms. The dealer, refresh and
repair paths retain their existing threshold restrictions.

Round-one and round-two DKG secret packages also overwrite their held scalars on
drop. Round-two peer packages overwrite their signing-share scalar on drop. These
changes cover the owning package buffers on success and early exit. A separate
review must evaluate compiler copies and arithmetic temporaries for secure-device use.

The changes are in `src/keys.rs`, `src/keys/dkg.rs`, and `src/keys/refresh.rs`. Upstream
audit statements in the README describe upstream code. The local patch needs
independent review before release.
