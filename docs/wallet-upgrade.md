# Wallet upgrades and website connections

This branch adds payment-impact summaries, shortfall funding, balance-type filters,
Activity shortcuts, website permissions, separate website wallets, and transaction-risk
explanations. The existing signing engines, transaction templates, device approval rule,
submission checks, and recovery formats remain authoritative.

## Review a payment

Zcash and public Solana reviews show the checked amount leaving the wallet, the amount
credited to recipients, fees, and an estimated balance after payment. Private Solana
approval reviews use the amounts and tree fee accepted by the device's checker.
Device-paid fees and account rent are distinguished from shared funds.

The private SOL composer shows its requested amount before proof preparation; its review
explicitly says that tree and network costs are checked during proposal preparation and
approval. Balance estimates are withheld for missing, failed, or stale observations.
They are estimates before other pending activity, not settlement guarantees. Swap funding
is labelled as a proposed deposit, rather than delivery to the swap's final recipient.

## Fund a private SOL shortfall

The Send composer calculates the missing amount from a recent shielded balance, excluding
notes reserved by other proposals. **Review funding** opens a separate deposit review.
The review shows the amount, this device's public fee address, an estimated network fee,
and the public linkage created by the deposit.

Confirming the deposit uses the existing Add SOL implementation and its exact-message
checks and simulation. It does not approve or submit the drafted payment. The recipient
and amount stay in the draft. The page waits for the shielded balance to reflect funding
before offering the payment review again. An uncertain deposit is held for checking;
it is not automatically repeated. Read-only sessions cannot start funding.

## View balance types and resume operations

The asset-list filters distinguish shielded Zcash, public Solana, and amount-hidden
Solana where those balances exist. They filter the list only. The portfolio total still
includes all balances, and no filter moves funds or changes their privacy.

Activity links directly to payment approvals and saved swap tracking. Opening either
does not sign, submit, or repeat an operation. Existing encrypted swap receipts and
provider-status qualifications are preserved.

## Install the browser connector

Use Node.js 26:

```sh
npm ci --prefix web
npm run build --prefix web
npm run build:connector --prefix web
```

In a Chromium browser, open the extensions page, enable Developer mode, choose **Load
unpacked**, and select `web/extension-dist`. The output directory is ignored by Git.
Open the connector's options and enter the independently verified HTTPS origin at which
you use Zigs. Local development permits HTTP on localhost. Hosted subpaths, credentials,
queries, and fragments are not supported in this configuration.

Reload the wallet and website after configuring the origin. Find **Connected sites**
in Zigs Settings. The connector uses a separate popup when no wallet page is connected.
It carries requests and public account information, and holds no signing keys or shares.

Connections are for public Solana Mainnet wallets whose device setup has completed and
whose server supports that mode. Tor, file-setup, and protected private sessions do not
enable the website bridge. The browser connector is an unpacked development build;
this work does not publish it to an extension store or deploy a wallet service.

### What websites can request

The connector registers these Wallet Standard features:

- `standard:connect`, `standard:disconnect`, and `standard:events`.
- `solana:signAndSendTransaction`, restricted to wallet-prepared v1 transactions.
- The additional `zigs:prepareTransfer` feature for preparing a supported transfer.

It does not advertise arbitrary message signing, sign-in, signing without submission,
legacy/v0 transactions, general swaps, NFTs, or arbitrary program instructions.
An existing dapp that only builds its own general transactions is not compatible with
this transfer-only signing path. Applications must prepare through Zigs first:

```js
const { accounts } = await wallet.features['standard:connect'].connect();
const prepared = await wallet.features['zigs:prepareTransfer'].prepareTransfer({
  account: accounts[0],
  chain: 'solana:mainnet',
  asset: 'sol', // 'usdc' also uses the wallet's pinned mint
  recipient: recipientAddress,
  amount: '0.1', // exact decimal text, never a floating-point conversion
});
const [{ signature }] = await wallet.features['solana:signAndSendTransaction']
  .signAndSendTransaction({
    account: accounts[0],
    chain: 'solana:mainnet',
    transaction: prepared.transaction,
  });
```

Preparation checks the current chain and transaction bytes without signing or publishing
a proposal. Prepared bytes are bound to the website origin, wallet, lifetime, nonce,
and current fee configuration. They expire after two minutes. Changed, unprepared,
previously proposed, or unsupported bytes are refused. The user explicitly requests
device approvals after reviewing the checked values. Other devices use the existing
independent validation and FROST approval flow. The website receives the transaction's
signature after the wallet records network submission; it receives no signing material.

The wallet's required preflight and submission policy cannot be disabled by a website.
Only one transfer is requested at a time. Requests expire after fifteen minutes;
expiry, closing the website, or dismissing a request does not cancel a proposal that
has already been published. Check Approvals and Activity before retrying a payment.

### Separate website accounts

**Create a separate website wallet** starts the existing fresh-key, multi-device setup
with the selected wallet's initial device count and threshold. The setup review identifies
public Solana and the requesting website. This creates an independent shared wallet;
it never derives a single spending key from a device's share. Complete setup, compare
the device safety number, and keep the new wallet's separate recovery files.

The wallet is locally reserved for that website origin. Existing wallet funds do not
move automatically. Public funding and transaction timing can still link the accounts.
The connection review shows the complete public account and website origin before consent.

### Permissions and risk explanations

Grants and website-wallet reservations are encrypted with the existing wallet secret
in a separate database namespace. They are local browser preferences, separate from
key-share recovery files. Restoring a wallet preserves control of its account; access
permissions may need to be re-established in that browser.

**Disconnect** revokes future access. Locking or closing the wallet clears the connector's
in-memory accounts and pending requests. Neither operation undoes signatures, cancels
published proposals, nor erases public activity. The extension obtains the requesting
origin from Chrome's top-frame sender, rather than website-supplied fields.

The read-only risk decoder explains token-spending grants, control changes, account
closures, unsupported programs, unknown transaction formats, and unreadable instructions.
Domain warnings call out HTTP development sites and internationalized names. These are
explanations, not a reputation service or a guarantee of safety. The exact-message
validator still rejects everything outside the supported transfer templates.

## Verification

```sh
npm run test:upgrade --prefix web
npm run test:upgrade:browser --prefix web
# Install Playwright's Chromium, then exercise the actual MV3 extension:
npm exec --prefix web -- playwright install chromium
npm run test:connector --prefix web
```

The model suite uses native chain vectors and the real WASM transaction checker, with
a recording fee signer and relay. It exercises exact amounts, stale balances, reserved
funds, origin isolation, changed bytes, expiry, wallet switching, duplicate requests,
and consumed-transaction replay. It makes no group signature or network submission.

The browser suites exercise the renderers, local wallet encryption, funding review,
draft continuity, website consent, proposal navigation, revocation, responsive layouts
in both themes, and the actual MV3 service-worker/content-script handshake. Websites,
account data, signing responses, and funding actions are synthetic; external requests
are intercepted. These checks do not establish funded mainnet settlement, physical-device
recovery, or independent security assurance. Existing release gates in
[SECURITY.md](../SECURITY.md) continue to apply.

Local verification for this change passed both builds, the new model and real-WASM
checks, 32 upgrade browser checks, 75 existing payment browser checks, and the installed
MV3 connector check. The existing threshold-signing and focused swap checks also passed.
The fast suite passed 99 of 100 checks. Its historical WASM equivalence check could not
run because this imported checkout lacks a pinned historical Git object. Supply the
original history through `ZIGS_BASELINE_REPO` to run that gate; it has not been waived
or replaced with a comparison against the current build.
