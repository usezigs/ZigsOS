# Zigs for Android

Zigs for Android is a Kotlin and Compose client for shared Zcash wallets on Mainnet and
Testnet. It links the repository’s locked Rust engine through the native C interface.
The app can save and switch between wallets and enroll one to seven devices. Standard
wallets can require one approval or a larger quorum. Business wallet setup requires at
least two approvals. The wallet flow uses the web app’s Manrope
type, ribbon icons, original zebra artwork, and light and dark palette.

## Build and run

Use JDK 17 or 21, Android SDK Platform 37.2, Build Tools 36.0.0, NDK 28.2.13676358 and
CMake 3.22.1. Install Rust and its Android targets.

```sh
rustup target add aarch64-linux-android x86_64-linux-android
./android/gradlew -p android :app:assembleDebug
```

Release signing, versioning and Play Store requirements are in `android/RELEASE.md`.

The app runs on Android 13 and later. **Create wallet** starts with device protection,
then asks about ownership and approvals. Mainnet is selected for new wallets, as on web.
Choose the network when naming the wallet, then
review the rule before starting setup. The first device shares a private invitation.
After every device joins,
compare the full safety number across devices and wait for the checked receiving address.
Joining a wallet also asks for a protection choice before enrolling a new signer.
For a one-device setup, choose **Just me on this device** and verify that device in
setup. In a shared wallet, **Any one person** gives each signing device the ability
to spend on its own. Rules that need every signing device ask you to acknowledge
that losing one stops payments until access is restored.
Each device in a one-approval Solana wallet has an independent fee account. Android
saves its key in the encrypted recovery file and checks the published fee address
when restoring it. Run `bash android/test/mixed/run.sh approval-rules` for the
isolated 1-of-1 and 1-of-2 wallet, payment, and recovery checks.
After a new standard wallet verifies its address, Android shows **Backup & recovery**
before **Meet your new wallet**. Save and optionally check the encrypted recovery file,
or acknowledge the skip warning and continue. The wallet’s verified address and network
give it the same leather pattern and tier as on web. **Save and exit** returns to the
wallet list so setup can be resumed later. The wallet picker and active wallet header
reuse the verified artwork. Wallets without a locally verified identity show the
standard wallet icon.
When you tap a verified card, the native opening scene lifts the card and expands into
Overview once the wallet is ready. Tap again or press Back to skip it. The scene uses an
illustration during the handoff. Keyboard and accessibility activation and reduced motion
open Overview directly.
Tap the active wallet in a standard wallet's header to switch directly. The picker marks
the current wallet and shows each wallet's network and approval rule. Drag a grip to
reorder the list, hold Alt with the arrow keys, or use the screen reader's Move up and
Move down actions. The order is saved on this device. **Wallet home** opens the full
library for creation, joining, or resuming setup.

The app uses the Zigs relay and the separate configured lightwalletd service by default.
The welcome screen follows the hosted web wallet. Use **Menu → Connection settings**
to enter HTTPS service overrides for an operator's own environment.

**Set up with two phones** creates a Mainnet wallet with two required approvals.
Choose **Create wallet** on device 1, send its private setup invitation, and pass the
first encrypted `.zigssetup` file separately. On device 2 choose **Join a wallet** and
paste the invitation. Import the file and exchange later exports until both devices
compare their full safety numbers and verify their Zcash and private Solana addresses.
Zigs saves the exchange in the device vault so either phone can close and reopen setup.
The setup screen operates offline and uses the web wallet’s signed file format.

For a simultaneous handoff, expand **Use a public carrier over Tor** during
two-phone setup. Choose **Send over Tor** on one phone and **Receive over Tor**
on the other. Android checks its own Tor exit and uses the web wallet’s directional
carrier link. The receiving phone authenticates the same encrypted setup file before
saving it. The carrier ppng.io sees encrypted transfer sizes and timing. A successful
send reports delivery to the carrier. The next signed acknowledgment shows what the other
phone imported. If the exchange stalls, cancel and use the manual file actions.

After both networks are ready, choose **Save recovery file** on each phone. A paired
recovery file includes both signed setup histories. Opening it via **Recover access**
checks the addresses and opens a viewing session, with payments paused.

On the original signing devices, choose **Open wallet through Tor**. The app verifies
each device’s Tor exit and syncs private ZEC directly with Zcash Mainnet. Device 1
requests a payment and both devices approve it. Use **Exchange wallet approvals**
to pass signed `.zigswallet` updates after each step, through the manual file actions
or the Tor carrier. Device 1 submits the approved transaction directly to the chain
service through Tor. Both devices check the same transaction on chain. **Disconnect Tor**
in the exchange panel returns to the offline setup view.

The paired wallet’s **Menu** opens **Overview**, **Send**, **Approvals**, **Activity**,
and **Security**. Overview shows the current balance, assets, pending approvals,
recent activity, and the approval rule. The exchange panel is available from Overview
and Approvals. In **Security**, you can save a recovery file or switch wallets.

While connected, open **Menu → Security → Private Solana** and enter a Mainnet Solana provider
key for Helius. Android uses the same Tor session to verify Mainnet and the shielded
indexer, then shows the wallet’s receiving address and shielded SOL and USDC balances.
The key stays in the active connection and is required again after disconnecting.
The provider can link reads made with that key.

After Android verifies the Solana deployment, **Add SOL** moves SOL from this
device’s fee address into the paired wallet. The review shows the exact amount, fee,
and private destination. The source and amount are visible on chain. Android
simulates and submits directly through Tor. **Activity** shows the deposit and lets
you check the original transaction if the submission reply was lost.

Open **Private Solana → Local proving** to check a test proof on Android
and share the signed wallet setting in the next update. On device 1, use
**Menu → Send → SOL** or **USDC** to review a payment and request approvals. Android
verifies the finalized proposal transaction and account on Solana before
including the proposal in its next wallet update. Import the update on device 2,
open **Approvals**, and review the recipient, amount, pool fee, and expiry.
Exchange encrypted updates as both devices approve and sign. Device 1 then
submits the approved payment directly to Solana through Tor. Both devices
can verify the finalized receipt in **Activity**.

Run the isolated tests on a connected Android device with `bash android/test/file-setup.sh`.
They exercise both Mainnet setup ceremonies, reject changed files and divergent histories,
and verify setup files, signed wallet updates, and acknowledgments between Android and Chromium.
The web reader also checks the Android recovery archive. `bash android/test/mixed/run.sh paired-zcash`
uses two enrolled Android signers and a loopback chain to exercise payment recovery
after a lost submission reply.
`bash android/test/mixed/run.sh paired-solana` checks the paired provider scope,
compares both readers on the same isolated Solana notes, verifies a deposit
after a lost submission reply, and checks both Android signature shares with the
web payment reader. Set `ZIGS_TEST_PROVING_KEY` to the public 1×2 proving key to
also exercise native proposal creation, submission, and receipt recovery after
the fixture drops both responses.

**Receive** opens a sheet over Home or Activity. Choose the asset and, when available,
the private or public ZEC balance. Copy the full verified address, show its QR code,
or open **Learn more** to share the address. On wider screens, the QR appears next
to the address and **Show full address** expands a long destination. In **Receive →
Private SOL**, **Add SOL from a public wallet** opens the deposit flow for this
device’s verified fee address. **Request an amount** creates a copyable
payment link for ZEC, private SOL, or private USDC. In Send, **Open payment request**
shows the amount, asset, network, and recipient before filling a supported draft. Older
private Solana links require the payer to confirm which asset the sender requested.
On Android, you can open a `zcash:` or private `solana:` link with Zigs, or share
the complete link to Zigs as text. For a tracked Zigs payment link, open the web
request and choose **Open in Zigs**, or share the link as plain text. The Android
browser action opens the native request review and uses the same web request as
its fallback. Review the terms and select a compatible wallet before applying
any details. The link stays in memory while you unlock or open a wallet, including
when you choose **Open Tor wallet**.
On phones, tap **Payments** in the standard wallet’s bottom bar to open Send.
Standard wallet Home shows the portfolio and exact asset balances, pending approvals,
recent activity, and the approval rule. The Approvals tab shows how many payments this
device can review. The inbox groups payments by whether you can approve or send,
whether they are waiting on another device or the network, and whether their status
needs attention. Refresh rechecks the wallet. If a network read is incomplete, the
inbox shows that state. Open a row to review exact terms or follow its progress.
Settled and closed payments are available in Activity.
**More** opens a menu over the current screen. Expand **Payments** for payment requests
and swaps. Expand the arrow next to **Settings** to reach security, recovery, device
protection, the address book, and wallets. **More** also includes cards and wallet plans.
Use the sun, moon, or display button to choose Light, Dark, or System appearance.
Close the menu with **More**, Android Back, or a tap outside the menu.
Open **Payment requests** from Send or More. The wallet navigation stays available on
the request page, with **Payments** selected. You can leave and return to the same
request while the wallet stays open. From a shared request, choose an eligible
payer wallet on the request’s network. The request stays open while the wallet is
verified. Review the exact payment before requesting any approvals.
The **Visibility preview** shows the payment information available to outside
observers, the recipient, wallet members, and service providers. Before you create
a request, the form also shows which fields anyone with the link or QR code can read.
Use **Send** for up to eight Zcash recipients, including optional shielded memos.
Choose **Multiple** to add recipients or paste a list with one address and ZEC amount
per line. A Zcash payment link pasted into a recipient field replaces that row after
review. Paste a link in the recipient list to replace all recipients. Both accept
supported private and public Zcash addresses on the open wallet’s network.
In a connected Testnet wallet, you can enter a Zcash name such as `exampletest.zec`.
Send shows the full shielded address under the recipient field, along with a warning for
recent changes. Tap **Check name again** if the registry could not be read. **Check payment**
verifies the exact address shown in Send. If the name moves before review, check the
updated address and choose **Check payment** again. Android downloads the full registry
and looks up the selected name locally. It checks the mapping again when publishing and on
each Android device that approves. The isolated check is `bash android/test/mixed/run.sh zec-names`.
Use a decimal point in pasted amounts. Switching back to one recipient
prompts before removing any filled rows. **Max** uses the synced private ZEC balance
for a single recipient. For a public recipient it leaves the additional Zcash network fee.
Send keeps the current wallet’s typed recipients, amounts, memos, wallet note and fee choice
in the device’s encrypted vault for 24 hours after the last edit. Reopen the same wallet to
continue, or choose **Discard draft**. Opening a shared payment request or proposing an
expired payment again opens a separate form. Requesting approvals from the saved form clears
the draft once the wallet confirms the proposal is available to the group.
Choose **Priority** under **Network fee** to pay 10 times the standard fee. The composer
updates Max and the estimate. The exact review shows both fees. A priority fee is public on
Zcash and can make a payment easier to identify.
Open **Memo and wallet note** to add a recipient memo or an optional wallet note of
up to 80 characters. The wallet note is encrypted in the shared approval record
and appears in Approvals and Activity. The recipient’s memo is part of the payment.
**Check the payment** shows the exact amount leaving the wallet, the network fee, the
approval rule, and every recipient. Open **See what’s public** on a checked Zcash payment
to see which details outside observers, recipients, wallet members, and service providers
can read. The preview distinguishes public outputs, private outputs, and payments that
combine both. The balance estimate uses a recent sync. **Back to edit**
returns to the composer, and **Request approvals** creates the shared proposal. On the
approving device, the review opens over Approvals with the actions fixed below the
scrollable terms. Check the recipient, amount, fee, and expiry block before approving.
The review estimates the time left from the wallet’s checked chain height. Android uses
the same engine as web to check the submission window and rechecks the live height
before approving, building the proof, sending, or retrying. When the window closes,
the review directs you to Activity and offers a status check for a payment that may have
been sent. That payment stays unresolved through the chain’s expiry margin.
Run `bash android/test/mixed/run.sh zec-deadline` to check the last eligible block,
late approval and submission, and the difference between closure and final expiry.
After the wallet accepts a ZEC Send proposal, **Payment from review** appears at the top
of Approvals. It shows the full total, network fee, and recipient. While the proposal
syncs, the panel labels these as reviewed details. Once the wallet verifies the matching
record, the panel opens that exact proposal. Dismiss the highlight to return it to the
ordinary approvals list.
The payment review shows how many approvals the wallet has received. When all devices
are needed and only one verified remote device remains, the review names that device and
directs you to Approvals there. A wallet with several eligible devices shows general
instructions. Paired wallets explain when to exchange wallet updates.
After the threshold is met, the review shows which device prepares signing. Once
Android checks the signing package against the approved commitments, the review counts
received signatures and shows which selected devices still need to sign. Choose
**Build proof** to prepare the transaction and share the signed proof record with the
wallet. The payment stays unsent. On a device eligible to submit, open the payment
and choose **Send to network**. Android checks the reviewed payment and exact
transaction bytes again, then submits directly to Zcash. Check Activity for confirmation.
The `zec-proof-and-send` mixed fixture covers proof handoff, retry, paired wallets,
ZEC swap funding, and both payment directions with the Apple controllers.
If a Send review reaches five minutes before you request approvals, Android returns you
to the edited form. Check the payment again and review the new terms. If an earlier
request has an unverified outcome, the original review directs you to Approvals and Activity.
An unresolved ZEC payment can hold Send. Android saves the approved transaction in the
encrypted wallet so the hold can survive a missing coordination record. Send offers a link
to the earlier payment when the wallet can open it. A synced chain can clear the hold when
the payment lands, expires, or another confirmed transaction spends the same funds. When
every device is required, a signed cancellation can also clear the hold once Android
discards its unused, matching approval. For other cancelled or failed payments, review the
earlier payment and confirm **Release Send now** only after checking with the other devices.
The earlier transaction may still reach Zcash and a new payment could pay the recipient again.
Existing local approvals can be upgraded when their original verified proposal is available.
Run `bash android/test/mixed/run.sh zec-send-hold` for the isolated approval-hold checks.
Closing the review returns to the list. Confirmed payments open from Activity with the
transaction ID and payment terms.
**Propose again** reopens an expired ordinary ZEC payment with its recipients, amounts, memos,
wallet note, and fee choice. An unsigned proposal can start a fresh review with the current
balance and network fee. If this device already approved the payment or saw signing start,
Android checks the original transaction and the availability of its funds before proposing
it again. That proposal spends every original input. Both paths need new approvals.
The `zec-repropose` mixed fixture verifies both paths and checks a payment whose signing
record disappeared.
When the synced chain verifies that another transaction spent those funds, Android marks
the original payment **Funds already spent**. Recovery details show recent outgoing
transactions from the wallet’s chain scan, with their block numbers, full IDs and explorer
links. The review also flags a proposal that changed after this device approved it.
Run `bash android/test/mixed/run.sh zec-recovery` to check recovery and expiry on the isolated chain.
For a replacement-wallet move, see **Review expired move** on Home.
When a ZEC submission is pending or uncertain, **Check payment status** runs a new chain
sync from the existing payment. The original sender on a standard wallet can choose
**Resend same transaction** after an interrupted response or after ten minutes without
confirmation. Android checks the original transaction ID and the fingerprint saved at the
first attempt before sending the same bytes directly to Zcash. The original approvals
still apply. Older records without that fingerprint, Tor and paired sessions, swap
deposits, and replacement moves offer status checks for a remembered submission.
ZEC and Solana receipts can open the explorer for their network. The receipt shows the host and
what it will see before opening the browser. Tor wallets explain that the browser uses its own
connection.
In a ZEC payment receipt, expand **Raw transaction** to see the byte count and copy the full hex.
The original sender can read its verified local submission. Another signer can load a confirmed
transaction by ID from the wallet’s chain service. Android checks the returned ID before showing it.
Private Solana keeps the SOL and USDC recipients and amounts in separate drafts.
Solana approvals and payment records use the same review sheet as ZEC. The approval
shows the checked amount, recipient, fees, and network, with the approval action fixed
below the scrollable terms. Public Solana reviews show the network fee and account
funding paid by the device. Private Solana records from another device show the
transaction status and ID while the app verifies the amount and recipient.
The review shows decoded recipients, exact fees and the approval rule before publication.
The quorum approves from **Approvals**. Android proves locally and submits directly to
lightwalletd, then checks the exact transaction on chain. **More** includes saved
recipients, recovery, and encrypted wallet conversations. Individual payments have a
separate discussion.

The **Address book** saves private ZEC, private Solana, and public SOL and USDC destinations
in the encrypted device catalog. Search by name, address, or network, then pin, edit, copy,
or remove an entry. Previously saved ZEC recipients retain their names and addresses.
In **Send**, **From Address book** offers compatible recipients for the active network and
payment route. Picking a recipient fills the address in the selected row or asset draft.
The amount, memo, and normal payment review stay in place. A saved private Solana address
can receive SOL or USDC. Public SOL and USDC are separate address-book entries.

Open **Menu → Messages** from the welcome screen or **More → Messages** from a wallet.
**New chat** creates a private link for one other person. **Join chat** accepts the
contact link from a web or Android user without enrolling a wallet signer. Messages use
the web relay format and a separate signing identity. Android keeps the first contact
key it sees and labels messages it cannot verify. Saved contacts and the messaging key
are stored in the device vault.

Messages shows unread counts for direct chats, wallet conversations and payment discussions.
Opening a conversation clears its count on this device. The first sync treats existing
history as read. Later counts use verified incoming messages and encrypted read marks
that survive app restarts. Enable **Settings → Message notifications** to let
Android show a generic alert when Zigs is running and unlocked. The alert carries no
message text, contact names or wallet details and is hidden on a secure lock screen.
When Android stops the app, the next sync updates unread counts.

Open **Messages → Network messages** to create or restore a separate Zcash messaging
account. The account uses one local signing key and has its own funds and encrypted
recovery file. Android reads and writes the web account’s encrypted backup format.
**Fund the account** makes a three-output ZIP 321 request you can copy or review in Send
from an open wallet on the same network. The balance syncs while the tab is open.
**Refresh account** starts a check on demand. Incoming
memo retrieval is opt-in and reveals the paying transactions to the chain service.
Restored contacts keep their reply addresses. Incoming memos remain unverified.
**Add contact** creates a separate reply address to share with that contact.
**Review message and fee** shows the network, exact destination, text, part count,
and network fee before the device signs and proves the transaction. The recipient
receives zero ZEC. On deployments with wallet plans, adding contacts and sending
uses the same wallet access rules as the web app. Submission goes straight to the
Zcash chain service. An unverified submission holds its notes in the app until a
current scan finds the transaction or passes its expiry.

Use **Request a payment** in **Receive → Private ZEC**, a wallet conversation, or a direct
chat with a verified wallet open. A request can leave the amount blank for the payer or
include an exact ZEC amount and an optional memo. Receive can copy the ZIP 321 request or
open Android’s share sheet. A chat sends it over the existing encrypted conversation.
**Review in Send** checks the request against the open wallet and fills the recipient,
amount and memo fields. You can also paste a ZIP 321 request in **Send → Open payment
request**. Review, approvals and submission use the regular Send flow.

For requests with a fixed amount and a payment history, open **Payment requests** from
**More**, **Receive → Private ZEC**, or the welcome menu. Review the fields that the link
will expose, then save the request and share the web-compatible link or QR code. The
wallet’s encrypted relay record is shared with the web client. **Enable memo retrieval**
lets this device ask its chain service for transactions that match saved request amounts.
A current scan with the exact amount and memo establishes whether a payment
is confirming or has confirmed. Paste a web request into **Open a request link** and choose a wallet on the
request’s network. Review opens the existing proposal if the same wallet already has
one, or checks the payment terms for a new proposal. Both devices approve through the
regular wallet flow.

Open **More → Settings** for System, Light and Dark appearance, an optional confirmation
sound, and a wallet description stored in this device’s encrypted storage. The sound plays
when a new confirmation arrives while the app is open. **Privacy & data → Incoming
payment memos** offers Off, Saved requests and All payments for each wallet. Retrieval is
off by default. The chain service can see which transactions the wallet asks it for.
Previously downloaded memos stay in the encrypted scan snapshot.

Open **Settings → Privacy & network** to check a temporary embedded Tor connection.
Android verifies the exit with the Tor Project, checks the Zcash chain service’s
network and block height, and checks the Solana network. The check sends no wallet
identifiers, secrets or messages. Android closes the connection after the check.

Choose **Open Tor wallet** from the welcome screen or **Privacy & network**. Enter the
dedicated Tor testnet relay address and its password if required. Each device checks
its Tor exit and Zcash testnet before opening **Tor wallets**, a separate encrypted wallet
library. Create, join, and restore shared Zcash testnet wallets there. Use the same
relay and wallet mode on each signing device. Android and web invitations use the
relay’s `/tor-wallet` page. The Android standard wallet directs marked invitations
and recovery files to the Tor entry.

The session sends encrypted group records and opaque submission claims to the relay.
The signing device submits the transaction straight to the chain service through Tor.
The relay password stays in memory for the session. Leaving the Tor wallet or reconnecting
closes that route.

Choose **Mainnet setup** on the Tor connection screen and enter the dedicated setup
relay and its password. Android verifies the exit, the authenticated setup relay,
Zcash mainnet, and Solana mainnet. Each signing device compares the Zcash safety
number and then verifies its private Solana signing share. The **Recovery file**
action saves both shares in the same encrypted file. The setup library keeps
these wallets separate from the testnet and standard libraries. This mode uses
no funds. The dedicated relay and Android route carry setup records and public
network checks.

Open **Settings → Help & support** for offline guides and interactive examples of
Zcash payment and deposit privacy, device approvals, and recovery. The examples use
practice data. **View diagnostics** shows a fixed set of app and wallet states and
copies them on request. The report excludes wallet and device names, addresses,
provider URLs, balances, keys and messages.

After all devices verify a shared Zcash mainnet wallet, **Home → Public Solana** opens
Solana setup. Device 1 starts it and the other devices join from the same screen. Android
uses the web’s second ceremony and shows the public receiving address after all devices
sign matching public keys and this device’s key share and fee address are verified.
The screen shows SOL, USDC, the device fee address, and a receive QR. Balance reads check
the RPC’s mainnet genesis before using the wallet address. **Menu → Connection settings**
accepts a separate HTTPS Solana RPC address, saved with the local wallet.

On mainnet, **Send** offers **ZEC** and **SOL or USDC**. The second choice opens the
public Solana composer after setup. **Receive** offers **ZEC**, **SOL**, and **USDC**.
The Solana choices share the verified public wallet address and label the on-chain visibility.
A standard Testnet wallet also shows **SOL** and **USDC** in Send and Receive.
Before the private Devnet wallet is ready, these choices open its setup path.
During setup or a disconnect, the selected asset stays selected. The standalone
Tor Testnet wallet keeps its Zcash-only route.

On a verified Mainnet wallet, Home shows the estimated USD portfolio value using the web
app’s `/portfolio/prices` feed. The request asks for market prices only. Android values private
ZEC and the configured Solana balances locally. The separately labeled **Wallet balance split**
also includes the wallet's verified public ZEC and shared public Solana balances. It needs
complete, current balance reads and prices for funded assets. Public-only Solana wallets use
public SOL and USDC. The asset rows show exact public and private balances. When the public ZEC
read is out of date, the split says so and the asset row hides that amount until it refreshes.

The chart records complete valuations while Home or Portfolio is visible. Tap or drag the chart to see the
exact value and time of an observation. Transfers, offline gaps, and changes in the assets
being tracked break the line. Use the range buttons to filter the saved history. When a current
balance or price is unavailable, the summary can show a labeled last recorded value. Up to
10,000 observations are saved in a wallet-specific encrypted file outside Android backups.

Open **Portfolio** from Home or **More** to see allocation by chain, funded assets, estimated
prices, and the private share of a complete valuation. A partial estimate is labeled **Known
value**. **Value history** opens the same chart. On Testnet the asset rows show balances without
USD estimates. **Explore Earn** opens the same preview categories as web. Saving interest
records a preference on this device. The preview has no deposit or withdrawal flow.

Open **Home → Swap** to get a Mainnet price estimate for ZEC, SOL, or USDC. The
amount, pair, and slippage go to the wallet server’s NEAR Intents estimate endpoint.
**Review estimate** shows the exact amounts, minimum, rate, provider, and expiry.
Changing the pair or amount replaces the estimate. On an eligible Mainnet wallet,
**Review swap** shows the receiving and refund addresses. **Get live quote**
requires consent to share the terms with NEAR Intents. Android verifies the
provider signature and exact deposit, payout, minimum, and cutoff. **Swap history**
keeps those terms in the encrypted wallet and checks provider status when opened.
A provider-reported payout remains a report awaiting receiving-wallet evidence.
For **ZEC to SOL**, choose **Review ZEC deposit**, check the amount and Zcash fee,
then request approvals. Each signer verifies the exact provider terms against this
wallet’s public Zcash refund address and public Solana receiving address. Android
checks the quote again before submitting directly to Zcash. Swap history links
the deposit to the wallet payment and checks the reported payout against finalized
Solana transaction balances. It shows a finalized amount below the quoted minimum
separately. With a Public Solana wallet, **SOL to ZEC** opens **Review SOL deposit**.
Each signer checks the exact deposit, the shielded Zcash payout, the shared Solana refund
address, and the 30-minute approval cutoff. The wallet sends the approved deposit directly
to Solana. Swap history checks that deposit on Solana and matches the reported payout to
confirmed receipts from the wallet’s Zcash scanner.

With a Private Solana wallet, **SOL to ZEC** sends to the wallet’s shielded Zcash
address. **SOL to USDC** is available when the server enables the partner route. It pays
the public Solana address entered in the quote. Both routes use the private wallet’s
local proving setting. **Review SOL deposit** opens a public withdrawal with the shared
approval requirement and an expiry at least 30 minutes ahead of the provider cutoff.
The proposing device’s public fee address receives any SOL refund. Each signer checks
the authenticated payout and refund terms. The executor checks them again and sends
directly to Solana. Swap history checks for a finalized deposit followed by a confirmed
Zcash receipt or finalized USDC credit to the quoted public recipient.
The isolated Mainnet test exercises the same Worker route and rejects substituted
input amounts and estimates whose minimum exceeds their output. Its live quote test
uses the browser’s signing format with a disposable key. It checks both ZEC/SOL quote
routes, the public-routed SOL-to-USDC terms, and rejection of substituted terms, expired
quotes, and foreign fees.
The funding case spends synthetic ZEC with two signer devices and checks split
SOL payouts, including missing finality and mismatched networks or recipients.
The public SOL funding case exercises the 2-of-2 approval and direct Solana send, checks
the signed records with the web reader, and scans a synthetic shielded Zcash payout.
With `ZIGS_TEST_PROVING_KEY`, the isolated Mainnet suite also exercises each private
SOL swap with a web signer and the app’s Rust prover. It checks rejection of changed
terms, independent confirmation of the shared deposit report, and both payout types.

For a wallet that uses private Solana, open **Home → Private Solana**. Device 1 starts
the setup after the devices verify Zcash, and the other devices join from the same
screen. Android exchanges the web’s signed setup records on Solana Mainnet or Devnet,
according to the Zcash network. The signed start and locally accepted mode keep the
two Solana setups separate. Once the devices agree on the private address, Android
checks the selected Solana network and executable programs before enabling **Receive → SOL**.
The receive address has the same format as on the web, including the Mainnet prefix.

After private setup, **Your assets** shows Shielded SOL and Shielded USDC. Open
**Private Solana → Sync balances** to refresh. Android opens notes and checks note
commitments on the device. It reads tagged outputs and then follows their spend
history, including spends with no matching receiving tag. Both amounts use the
same finalized Solana slot. A service failure keeps a previous amount labeled
with its last checked slot. A first read stays unavailable until sync succeeds.

Android uses the web service’s configured Solana provider for that network. An
HTTPS Solana service entered under Connection settings can also be used if it serves
both RPC and the `/v1/spr` indexer endpoint. The app reads history from the provider
and sends only public view tags and derived nullifiers to its indexer. Viewing
secrets stay on the device. The indexer supplies history and its reported coverage.

Open **Private Solana → Add SOL** to fund the shared shielded balance from this device’s
public fee address. The review shows the source, full private destination, exact
amount, network fee, and total. This device signs because its own fee address pays
the deposit. The shared wallet’s approval rule applies once the funds reach the
shielded balance.

Android simulates the checked transaction and sends it straight to Solana. **Activity**
includes this device’s deposits and opens their saved receipts. **Check deposit** reads
finalized transaction evidence. **Retry same deposit** sends the same signed bytes
after an unverified submission. A finalized deposit stays pending balance sync until
the native scanner finds its exact transaction and amount in an owned note.

**Private Solana → Local proving** runs the web app’s public test request through
the native Rust prover. The first check downloads a 7 MB proving key and checks
its size and SHA-256. After the test succeeds, **Turn on local proving** confirms
the existing group setting. A signed setting from the web also appears on Android.
Encrypted recovery files keep the setting. The device checks the pool deployment
before enabling the setting.

**Send → SOL** with a private Solana wallet reviews a shielded SOL or USDC transfer
or a public SOL withdrawal. Android selects unspent notes, requests their inclusion
and exclusion proofs from the indexer, and makes and verifies the payment proof locally.
The review shows the exact amount, address, proposal creation fee, and account funding.
After confirmation, Android saves the signed creation before sending it directly to Solana.
Android checks the exact finalized creation transaction and account before publishing
the proposal to the wallet. **Check proposal** repeats that check on demand.

Private Solana payment requests appear under **Needs your approval**
and **Approvals**. Android verifies the proposal account and pool fee through Solana
RPC and checks the requested notes against this device’s wallet history. The review
shows the amount, full recipient, network, approval rule and expiration. After approval,
the device publishes a commitment and verifies the group’s signing package before
publishing its share. Android and web can publish the signing package and combine
the group signature. Once the group approves, a funded device automatically rebuilds
and checks the proof locally against the approved details, saves the signed transaction,
and sends it directly to the configured Solana service. **Try again** is available
when automatic attempts stop before submission or after a finalized failure.
Android checks the receipt while the wallet is open. **Check transaction** checks
that the finalized transaction matches the signed bytes. When another signer reports a
transaction, Android checks the finalized bytes and rebuilds the original approval from
the wallet’s historical inputs. The amount and recipient appear after both checks agree.
Activity keeps group approval, an unverified submission, and finalized settlement
distinct. Wallets enrolled in the historical execution recovery service retain their
existing recovery policy.

Under **Receive → ZEC**, choose **Private** for the shielded address or **Public** for
the shared public address. Each device opens the verified wallet and publishes its
signed key. Android uses the same keys and approval rule as the browser to derive the
address. It hides the address if a published key changes. The Public view labels the
on-chain visibility and reads the balance directly from the configured Zcash chain service.
When the service returns its full output limit, the displayed balance says **At least**.
Choose **Make private** below a funded public address to review the amount moving to this
wallet’s private ZEC address, the network fee, and the approval rule. Request approvals,
then open the move from **Approvals** on the signing devices. After enough devices approve,
**Prove and send move** submits directly to Zcash. The move shows confirmation after the
wallet scanner finds the expected private receipt.

Open **Home → Your assets → ZEC → Make public** to move private ZEC into the same wallet’s
public balance on Mainnet or Testnet. The dialog shows both balances and fixes the destination
to the wallet’s verified public Zcash address. The review shows the exact amount, network fee,
and required approvals. The amount and receiving address are visible on chain. Approve the move
from **Approvals**, then choose **Build proof** and **Send to network** on an eligible signing device. Activity labels the
result as a move within the wallet. Android reads the public balance again after it scans the
transaction.

Choose **Send → ZEC → Public** to pay a public or private Zcash recipient directly from
the public balance. The review shows the exact recipient, amount, fee, change returning
to the public address, and any private memo. Devices use **Approvals** for the same
payment as on web. Android checks the submitted transaction ID and distinguishes a
service-reported confirmation from one matched to a locally scanned block.

On the public Solana screen, **Create nonce** prepares this device’s sending account,
and **Enable USDC** prepares the wallet’s USDC account. Review each setup transaction
before the device’s fee address signs it. The composer checks a SOL or USDC proposal
against current mainnet accounts before it requests approvals. Signing devices can
review and approve it from **Approvals**. After the required devices sign, the proposing
device simulates and sends the exact signed bytes directly to its Solana RPC. Another
device with the verified wallet can take over after 30 seconds. An open wallet keeps
working through these steps while you navigate. **Check transaction** reads status, and
**Retry same transaction** is available for a locally unverified attempt.

**Activity** shows Zcash and Solana filter counts, groups recent records under Today,
Yesterday and This week, and labels incomplete history by source. Amounts for shielded ZEC
include the network fee and remain labeled as proposed until the payment is verified.
Open an entry to review, check, or copy its receipt as applicable. Android matches historical
SOL and USDC terms to the signed message and checks reported settlement with the configured RPC.
Home and Activity show a separate incoming ZEC preview when the chain service reports a matching
shielded payment before block inclusion. The preview leaves wallet balances, approval rules,
and tracked-request settlement unchanged. It expires after two minutes without a fresh read.
When the wallet scans the block, the receipt takes over the same Activity entry. Its date is
estimated from the block height. A public-to-private ZEC move and its matching receipt share one entry.

The app reads compact Ironwood mempool transactions from the wallet's verified chain connection
while the wallet is open in the foreground. The same Tor route applies to paired wallets.
Matching happens locally using the wallet's viewing key. The preview adds no chain data to backups.

Private Solana proposals appear in **Activity** as soon as the wallet reads their signed
records. A proposal and its execution receipt share one entry. Closed proposals open a
read-only record with the proposing device and approval deadline. Open **Private Solana →
Payment history** and choose **Older payments** to find earlier records. A receipt reported
by another device shows its amount and recipient after Android verifies settlement.

**Export CSV** takes a snapshot of the selected rows when you open Android’s document
picker. The exported columns include the date and source of the date, network, direction,
title, exact amount and status. The suggested filename includes the export time.
Android shows the export result below the wallet header
when the picker returns. The snapshot stays in memory across activity recreation. If the
Android process restarts during the picker, export the rows again from Activity.

Android encrypts signer records, contacts and scan snapshots at rest. **Protect this device**
migrates an existing saved vault in place or initializes a protected vault for a new install.
The Android credential prompt authorizes access to its Keystore-wrapped encryption key. With
protection on, Zigs asks for authentication when the app process starts or after **More → Device
protection → Lock Zigs**. The welcome menu also has device protection controls.
Choosing **Skip for now** leaves the existing device-only encryption in place.

Recovery saves signing access in a passphrase-encrypted `.zigsbackup` without signing
nonces. When this device holds a verified public or private Solana share, the file
contains the web’s combined device envelope. Restore checks both parts against
published records before saving them.

**More → Security & access** shows the device lock, approval rule, verified signing devices,
and recovery file progress. Each file starts unchecked. Saving an encrypted file records it
as saved. **Check recovery file** reopens a selected file and compares it with this
device’s current wallet and signing share. Older Zcash-only files can establish Zcash
coverage. A combined file can also establish Solana coverage once its share has been
verified. A two-phone file is checked against its signed pairing history offline.
Review the file and passphrase together before relying on recovery.

Local checks use the device vault. Other signers see a signed progress report for the
current safety number. The report carries saved and checked flags. File contents,
passphrases, and local evidence fingerprints stay on this device. **Check after losing
a device** estimates how many signing devices would remain and shows the wallet’s
required approvals.

## Verification

With one Android phone attached through ADB:

```sh
./android/gradlew -p android :app:connectedDebugAndroidTest
bash android/test/mixed/run.sh both
bash android/test/mixed/run.sh apple-interop
bash android/test/mixed/run.sh requests
bash android/test/mixed/run.sh security
bash android/test/contacts/run.sh
```

To verify mainnet Tor setup with one Android signer and one web signer, install both
debug APKs on a disposable Android emulator. With that emulator selected in
`ANDROID_SERIAL`, run the shared browser fixture.

```sh
ZIGS_TOR_MAINNET_SETUP=1 ZIGS_TOR_ANDROID_PEER=1 node solspike/harness/tor-wallet.spec.mjs
```

The fixture uses the same restricted Worker for both signers, with a synthetic
Tor transport and chain responses. It compares all 30 safety digits and both
wallet addresses. The mainnet setup fixture uses no funds.

The mixed harness uses Node 26 and the installed `web` and `cf` development dependencies.
The Testnet case also needs macOS on Apple silicon and Swift or the Xcode command-line tools.
It connects Android to the headless Apple controllers through a local Worker and a
synthetic chain. Each client creates its own 2-of-2 wallet, proposes and submits a
payment, and confirms the same transaction with the other client. The
`apple-interop` case runs just these two directions. When Apple sends, Android also
scans a separate receiving account and checks the incoming amount.
The Mainnet case uses three isolated signer records on Android and a
synthetic chain at a Mainnet consensus height. It exercises different signer seats, a batch
with memos, encrypted wallet conversation, and network-bound direct submission.
Both cases use synthetic data.
Public mainnet settlement and the physical iPhone test require separate verification.
The `network-messages` case funds an isolated personal account, proves a multipart
message, simulates a lost submission response and verifies the memo and transaction
on the sending and receiving accounts.
The `requests` case verifies Android and web links and proposal IDs, encrypted
record recovery on a second Android signer, reuse of an existing proposal, and a
confirmed request match after an isolated 2-of-2 payment.
The `security` case uses a newly generated wallet. It checks wrong-passphrase and
wrong-device files, keeps the original share, and verifies the signed recovery report
using a second signer and the web reader.
The Mainnet case also verifies public Solana setup on three synthetic signer seats,
reads SOL and USDC from a loopback RPC, rejects another genesis, and restores a combined
recovery file. The isolated payment fixture checks nonce and token account setup,
automatic 2-of-3 SOL and USDC sends, the fallback device, signed sessions using the web’s
reader, and confirmation after an interrupted response and controller restart.
The private Solana cases run a 2-of-2 setup with the native Rust bridge and the actual
web ceremony. They check address agreement on both networks, reject an altered owner
address, check the program accounts against isolated RPC responses, and verify combined
recovery with both the Android and web readers. These cases do not use live funds.
They also compare Shielded SOL, Shielded USDC and the legacy SOL balance with the actual
web engine through the same paginated history. The data includes confidential notes,
spends with no wallet tag, an altered note commitment, a caught-up empty history and
refusals for a lagging indexer, a repeated cursor and a substituted USDC registry account.
The funding case matches the Android deposit message with the web compiler. It
checks the exact fee, refuses edited deposits and failed simulations, retries after
a lost response, rejects a substituted receipt and distinguishes a same-amount note
from the note for the actual deposit.
The mixed private payment case verifies the same proposal with the Android and web
engines, combines their two signature shares on the web, and checks the resulting group
signature on Android. It exercises missing spend inputs, a substituted proposal account,
a mismatched signing package, and a repeated payment pair. The case uses a synthetic
first proof and account state. The Android-originated case generates its first proof and
fresh execution proof on device. Android coordinates the group signature, the web engine
checks the exact execution message, and the fixture simulates a lost submission response.
The test confirms that Android checks the existing submission without resending, rejects a
substituted receipt, and shares the finalized outcome only after checking the exact bytes.
It also imports the signer’s encrypted recovery file and opens that report from the restored wallet.
The report stays unverified for missing bytes, substituted bytes, or a different slot. Once
verified, the restored signer shows the original amount and recipient using historical inputs.
Those spent inputs remain unavailable for a new payment.
It also verifies that an empty fee address spends no attempts, that Devnet submits
without a second confirmation, and that Mainnet offers a retry after three failed simulations.

Run `bash android/test/mixed/run.sh private-single-approval` with
`ZIGS_TEST_PROVING_KEY` set to the public 1×2 proving key to verify Android's
1-of-1 and 1-of-2 private SOL sends on the Mainnet and Devnet fixtures. In the
1-of-2 case the second device approves and executes using its own fee account.
The web independently checks the signed proposal, approval, and execution.
Both cases recover the same finalized receipt after the fixture loses the
submission reply and the local execution record is cleared.
The same harness checks that an unexpected pool upgrade stops local proving setup.
The web reader recognizes the signed Android setting and both recovery readers preserve it.
To reproduce the proof check, run the `prove_fixture` example in
`android/solana-prover` with the pinned public 1×2 key. Pass the key path and the
example’s proof output file to `node android/test/verify-private-proof.mjs`.
The verifier compares the Android key catalog with the web catalog and checks the
synthetic proof using the web runtime.
Set `ZIGS_TEST_PROVING_KEY` to that same public key when running the mixed harness
to exercise Android proof generation, fee signing, and proposal creation. That test
checks that Android preserves the transaction after a lost response and publishes
the proposal only after verifying the exact finalized transaction and account.
`SolanaEngineTest` verifies an accepted web
USDC vector and a refused message through Android JNI.
The Mainnet case also verifies the three signed public ZEC keys and the shared address with
the browser engine, then checks the balance and rejects changed keys, mismatched outputs,
and duplicates. It checks that one approval cannot send a move, combines approvals from the
web and Android engines, and scans the resulting private ZEC receipt on the isolated chain.
The same harness sends public ZEC to a public address and to a private address with a memo,
rejects a memo for a public recipient, confirms both transactions against scanned blocks
on the sending and proposing devices, and verifies the remaining public balance.
On a disposable emulator, `WalletTransfersTest` with `-e syntheticTransfers true`
checks the Send and Receive routes, asset-specific draft fields, QR controls, and
the unavailable and Testnet address states using display-only fixtures. It checks the
private and public ZEC receiving choices and also checks
Activity filters, receipt navigation, and the CSV contents.
`MainnetWalletTest#privateZecMovesToTheWalletPublicBalance` with `-e mixedFixture 1`
and `-e syntheticMakeZecPublic 1` checks both approvals and the exact debit and credit.
Set `-e fixtureNetwork` to `mainnet` or `testnet` to match the running loopback fixture.
The web engine verifies the decoded output, and a changed public key blocks publication.
The contact harness uses the web WebSocket client, encryption engine, and message
signatures with a local Worker. It checks both invitation directions, signed Unicode
messages, local reopening, invalid signatures, a replacement contact key, and the
exchange of ZIP 321 requests made by the Android and web engines.

For the protection flow, use a fresh Android 34 emulator named `ZigsParityTest`
without a screen lock. Install both APKs built by
`:app:assembleDebug :app:assembleDebugAndroidTest`, then run:

```sh
python3 android/test/protection_smoke.py emulator-5590
```

The script installs a disposable screen-lock PIN and seeds one synthetic legacy record.

## Replacement wallets

Open **Settings → Advanced wallet management → Change devices** in the verified
original wallet. Choose the replacement wallet’s name, device label, and approval rule.
It uses the original wallet’s network and gets fresh keys and a new address. Android
saves the replacement before linking it. If linking is interrupted, **Resume replacement
setup** on the original wallet’s Home continues with the same saved wallet.

Home shows replacement links made on Android or web. **Review ZEC move** prepares a payment of
the confirmed shielded ZEC available to send after this device verifies the replacement. The review
shows both wallets, the exact receiving address, the fee, and the original wallet's approval rule.
The original wallet's devices still
approve and submit the payment. SOL and USDC stay in the original wallet.

If a move expires, **Review expired move** opens its original payment. **Propose again**
checks that the same replacement wallet and address are still verified, recalculates how much
ZEC can move, and keeps every original input. The new move needs fresh approvals. An original
wallet signer who compared addresses for the expired move compares the address again for the new one.

A signer who belongs only to the original wallet can get the receive address from a device
that verified the replacement, paste it into the move review, and tap **Check address**.
Android compares the address to the transaction’s decoded shielded destination. A match
applies to that proposal only. The signer can then choose **Approve move**.

**Cancel replacement link** appears when no move is pending. Cancelling leaves the new
wallet saved and keeps the original payment history. Previously submitted payments
can still confirm.

The private ZEC Receive screen asks senders to use the replacement address. Existing
payment history, saved requests, and activity stay accessible. The isolated fixture creates
the link, rejects a stale change, cancels and resumes the saved replacement, and checks
the exact 2-of-3 ZEC move at the receiving wallet. Run `bash android/test/mixed/run.sh wallet-replacement`.
The expiry fixture adds confirmed funds between proposals and checks settlement of the renewed
move. Run `bash android/test/mixed/run.sh wallet-replacement-renewal`.

## Release scope

- The relay carries encrypted coordination and authentication records. Android sends raw
  transactions straight to the chain service and checks its network and returned transaction ID.
- OkHttp provides HTTPS and WebSockets. The Bouncy Castle Java lightweight API handles
  portable Ed25519 record signatures. ZXing Core 3.5.4 (Apache 2.0) renders QR codes from
  verified local addresses. These packages have no vendor install scripts or native payloads.
  Native proofs and approvals use the shared Rust engine.
- The Tor connection check uses Guardian Project’s `info.guardianproject:tor-android:0.4.9.17`
  from Maven Central. Its BSD-licensed service wraps native libraries for the app’s
  arm64 and x86_64 builds and binds only on loopback. The upstream AAR SHA-256 is
  `9ffd3a8dab490733e1b29c7966922a9078989cd4ee386201a57d6c39d1403ddc`.
  The APK bundles the upstream Tor, JTorCtl, OpenSSL, Libevent, Zlib and Zstandard
  notices. The build uses the dependency’s required compile SDK and keeps Android
  API 33 as the minimum runtime version.
- Android can look up finalized private Solana transactions by proposal account when the local
  submission journal and signed receipt are unavailable. It checks the recovered transaction
  against the original threshold approval. A closed proposal with no verified result stays
  unverified. Business workflows beyond the scope below and live settlement of paired-wallet
  Solana payments remain open.
  The web public Solana signer has a nonce-cancellation intent without a proposal flow.
  Deployment and independent release review have their own repository procedures.

### Website connection development

The website bridge sends a ticket and an HTTPS destination to Android. The initiating
page keeps the request in memory. A same-origin page in a Custom Tab joins the request
only after receiving the wallet's port and challenge. Closing or navigating either page
ends the handoff. Android derives the website origin from the verified browser channel
target and rechecks the selected, unlocked public Solana Mainnet account at consent.
After the browser opens the connection page, its **Review in Zigs** toolbar action
returns to the native review. The review shows the site origin, wallet, network, and
public address before sharing it.

The browser entry and Custom Tabs service are enabled in builds with both
`zigsWebsiteBrowserPackage` and `zigsWebsiteBrowserCertificateSha256`. Supply the package
name and the SHA-256 digest of the installed browser's current signing certificate as
Gradle properties. The wallet source origin needs a Digital Asset Links
`delegate_permission/common.use_as_origin` statement for the signed Android app.
[Chrome's app association guide](https://developer.chrome.com/docs/android/post-message-twa)

The transport uses the Google Maven AndroidX Browser artifact under Apache 2.0. It
binds to the configured certificate-checked browser and uses that browser's tabs.
The browser check
`node web/test/android-site-bridge.mjs` substitutes Chromium windows and a MessageChannel
for the Android Custom Tab, while `WebsiteConnectionHandoffTest` verifies the Kotlin
protocol on Android. The installed browser check needs the signed app association.
Connecting saves permission for the exact website, wallet, and public Solana Mainnet
account in the encrypted catalog on this device. Open **More → Settings → Connected sites**
to see or disconnect that wallet's permissions. A website can also use its address
from Connect to request Disconnect through the same browser channel. The native
review checks the selected account and the site before changing access.

In a Connect request, **Create a separate website wallet** opens native wallet setup
with fresh keys, the usual protection and approval-rule choices, and fixed public
Solana Mainnet. The originating device saves the verified site alongside the new wallet
in its encrypted catalog. It starts public Solana setup once the shared wallet is
verified. Complete setup on the participating devices, then explicitly connect the new
public address. If the browser request has ended, reopen it with the wallet selected.
Disconnecting removes the site's permission while keeping the wallet reserved for that site
on this device.

A connected website can call `prepareAndroidSiteTransfer` with the public account,
`solana:mainnet`, the asset (`sol` or `usdc`), the recipient and an exact decimal amount.
Preparation returns the wallet's unsigned v1 transaction and a two-minute expiry.
Pass the same bytes to `signAndSendAndroidSiteTransaction` for native review. Android
checks the site permission and exact bytes again, then publishes through the wallet's
regular approval flow. The website receives the signature after direct Solana submission
or on-chain confirmation. Closing the browser request leaves a published proposal in
Approvals and Activity. Run `bash android/test/mixed/run.sh website-payments` for the
isolated dedicated wallet setup and public SOL and USDC payments.

## Personal wallet plans

Open **More → Wallet plan** to compare Individual, Pro, and Enterprise. The cards use the
same artwork as web and display the plan reported for the selected online wallet.
Upgrade or renew with a private SOL invoice for 0.5 SOL total for up to ten wallets. Use the same billing profile to add an additional wallet without another payment. Copy the destination from the
review, send the exact amount, and check the private receipt against the original invoice.
The plans service activates the paid period after it verifies the receipt. Stopping Pro
keeps access through the end of the paid period. Billing cannot debit a wallet automatically.

The encrypted device catalog retains the invoice and its check state by wallet and service
origin. The app preserves an uncertain invoice after a restart and asks for the original
receipt before another payment. Business conversion remains available from the Enterprise card.

In standard wallets on deployments with plans, starting a manual ZEC batch requires Pro or
Business access on the selected wallet. Existing drafts, payment request imports, and payment
approvals remain available after Pro ends. The Tor wallet shortcut in **Privacy & network** uses eligible wallets
on the selected service. The standalone Tor wallet entry and connection diagnostics remain
available for wallet access and recovery.

New Individual wallets on deployments with plans show the launch price or the 0.2 SOL one-time
price before setup. Android saves the wallet reference and signer material in the encrypted
device catalog before reserving the price. If a private payment is due, setup opens only after
the plans service verifies the original invoice. A pending attempt appears in **Your wallets**.
Selecting **Add Pro after setup** opens the separate optional 0.5 SOL monthly subscription once the wallet
is ready and its initial plan is confirmed. An unpaid Pro invoice leaves the wallet Individual.

The local Worker check `individualProRecoversCheckoutAndSharesVerifiedStatusWithWeb` verifies
lost-response recovery, private receipt checks, Android and web status, and stopping at period
end. It also checks batch access on each wallet and Tor shortcut access across wallets on the
same service. The emulator checks expiry while a draft is open and the Tor shortcut states.
`individualSetupReservesOneWalletAndReusesTheOriginalPrivateInvoice` checks free reservations,
private setup invoice recovery, and the separate Pro invoice against the isolated Worker.

## Cards

Open **More → Cards** in a standard wallet, or **Cards** in the tablet sidebar.
Android checks the standalone Cards service before showing account setup. Device
protection secures the independent card key. Sign in, save an encrypted card wallet
backup, link the dedicated Solana account, then connect to Laso. A saved backup must
open and match the account before the link action becomes available. The backup format
is shared with web Cards and restores the same address. Wallet signing shares and
wallet identifiers stay out of these requests.

Choose a prepaid card value to check the card account balance and any USDC shortfall.
Fund the dedicated account from another wallet or open the standard public USDC send
flow with the exact destination and shortfall. Wallet approval rules apply to that send.
The card payment has a separate review with the exact USDC amount, issuer address,
fee sponsor, and deadline. Android signs with the dedicated card key and submits the
approved envelope to the standalone Cards service. The wallet relay handles only the
regular wallet's encrypted signer coordination.

Android saves the order reference in the encrypted vault before dispatch. If the reply
is interrupted, **Check order status** opens that order. **Your issued cards** shows
masked records, expiry and checked balances. The loopback fixture uses the real Cards
Worker with synthetic issuer and Solana responses. It verifies the native payment,
reopens the same order after a lost response, and checks that the issuer received one
paid request. It also verifies Android and web backup compatibility and rejects altered
approval terms. Live funded acceptance and the issuer release gates still apply.

## Business and Enterprise

Open **Business and Enterprise** from the welcome screen or **More**. With Business enabled on the
selected connection, Android can create a workspace, accept web-format invitations, switch verified
workspaces, restore encrypted Business access, and display treasury balances and pending approvals.
From **Treasury**, choose **Open payout details** or **Open pay run** to open the
pending batch in its source wallet’s Business records. Opening a batch rechecks your
current wallet duties before loading its details.
Admins can invite teammates, edit explicit wallet duties, revoke membership or invitations, and cancel
Pro renewal. From **Billing**, admins can review a 1 SOL monthly private payment invoice, copy its exact
destination, and check a receipt from the wallet that paid. Pending or unverified receipts retain their
original invoice. The receipt must be verified by the service before Pro becomes active. Invoices can be
reopened by their reference, including after the payment window expires. Renewal requires a separate
authorized payment.

With an active plan and an available slot, **Create Business wallet** opens the normal
Android setup review under that Business. Android saves the wallet and operation reference
before reserving a slot. The relay records wallet creation and the Business service confirms
the assignment. Once that assignment is verified, the normal invitation and safety-number flow
enrols the signers. A stopped setup appears as **Business setup pending** in the saved-wallet
list and can be reopened from **Resume Business wallet setup** in the workspace.

For an existing online wallet, open **More → Wallet plan**. An admin with an active
plan selects the Business and requests conversion. Existing wallet signing devices
can review the same request on Android or web and approve the named Business. Once
the wallet’s threshold is met, the requesting billing admin applies the conversion.
The same wallet address and signing rule remain in force. The Business service
requires an independently enrolled signer roster or a configured quorum verifier.

Business support confirms the message and the optional wallet reference before sending.
In **Recipients**, authorized preparers can propose a new destination or a change to an existing one.
The review shows the full current and proposed addresses, their payment routes, and their visibility.
A different authorized reviewer approves the exact revision. Business payouts can use a saved
recipient once its destination is approved. Business-wide records appear in other assigned wallets.
Manage them in the wallet that created them. An interrupted proposal reopens against the same saved change.

In **Payouts** and **Payroll**, choose the source wallet, add rows individually or import a CSV,
and save a draft. Payout templates can supply the starting rows. Review the exact total for each
asset, each destination, and the visibility of its route. Payroll accepts shielded Zcash and private
Solana rows. Queueing puts each row in the wallet approval workflow. **Review in signing wallet**
opens the normal fee and payment review for shielded Zcash and private Solana. Once the wallet’s
required signers approve, the wallet submits to its configured chain endpoint. The Business service
checks chain evidence for settlement and decides whether a failed row is eligible for retry.

In **Expenses**, select the source wallet, enter the reimbursement amount and destination, and
attach a PNG, JPEG, or PDF receipt up to 64 KiB. Review the exact terms before uploading the
receipt. A different authorized reviewer can inspect the receipt, approve the claim, or return or
reject it with a reason. The submitter can correct a returned claim and attach the receipt for the
new revision. An approved claim opens the same reimbursement in **Payouts** each time. The wallet’s
usual approval rule applies before submission, and verified settlement updates the claim.

In **Accounting**, choose a wallet, an inclusive UTC date range, and optionally a payment batch.
Review the row count and fields before saving the CSV with Android’s document picker. The Worker
checks the same scope again before Android writes the file. With the wallet’s accounting duties,
**Categories and references** opens a payment item and saves edits against its current revision.
Enterprise is a preview with a contact action.

The Android Business identity is separate from wallet signing access. It lives in the encrypted vault,
scoped to the current connection. Business access continues to require a valid membership on that service
after a recovery file is restored. The Business plan shows unavailable when the selected server disables
wallet plans. Live billing also requires the service's configured private receiver and receipt verifier.
Live batch and reimbursement settlement requires the Business service’s configured chain verifier.

### Business direction review

The workspace uses the Zigs Manrope text roles, light and dark palettes, themed panels, and native
controls. The overview prioritises the workspace, current role, plan status, and treasury. Example
balances carry an explicit label. Treasury totals exclude stale balances, and wallet duties determine
which wallets and records appear. This work adds no motion or artwork.

For the mixed-client test, start `node android/test/mixed/business-fixture.mjs`, reverse the Android
ports 18791 and 18792 to the host, and run `BusinessWorkspaceTest` with
`-e syntheticBusiness 1`. The fixture runs the repository Worker and SQLite Durable Objects on
loopback, uses synthetic balances and memberships, and blocks outbound requests. The display-only
`WalletTransfersTest#businessPreviewAndVerifiedTreasuryUseDistinctStates` check runs on the Android
emulator with `-e syntheticTransfers true`.

### Business billing direction review

Billing opens within the same wallet shell and uses the existing Manrope roles, opaque panels, Back
action, and clipboard control. Invoice review keeps the exact amount, network, and deadline together.
The payment destination and receipt check are separate actions. The invoice result and Pro status use
separate service evidence. The destination is available for payable invoices. A checked, expired, or
replaced invoice remains available by reference. The encrypted device catalog retains invoice records
and whether a receipt check began. The Business access recovery file retains its web-compatible format.
This work adds no motion or artwork.

The Android Worker test covers invoice and subscription transitions, receipt replay, mismatched terms,
and reopening expired invoices with a synthetic verifier. The emulator's
`WalletTransfersTest#businessInvoiceSeparatesPaymentFromSubscriptionActivation` checks the visible
payment and subscription states in both palettes. Live receipt verification depends on the deployed
billing verifier described in `docs/plans/private-billing-contract.md`.

### Business wallet creation direction review

The existing Android wallet setup controls, Manrope text roles, and panels carry the Business
choice through review. The review names the workspace and displays slots used, network, and
approval rule before Start. An interrupted attempt remains visible by its saved wallet name.
The same native engine owns signer setup and address verification. This work adds no motion or artwork.

The synthetic Worker test interrupts the response after wallet assignment commits. It reopens the
same saved wallet, verifies the same slot with the Worker, and completes a two-device Mainnet
ceremony on an isolated relay. The display test `businessWalletReviewShowsSlotUseAndUnfinishedSetup`
checks the review and resume states. A reservation that expires after root creation requires
reconciliation by the Business service or a supported conversion flow.

### Business wallet conversion direction review

The wallet plan page reuses the native wallet shell, Manrope text roles, and opaque
Zigs panels in both palettes. The review names the wallet, network, exact Business
and billing references, subscription price, and required signatures. It separates
the signing device’s approval and the admin’s action to apply the assignment. The
record can be rechecked after a lost response. This work adds no motion or artwork.

The isolated Worker test uses a matching proof from an Android signer and the web
signer on the encrypted relay. It rejects duplicate, stale and differently bound
approvals, recovers a committed assignment after a lost response, and checks that
the existing address and signing rule are still valid. The emulator test
`businessConversionShowsSignerAndAdminActionsAtTheRightSteps` checks the two roles.
Live conversion depends on deployment-managed signer enrolment or the approved
quorum verifier described in `docs/plans/private-billing-contract.md`.

### Business accounting direction review

Accounting uses the Business wallet selector, Zigs Manrope roles, opaque panels, and Android’s
date and document pickers. Export keeps the wallet, inclusive UTC dates, batch scope, reviewed
row count, and actual column names together. Amounts and fee fields keep their smallest-unit
precision. Categories and references have their own editor and use the service’s revision check.
The screen adds no artwork or motion.

The isolated accounting test checks day boundaries, wallet and payroll permissions, stale reviews,
concurrent annotation edits, exact CSV contents, and Android’s file writer. The emulator test
`businessAccountingReviewsTheSelectedDatesAndPreventsEmptyOrExpiredSaves` covers the date chooser
and reviewed, empty, and expired states. Batch choices require permission to read payout records.

### Trusted recipient direction review

The recipient view uses the existing wallet selector, Zigs panels and Manrope roles. The review
puts the full destinations and payment routes next to their visibility and approval status.
The existing confirmation dialog gives the reviewer the next action. The editor uses separate
asset and route choices. The screen adds no artwork or motion.

The isolated Worker test covers Android submission, web approval, a later Android approval,
pending destination enforcement on payout drafts, Business-wide sharing, stale revisions, and
recovery after a lost response. The emulator test
`businessRecipientReviewShowsBothDestinationsAndRequiresAnotherReviewer` checks the review in both palettes.

### Business payout and payroll direction review

Payouts and payroll reuse the Business wallet selector, Zigs panels and Manrope roles. The editor
focuses on one payee at a time and the review shows each full destination and exact amount. Batch
review, queueing, and wallet signing each have distinct actions. Android rechecks the approved row
against the queued terms and reopens the same payment proposal after a retry. The screen adds no
artwork or motion.

`BusinessWorkspaceTest` covers CSV import, interrupted draft saves, stale reviews, repeat queueing,
and payroll route enforcement. To exercise the shielded Zcash payment, also start the mixed-wallet
chain fixture in Mainnet mode, reverse port 18808, and pass `-e syntheticBusinessZec 1`. The two
synthetic wallet signers use an isolated chain fixture. The emulator's
`businessPayrollShowsExactTotalsAndRequiresAFreshReviewBeforeQueueing` covers the review and expiry.

For private Solana, the existing payment review adds the Business batch and payee alongside the
amount, private address, account funding, and fees. The Business service reserves the same proposal
reference for Android and web. Android checks the review and simulates creation before requesting the
reservation. A verified reservation allows the device to save its signed creation and send it directly
to Solana. After a lost chain response, the device checks that signed transaction and its proposal
account before publishing the proposal for the other signers. A reservation without a verified proposal
can be checked against settlement before the service permits a retry.

`PrivateSolanaWalletTest` with `-e syntheticBusinessSolana 1` uses both loopback services. Use the
Mainnet fixture with the public proving key and `-e syntheticPaymentProof 1`, and reverse the Business
ports as well as the wallet fixture ports. The web signer verifies the Android proposal and contributes
the second signature. `businessPrivateSolanaReviewShowsWalletPayeeAndCosts` checks the native review.

### Business payout schedule direction review

Open **Payouts → Schedules** for a wallet where you manage schedules. Choose a reusable batch,
a first review date and time, and a repeat interval of 1, 7, 14, or 30 days. Android uses the existing
Zigs panels and native date and time pickers. The review names the wallet, template, exact start time,
and interval. Repeat intervals follow UTC. A schedule creates a payout draft for review. Wallet
signers still approve the resulting payment through the normal workflow. Pausing or cancelling a
schedule affects future drafts. Previously created drafts stay in Payouts.

The Worker creates each due draft using a stable reference. Android can open the latest scheduled
draft and recover a committed schedule after a lost response. `payoutSchedulesRecoverAndCreateOneReviewableDraft`
uses the local Worker to check wallet scope, recovery, web reads, pause, resume, cancellation, alarm
execution, manual creation of a due draft, and reopening the same draft after an edit.
`businessScheduleReviewShowsExactTimingAndCreatesOnlyDrafts`
checks the review, expired start times, and daylight saving time transitions in the emulator.

### Business expense direction review

The claim review keeps the source wallet, exact amount, destination, and chosen receipt together.
Android uses the system document picker to choose receipts and to save a receipt explicitly opened
by an authorized reviewer. Returned claims show the reason and preserve their history. The claim
and wallet reimbursement keep separate statuses. The Android payout review uses the approved
claim’s amount and destination. Claim submission recovery stays in the device’s encrypted storage.

`expenseClaimsRecoverAcrossClientsAndOpenOneBoundReimbursement` covers Android and web review,
lost-response recovery, stale revisions, receipt export, and repeated reimbursement opens.
`businessExpenseReviewShowsExactAmountAndReceiptBeforeSubmitting` checks the native review. With
`-e syntheticBusinessZec 1 -e syntheticExpenseReimbursement 1`, the Android Worker test runs a
2-of-2 reimbursement against the separate loopback Zcash fixture and checks the updated claim.

## Device protection direction review

The hosted wallet asks users to protect their local share before they create a wallet.
Android uses the same decision order and explains skipping before advancing setup.
Existing Zigs text roles, themed panels, buttons, and the global error area carry the
flow in both palettes. Android owns the native credential dialog, while the wallet
controller advances only after the encrypted vault is saved. The wallet name, network,
and approval review remain explicit. This step adds no motion or artwork.

Acceptance covers skip, prompt cancellation, protected restart, manual lock, and
existing-wallet migration with synthetic data. A credential prompt on one Android
configuration does not establish support for all biometric hardware.

## Direct chats direction review

The Messages page uses the web's New chat and Join chat labels.
Standalone chats also appear in the welcome menu. Existing wallet conversations and
payment discussions retain their own routes. Compose reuses Zigs panels, text roles,
form fields, and themed controls. The message sender label and warning describe the
signature checks. Message entry clears after the relay accepts the send. The system
share sheet is a separate action. The screens add no custom motion or artwork.

## Public Solana direction review

**Home → Your assets** shows ZEC, SOL and USDC with separate public and private balances.
Android reads the verified public addresses on their own network and adds the balances exactly.
An unavailable side shows a dash and a partial public ZEC read shows its lower bound. If a
private balance comes from a saved scan, Android labels it. A funded SOL row opens either
move dialog from Home. The ZEC row offers moves in both directions.
The information buttons beside the private balances open three-step examples of what
wallet participants and the public can see. The private Solana examples appear once a
private account is verified. The examples share the web illustrations and respect the
device’s animation setting. All steps can be selected manually.

The public asset entry follows the verified shared wallet. The setup shows whether
device 1 needs to start, other devices need to join, or the keys are ready. The ready
screen names the Solana network and approval rule, distinguishes the wallet and fee
addresses, and uses the existing native panel, QR, copy, and share controls. A balance
error leaves the amount unavailable. The same layout uses the current theme and
adds no artwork or motion.

The payment area uses the same asset names, approval requirement, network, recipient,
fee address and exact fee and account funding amounts that the web checker returns.
Both transfer entry screens use the existing solid button edges and Manrope type.
Selection stays visible at large type sizes, and public visibility appears next to the
asset and network choice. The complete checked address and QR keep their own space.
Account setup and group approvals have separate actions. The review explains automatic
submission before a device approves. Confirmation comes from the direct RPC, and the
wallet keeps unknown outcomes visible while it checks status. The scoped test uses synthetic
accounts. Private balances and funded public settlement have separate verification
requirements.

When a wallet has both sides verified, open **Public Solana → Make SOL private**. The native
dialog follows the web layout with **From public** and **To private** balances, a visibility note,
and an amount field. The review shows the wallet, exact SOL amount, fee, and approval rule.
The destination comes from the wallet’s verified private keys. Create this device’s nonce account
in **Payment setup** before the first move. Activity records the result as a move within the wallet.

`movesPublicSolIntoTheSameWalletWithTwoApprovals` with `-e syntheticSharedSolana 1` checks both
signer approvals, the web-compiled deposit bytes, the public debit, and the same wallet’s private
credit on the isolated Mainnet and Devnet fixtures. `solanaMakePrivateMatchesTheBalanceMoveReview`
checks the dialog and review on Android.

Open **Private Solana → Make SOL public** to move SOL back. The two balance cards reverse
direction, and the review shows the exact receiving address from the same wallet’s verified
public keys. The amount and receiving address are visible on Solana. The move uses the
private payment approval process, including on-device proving and direct Solana submission.
The wallet lists the verified result in Activity as a move between its balances.

`androidAndWebAgreeOnThePrivateWallet` with `-e syntheticPaymentProof 1 -e syntheticMakeSolPublic 1`
exercises the withdrawal through two approvals and checks the receiving balance in the isolated
Mainnet and Devnet fixtures. `solanaMakePublicShowsSameWalletAndExactReceivingAddress` checks
the mirrored dialog and exact-amount review on Android.

The Activity ledger uses the same opaque rows and hierarchy as Approvals. Dates group
records without changing transaction states. Opening a record reveals the full recipient
or transaction ID, while the list shows its asset, exact amount, and current status.

## Private Solana direction review

The private Solana screen shows the network, approval rule, program authority and
setup action before the receiving controls. The existing Compose panels, typography,
copy, QR, and share controls carry the flow in both themes. Long receiving addresses
use the web’s preview and full-address disclosure. Copy, share, and QR use the exact
address. The wallet controller gates receiving on the signed setup and a separate
program-account check. Failed checks hide the address and offer a retry. The screen
adds no artwork or motion.

Acceptance covers a mixed Android and web ceremony and combined recovery with
synthetic keys, both networks, wrong program and network responses, and a narrow
viewport with larger type. Live funding and settlement have separate verification
requirements.

The private asset rows use the existing typography and panels on Home and the private
Solana screen. They keep each amount and unit separate and show the last checked slot
when a refresh is pending or fails. The Android scanner owns balance updates, and the
UI presents progress and results without animating amounts. The balance tests cover
loading, empty, funded and unavailable states in both themes with larger type.

The Android scanner links fixed Apache-2.0 releases of `spr-transaction`,
`spr-keypair` and `spr-interface`. These provide the upstream note decryption,
commitment verification and canonical SPL registry format. Cargo locks their
transitive dependencies for both Android ABIs. The scanner uses Android’s existing
HTTP client and a separate native library. It has no install hooks or prover service.
The history request and pagination format follows the browser’s pinned Photon protocol.

The Add SOL review uses the existing native document panel and exact-value text.
The review shows the network, both addresses, the amount, and the quoted fee.
The receipt shows submission evidence and indexer visibility as separate states.
The payment controller owns those transitions. The screen adds no artwork or motion.
Synthetic checks cover large type in both themes and the direct submission path on
both networks. Live funding requires separate verification.

The separate Android proving library uses the web runtime’s exact zopro source revision
from Helius, under Apache-2.0 with the upstream BN254 code also available under MIT.
Android builds its CPU backend for arm64 and x86_64. Cargo locks the Rust dependencies.
At runtime, the app downloads only public proving keys from the pinned key catalog.
Proof input and generation stay on the device. The native send screen uses the locked
Privacy Rings Rust client to assemble the owned notes and public Merkle data. It verifies
the proof against the assembled transaction before the Zigs rules check the proposal.

A signed payment without a known transaction ID offers **Check transaction** in its approval
or history detail. Android reads up to 16 finalized signatures for that proposal account and
verifies a matching transaction using the saved approval and historical private inputs. The
normal receipt can then appear on the other signing devices through encrypted coordination.
Run `bash android/test/mixed/run.sh private-solana` with `ZIGS_TEST_PROVING_KEY` set to the
public 1×2 proving key to check both isolated networks. The fixture discards the original
journal, checks that a creation-only history gives no receipt, and verifies the recovered
settlement with one submission total.
