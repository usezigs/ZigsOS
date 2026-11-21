# Architecture

Zigs separates participant-held signing material from encrypted coordination and external
chain services. The same repository contains wallet interfaces, signing engines, a relay,
provider adapters, and a Solana approval program.

## Components

| Component | Responsibility | Entry points |
| --- | --- | --- |
| Browser wallet | Setup, proposal review, signing orchestration, activity, recovery, and messages. | [web/app.js](../web/app.js), [web/openglass](../web/openglass/) |
| Zcash engine | Key ceremonies, transaction inspection, threshold signing, proof construction, and chain synchronization. | [wasm/src](../wasm/src/) |
| Solana engine | Message validation, key roles, FROST-Ed25519 ceremonies, and signing. | [wasm-sol](../wasm-sol/) |
| Coordination service | Encrypted document relay, limits, asset delivery, and bounded provider requests. | [cf/src/index.js](../cf/src/index.js) |
| Cross-chain adapter | Quotes, response checks, route policy, deposits, status, and recovery records. | [cf/src/near.js](../cf/src/near.js), [swap guide](swaps.md) |
| Solana approval program | Program-side checks and settlement integration for the supported pool flow. | [sol-program](../sol-program/) |
| Native clients | SwiftUI interfaces backed by the Rust engine. | [ios](../ios/) |

## Payment lifecycle

1. A participant proposes the intended payment.
2. Other devices read the encrypted proposal and inspect its contents.
3. The required devices approve and participate in the signing protocol.
4. A device completes the supported proof and submission flow.
5. The wallet reconciles submission and network confirmation state.

Cross-chain routes add quote expiry, a source deposit, provider processing, destination
delivery, and possible refunds. Those are distinct states; see [swaps](swaps.md).

## Trust boundaries

- **Participant devices** handle key shares and decrypted wallet state. Browser protection
  secures storage at rest; it does not make an unlocked or compromised origin trustworthy.
- **The relay** handles encrypted values and coordination metadata. Namespace access,
  replay, availability, and repair are security concerns even without decryption.
- **Chain services** observe requests and submissions according to the network integration.
- **Routing providers** observe cross-chain routes and deposits. Confidential routing does
  not make every leg anonymous.
- **Upgradeable programs** can introduce an administrative authority outside the wallet's
  approval threshold. The private Solana integration documents that authority explicitly.

Read the [protocol](../PROTOCOL.md), [privacy model](../PRIVACY.md), and
[security findings](../SECURITY.md) for the precise boundaries and current gaps.

## Verification layers

The repository includes pure-module checks, bundled-WASM vectors, Worker and chain fixtures,
program tests, browser interaction checks, and adversarial review reproductions. Each layer
answers a different question. Simulated provider responses and browser screenshots do not
establish funded settlement, deployed bytecode identity, or independent assurance.

The [engineering reference](engineering-reference.md#repository-layout) maps individual
modules. [Review records](reviews/README.md) describe what was exercised and what remains open.
