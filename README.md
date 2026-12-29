# ZigsOS

Zigs is a self-custody wallet for Zcash and Solana. This repository contains the app source as of December 23, 2026, prepared for public review.

> **Research and testing only.** Zigs has not completed an independent security audit. Use disposable test data. Never import a real wallet or send funds to this build. See the [Zcash Foundation advisory on FROST multisigs](https://zfnd.org/frost-on-zcash-stop-new-deployments-and-move-funds-out-of-frost-multisigs/) and our [security status](SECURITY.md).

## What works today and what we’re researching

We built the existing shielded wallet around FROST. You can trace how devices generate key shares, review a payment, produce signature shares and assemble a transaction. The encrypted coordination relay carries messages between devices. The device submits the approved transaction to chain infrastructure.

Our post-quantum work is experimental. The policy checks and synthetic fixtures let reviewers examine proposed approval, recovery and migration flows. They do **not** implement a production Bonsai signer or activate new Zcash consensus rules. The proposed standalone MIT-licensed library is separate future work.

| To review | Start here |
| --- | --- |
| Shielded key generation and signing | [Zcash engine](wasm/src/lib.rs) · [Ceremony](wasm/src/ceremony.rs) |
| What each device approves | [Payments](web/app-payments.js) · [Request validation](wasm/src/request.rs) |
| Post-quantum design | [Roadmap](docs/pq-roadmap.md) · [Bonsai](docs/pq-bonsai.md) · [Approval rules](scripts/pq-policy.mjs) |
| Solana authorization | [Verification engine](wasm-sol/src/) · [Approval program](sol-program/src/) |
| Coordination | [Worker source](cf/src/) · [Mailbox](web/wallet-mailbox.js) |
| Device clients | [Web](web/) · [Apple](ios/) · [Android](android/) · [Hardware](firmware/) |

## Running local checks

From the repository root with Node.js 26, run the policy tests on disposable fixtures.

```sh
node --test scripts/pq-*.test.mjs
```

To build the browser app with the included WebAssembly packages, run these commands.

```sh
npm ci --prefix web --no-audit --no-fund
npm run build --prefix web
```

## Development history

[Browse the 986 reconstructed commits](https://github.com/usezigs/ZigsOS/commits/development-history/) leading to the December 23, 2026 source snapshot. The import preserves the order of parents for all 241 merges. Each original commit has a public counterpart, including revisions with no visible file changes after filtering.

We replaced author and committer identities, preserved UTC calendar dates, and assigned synthetic times within each day to retain ordering. We removed message bodies, trailers and signatures. Some subjects were rewritten. Commit IDs differ from the originals. The dates describe development, not the date of public release.

We omitted internal reviews, deployment settings, live transaction captures and private workspaces. Historical revisions may depend on omitted resources. The last imported commit matches the original public `snapshot` file for file. To verify that comparison in a full clone, run the following command and check for an exit status of zero.

```sh
git diff --exit-code origin/snapshot 45083a82053f49353d339b3e95431c56daeab923
```

For feedback, please include a file path and a reproducible example using synthetic data. Report security issues privately.

## License

The Zigs application is licensed under [AGPL-3.0-only](LICENSE). Third-party code, fonts and other assets retain their own licenses and notices.
