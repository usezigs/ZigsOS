# Cross-chain swaps

Zigs integrates NEAR Intents through the 1Click Swap API. The wallet supplies quote review,
payment approval, deposit validation, routing policy, and recovery records; the provider
handles the cross-chain route. Zigs' threshold signatures and Zcash proofs remain in its engines.

## Routes and modes

The implementation contains SOL-to-ZEC and ZEC-to-SOL execution paths. ZEC, SOL, and USDC
on Solana are supported for price previews; that does not imply USDC execution support.

| Mode | Behavior | Requirements |
| --- | --- | --- |
| Isolated preview | An example wallet with simulated steps. Default fixture quotes require no provider access. | Local preview server; no funded wallet. |
| Standard mainnet | Explicit public routing for supported live execution paths. | Configured live server, wallet setup, source assets, and public-route consent. |
| Confidential mainnet | Requests the provider's Basic confidential routing. A missing or mismatched route fails closed. | Configured provider access and live services. |

Confidential mode never silently retries as Standard. Public deposits, group addresses,
fee payers, provider visibility, and refunds remain relevant to the privacy model.

## Review before execution

Check the input and output assets, source amount, minimum received, slippage, deadline,
destination, and refund address. The implementation verifies provider signatures and
expected quote fields. Review the exact source payment separately from the final
destination estimate.

Encrypted receipts preserve routing and deposit context for status refresh and recovery.
A pending or uncertain source payment must be reconciled before making another deposit.

## Live-price preview

After starting the [local preview server](development.md#preview-the-interface), open:

<http://127.0.0.1:8856/__swap_preview__?scenario=hackathon>

The query value is a retained harness identifier. This scenario requests real dry quotes
while using a simulated wallet. Approvals, deposits, delivery, and recovery remain
simulated; the harness exposes no live execution or status route. A quote depends on provider
availability and is not evidence of a completed swap.

## Implementation map

| Area | Source |
| --- | --- |
| Provider gateway and live-route gates | [cf/src/near.js](../cf/src/near.js) |
| Browser provider adapter | [near-intents-swap-provider.js](../web/near-intents-swap-provider.js) |
| Quote authentication | [near-quote-signature.js](../web/near-quote-signature.js) |
| Route policy | [near-swap-policy.js](../web/near-swap-policy.js) |
| Quote and execution state | [swap-preview-model.js](../web/swap-preview-model.js) |
| Wallet interface | [app-swap-preview.js](../web/app-swap-preview.js) |
| Zcash funding | [app-swap-zec.js](../web/app-swap-zec.js) |
| Solana funding | [app-swap-sol.js](../web/app-swap-sol.js), [sol/swap.js](../web/sol/swap.js) |
| Receipts and recovery | [swap-records.js](../web/swap-records.js), [swap-recovery.js](../web/swap-recovery.js) |

Live routes require `NEAR_LIVE=1` and the relevant wallet/service configuration.
Confidential execution additionally requires provider access. The checked-in settings
do not establish what a hosted deployment enables.

## Verification status

Offline tests exercise quote parsing, response authentication, route policy, state transitions,
and recovery. Funded end-to-end settlement, shielded ZEC delivery, and completed refunds have
not been established by those checks. Review [SECURITY.md](../SECURITY.md) before live use.

Run the focused commands in the [development guide](development.md#verification).
Earlier event-specific walkthroughs are retained in the [archive](archive/README.md).
