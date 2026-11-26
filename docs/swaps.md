# Cross-chain swaps

Zigs integrates NEAR Intents through the 1Click Swap API. The wallet supplies quote review,
payment approval, deposit validation, routing policy, and recovery records; the provider
handles the cross-chain route. Zigs' threshold signatures and Zcash proofs remain in its engines.

## Routes and modes

| Route | Availability |
| --- | --- |
| NEAR Intents | Public routing for SOL → ZEC and ZEC → SOL. Requires a mainnet wallet and enabled live routes. |
| Private SOL → public USDC | Public NEAR Intents routing from an eligible private Solana mainnet wallet to a specified Solana USDC recipient. Requires explicit server enablement and NEAR partner access. |
| Confidential NEAR Intents | The privacy diagrams are available. Starting a swap is disabled pending final approval from NEAR. |

Choose ZEC, SOL or USDC on Solana in either asset picker. Other USDC pairs are estimate-only.
For the enabled private SOL-to-USDC route, enter the SOL amount and a recipient that can
receive USDC on Solana Mainnet. Review the estimate and consent to sharing the recipient
and refund addresses with NEAR Intents. **Get live quote** requests terms without moving
funds. The resulting review shows the exact SOL deposit, separate USDC recipient, minimum
USDC payout, and cutoff. Proposing a withdrawal pays the proposing device's network fee
and reserves refundable rent. The existing wallet threshold authorizes the withdrawal.
The withdrawal and payout are public and can be linked. Provider payout status still
requires confirmation in the receiving wallet.

When the live route is unavailable, a private mainnet wallet can still review an estimate
with an optional recipient that stays in the open review. Existing confidential receipts
remain available for tracking.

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
The SOL-to-USDC endpoint additionally requires `NEAR_SOL_USDC_LIVE=1`, the server secret
`NEAR_API_KEY`, the existing `WALLET_PLANS` durable binding for pinning quote terms, and
`PLANS_ENABLED` other than `1`. Keep the route off in production until the provider confirms
it for the integration and an authorized funded test passes. The checked-in settings do
not establish what a hosted deployment enables.

## Verification status

Offline tests exercise quote parsing, response authentication, route policy, state transitions,
and recovery. Funded end-to-end settlement, USDC recipient delivery, shielded ZEC delivery, and completed refunds have
not been established by those checks. Review [SECURITY.md](../SECURITY.md) before live use.

Run the focused commands in the [development guide](development.md#verification).
Earlier event-specific walkthroughs are retained in the [archive](archive/README.md).
