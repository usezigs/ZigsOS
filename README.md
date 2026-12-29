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

## What’s in this snapshot

This is a fresh export. It omits previous Git history, internal review records, deployment configuration, live transaction captures and design workspaces. Some integration or historical comparison tests reference those resources. The app’s source links point to this repository. Historical design notes describe the feature set at the time of writing. Consult the current code and [security status](SECURITY.md) before relying on them.

For feedback, please include a file path and a reproducible example using synthetic data. Report security issues privately.

## License

The Zigs application is licensed under [AGPL-3.0-only](LICENSE). Third-party code, fonts and other assets retain their own licenses and notices.
