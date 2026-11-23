# Cross-chain swaps

Zigs integrates NEAR Intents through the 1Click Swap API. The wallet supplies quote review,
payment approval, deposit validation, routing policy, and recovery records; the provider
handles the cross-chain route. Zigs' threshold signatures and Zcash proofs remain in its engines.

## Routes and modes

| Route | Availability |
| --- | --- |
| NEAR Intents | Public routing for SOL → ZEC and ZEC → SOL. Requires a mainnet wallet and enabled live routes. |
| Confidential NEAR Intents | The privacy diagrams are available. Starting a swap is disabled pending final approval from NEAR. |

Choose ZEC, SOL or USDC on Solana in either asset picker. Pairs involving USDC can get a
price estimate. They cannot create a deposit or begin funding because the live wallet
integration only supports SOL and ZEC. The wallet requires consent to public routing before
requesting a deposit address. Existing confidential receipts remain available for tracking.

## Review before execution

Check the input and output assets, source amount, minimum received, slippage, deadline,
destination, and refund address. The implementation verifies provider signatures and
expected quote fields. Review the exact source payment separately from the final
destination estimate.

Encrypted receipts preserve routing and deposit context for status refresh and recovery.
A pending or uncertain source payment must be reconciled before making another deposit.

## Local verification

Start the [isolated swap fixture](development.md#preview-the-interface) and run
`node solspike/tools/swapflow_browser.mjs`. It exercises the same wallet interface and
encrypted receipt storage with a synthetic provider and wallet. No funds are moved.

## Implementation map

| Area | Source |
| --- | --- |
| Provider gateway and live-route gates | [cf/src/near.js](../cf/src/near.js) |
| Browser provider adapter | [near-intents-swap-provider.js](../web/near-intents-swap-provider.js) |
| Quote authentication | [near-quote-signature.js](../web/near-quote-signature.js) |
| Route policy | [near-swap-policy.js](../web/near-swap-policy.js) |
| Quote and execution state | [swap-model.js](../web/swap-model.js) |
| Wallet interface | [app-swap.js](../web/app-swap.js) |
| Zcash funding | [app-swap-zec.js](../web/app-swap-zec.js) |
| Solana funding | [app-swap-sol.js](../web/app-swap-sol.js), [sol/swap.js](../web/sol/swap.js) |
| Receipts and recovery | [swap-records.js](../web/swap-records.js), [swap-recovery.js](../web/swap-recovery.js) |

Live routes require `NEAR_LIVE=1` and the relevant wallet/service configuration.
The checked-in settings do not establish what a hosted deployment enables.

## Verification status

Offline tests exercise quote parsing, response authentication, route policy, state transitions,
and recovery. Funded end-to-end settlement, shielded ZEC delivery, and completed refunds have
not been established by those checks. Review [SECURITY.md](../SECURITY.md) before live use.

Run the focused commands in the [development guide](development.md#verification).
Earlier event-specific walkthroughs are retained in the [archive](archive/README.md).
