# Hardware multisig protocol and verification

Hardware multisig adds a new 2-of-3 wallet with two software signer seats and one Ledger Flex.
A hardware seat uses its own share in two independent ceremonies for Zcash and Solana. The
initial test configuration is Zcash Testnet and Solana Devnet. The public and private
Solana routes use the same enrolled Ed25519 key group with distinct signing contexts.

The snapshot’s lockfiles and shipped engine
interfaces govern compatibility. Zcash uses PCZT 0.10.0, Orchard 0.16.0 and the pinned RedPallas
implementation at ed49e9ca0699a6450f6d4a9fe62ff168f5ea1ead, with frost-rerandomized 2.1.0.
Solana uses frost-ed25519 2.2.0. Both use the repository's existing frost-core 2.2.0 patch. Freeze real DKG and signing vectors separately
from the curve-operation smoke vectors.

## Shared state and canonical bytes

Every protocol reader verifies the complete authenticated roster before using its keys. Wallet
identity, wallet-scoped Ed25519 seat identity, per-chain X25519 DKG recipient keys, FROST share
identities, and transport connection are separate. Device challenge keys prove continuity with
the paired seat. App provenance and a user check on the trusted display bind the enrollment
to the intended hardware app. USB presence and app metadata are connection observations.

Hardware protocol v1 uses fixed byte layouts and binds the network profile to every roster. The
domain strings include the trailing NUL. The tables list fields in wire order.

| Record | Domain | Fields following the domain |
| --- | --- | --- |
| Roster | Zigs_HardwareRoster_v1 | One byte each for network profile, threshold, and seat count. Values 1, 2, 3. Ten wallet ID bytes. Separate 32-byte Zcash and Solana ceremony IDs. Three seat records in ascending order. |
| Seat | Included in roster | One-byte seat number, one-byte kind, and three 32-byte public keys in this order. Ed25519 identity, Zcash box key, Solana box key. Kind 1 is software and 2 is hardware. |
| Pairing proof | Zigs_HardwarePair_v1 | Network profile, threshold and seat count bytes. Ten wallet ID bytes, one seat byte and a fresh 32-byte challenge. Device Ed25519 identity key and two 32-byte X25519 peer keys in Zcash then Solana order. |
| Roster consent | Zigs_HardwareRosterConsent_v1 | 32-byte roster hash and one-byte seat number. |
| Chain receipt | Zigs_HardwareChainReady_v1 | 32-byte SHA-256 roster hash. One-byte chain ID. 32-byte public package hash, 32-byte ordered receiving-address hash, and one-byte seat number. Chain IDs are 1 for Zcash and 2 for Solana. |
| Proposal scope | Zigs_HardwareProposal_v1 | 32-byte roster hash, one-byte signing path, 32-byte proposal ID, 32-byte attempt ID, 32-byte group-key hash, 32-byte transaction digest, and two seat bytes in ascending order. Paths 1, 2, and 3 are shielded Zcash, public Solana, and private Solana. |
| Payment proposal authorization | Zigs_HardwarePaymentAuthor_v1 | One-byte software author seat, eight-byte big-endian journal generation, and the complete canonical proposal scope. |
| Fixed-message test authorization | Zigs_HardwareProposalAuthor_v1 | One-byte software author seat and the complete canonical proposal scope, whose attempt ID commits to the test generation. |

The browser derives the pairing code from the first 16 bytes of the SHA-256 transcript hash.
The device shows the same code, both network names and the signing rule before allowing an
Ed25519 identity signature over the transcript. The browser verifies the proof against the
candidate's wallet-scoped identity. A pairing proof establishes key possession. The test
firmware keeps candidate keys in volatile memory and generates fresh keys for another check.
Enrollment and device provenance verification require their own gates. Each seat confirms
the roster code before its identity signs the roster hash. The device checks its own candidate
keys and wallet ID against that roster and checks all three identity signatures. A software
seat generates its chain share only for the confirmed roster. Zigs Test accepts the roster
in two bounded commands, signs it after physical approval, and checks all three identity signatures against the
displayed roster hash. The reserved test roster enables a one-session encrypted exchange
for Zcash followed by Solana. The device verifies each peer signature before opening its
contribution and returns the public key package hash. The full test firmware holds private
artifacts inside the app and makes them available to the disposable test slot only after
both sets of receipts and device confirmation. The browser independently computes the same
public package with each software engine and compares the results.

The desktop creates a signed phone invitation for the fixed 2-of-3 Testnet profile. The
invitation authenticates the wallet ID, initiating desktop identity, seat roles and a random
setup secret. The phone pins that desktop identity and sends a fresh challenge before USB
pairing. The Ledger signs the wallet, seat, challenge and its three candidate public keys. The
phone independently verifies the signature against the challenge it generated and checks the
same keys in the proposed roster. Both devices compare the roster code and every participant
signs the same roster. The setup namespace
and its credentials are separate from the wallet and its signing keys. The desktop and phone
store encrypted setup records in fixed sender slots in this temporary namespace. Each slot URL
is derived from the setup secret, and the engine authenticates ciphertext to its exact slot. The
relay receives a separate write credential and one opaque payload per slot. The receiver stops
if a record it has observed is removed or replaced. Tests exercise the signed invitation and all
four enrollment records through this channel with two isolated software participants. The
desktop and phone controllers both derive the roster code locally. The phone waits for the
desktop's verified Ledger acknowledgement before advancing to the key exchange. The desktop
keeps its existing consents when it retries publishing that acknowledgement.

The Zigs wallet chooser exposes this preview on loopback with `?hardware=1`. Both participants
protect their browser with a passkey. The desktop connects by USB and checks the test app
version and protocol before the user starts the Ledger identity check. A disconnect at the
compatibility step returns to Connect Ledger. The roster confirmation follows the identity
check. Both participants compare the roster code and complete both key exchanges
with the Flex. The phone signs a receipt for its protected save before the desktop requests
the Ledger save. The desktop checks the device's stored wallet digest with a separate read.
The browser test runs two profiles against a local Worker and can connect WebHID reports to
the compiled Flex app in Speculos. This preview uses disposable keys and leaves funding and
payments unavailable.
See the [hardware wallet preview handoff](hardware-preview-handoff.md) for the enrollment browser
check and verified platform coverage.

Each software participant manages its private chain share and viewing seed locally. The
coordinator exchanges public records and recipient-encrypted packets and receives both sets
of signed receiving receipts. The software participant verifies all three receipts before
passing its completed material to a local storage callback. The emulator test can run the
two software participants in isolated JavaScript workers with independent identities and
keys. Each chain runs seven ordered exchanges over the encrypted setup channel. The phone
invokes its own signing engine and sends back only verified public records or peer ciphertexts.
Both workers verify the same roster, run both chain exchanges with the Flex emulator,
and validate a software-only signing pair for each test message. The loopback preview saves
both software records using the same passkey-protected Zigs vault as the existing browsers.

Use the pinned suite's canonical public-package encoding before hashing. The receiving-address
hash covers an ordered list of canonical address strings, each prefixed by its two-byte
big-endian length. Order is shielded for Zcash and public then private for Solana. Derive and
check these objects locally before signing a chain receipt. Three authenticated receipts for
each chain are required before showing the receiving addresses.
For receiving-key derivation, each seat contributes separate random material per chain. The
commitment covers the chain, roster, ceremony, FROST transcript, and seat. The ordered
secret shares feed HKDF-SHA-256 only after each one matches its commitment. The derived
seed feeds the existing ZIP 2005 viewing-key derivation and the Devnet Solana PDA roles.
The browser and device tests share fixtures for the viewing-seed agreement and ordered
address hash, and the device computes receiving addresses with the same chain parameters
as the software engines. After the FROST exchange, each participant signs its commitment
before the group opens any encrypted reveals. In the reserved test ceremony, the device
checks the reveals, derives the receiving addresses locally, and signs the corresponding
chain receipt. The browser compares the independently calculated address hashes and
verifies two software signatures and one hardware signature on each chain. This path
uses disposable keys. The full test image accepts both sets of receipts on the device,
then saves an app-local test record after separate device confirmation and exact readback.
A subsequent connection can check a digest of the public record. Physical persistence and funded
tests remain pending. A recovery rehearsal precedes the funding step. An interrupted or
unverifiable setup stays incomplete.

The hardware ceremony encrypts peer contributions with separate per-chain X25519 keys,
HKDF-SHA-256 and AES-256-GCM. This packet format is scoped to the hardware protocol. Its context
starts with Zigs_HardwareDkgBox_v1 and a NUL byte, then one-byte suite, sender, and recipient
values, a four-byte big-endian sequence number, and the 32-byte roster, ceremony and transcript
identifiers. The SHA-256 context hash is the HKDF salt. The complete context is the HKDF info
and the cipher's associated data. A packet holds a fresh 12-byte nonce, bounded ciphertext,
and a 16-byte tag. Signing identities authenticate the surrounding ceremony records. The
browser path uses non-extractable software key handles. Device holders must use their native
protected implementation before any real DKG peer contribution can be exchanged.

Round-one records use the Zigs_HardwareDkgRecord_v1 domain and a NUL byte, followed by the
roster and ceremony identifiers, suite, round, sender, and recipient bytes, a zero
transcript field, and the canonical FROST broadcast. The recipient byte is zero for a broadcast.
Each seat verifies all three identity signatures and hashes the broadcast packages in seat order
under Zigs_HardwareDkgTranscript_v1 with the roster, ceremony and suite. Round two signs the
same record header with the common transcript and the encrypted recipient-specific packet.
Verify the expected sender, recipient and transcript before opening the packet. A participant
that sees a different broadcast for a seat computes a different transcript and refuses
contributions bound to the other view.

The software proposal writer authenticates the scope and journal generation. The device derives
the transaction digest and group-key hash from its reviewed bytes and enrolled state.
The signed round messages also bind the scope, selected commitments, firmware-required
generation and signing package.
Payment share records authenticate both selected seats' complete commitments and the signer's
partial shares in the reviewed action order. The software engines convert the fixed hardware
records to the same commitment and share structures used by the wallet's chain signers.
Changing the pair starts a new proposal. The browser proposal verifier checks the author's
signature, selected pair and generation against the participant's independently reviewed payment
before starting its round. Selected participants and verified contribution are
displayed separately. Each chain and each live signing attempt uses separate nonce state.

The Rust attempt journal models one in-flight attempt for a wallet and chain. It persists and
reads back the authenticated generation and scope before publishing a commitment. The active
nonce and its non-copyable ticket are volatile. A reboot abandons an interrupted attempt. Before
any share leaves the device, the ticket is consumed and the durable journal is read back. An
uncertain storage result releases no share. Hardware persistence, SDK behavior across upgrades
and actual fault injection remain separate from host tests of the journal.

The reference signing state reconstructs the FROST package using the committed action
order, the selected peer's authenticated commitments, and the reviewed message. The
commitment signature covers the scope hash, message type, seat, eight-byte big-endian
generation, commitment count, and commitment bytes. For public Solana it recomputes
SHA-256 of the exact reviewed message, while private Solana uses the verified approval
digest. Zcash checks the randomized key at each reviewed spend action before generating
an independent nonce for that action. The scope, roster and enrolled group hashes are
recomputed before the durable attempt starts. The host test exercises a changed message,
an authentically signed commitment from the wrong seat or a different journal generation,
and an uncertain journal write. The Zcash host integration uses a synthetic note, runs the
browser projection and both review paths, and attaches a verified randomized signature
to the original Ironwood PCZT. A changed randomized key is refused before nonce allocation.
The full Flex test image can use its saved disposable shares for two fixed fixtures. The Solana
fixture starts with a reserved message version. The Zcash fixture signs a domain-separated digest
with one fixed test randomizer. The browser and the device rebuild the probe scope and both check
an enrolled software author's identity signature. The device approves the selected pair, writes the
attempt, authenticates the peer's commitment, consumes the attempt, and signs a receipt binding
the scope, generation, both commitments and output share. The browser aggregates and verifies
each individual share against its enrolled verification share, then checks the aggregate against
the enrolled key group. The browser's two software seats exist only in the
open test tab. Each chain keeps an independent nonvolatile generation, and reading the journal
abandons a committed ticket whose volatile nonce is gone. Physical power-loss tests and real
transaction signing remain pending.

## Atomic setup

The setup coordinator starts with a confirmed roster and verifies receipts in Zcash then
Solana order. Its states are `NOT_STARTED`, `ZEC_DKG_PENDING`, `ZEC_DKG_VERIFIED`,
`SOL_DKG_PENDING`, `SOL_DKG_VERIFIED`, `BOTH_VERIFIED`, `ABORTED`, and `RECOVERY_REQUIRED`.
The last successful chain check and the saved wallet are separate milestones. The isolated
browser preview displays each network as verified only after its complete receipt check.
Those checks precede the protected saves and the final recovery rehearsal.
The test panel computes the expected saved record from the roster and both sets of receipts.
It compares the write response and a separate read before exposing signing and recovery.
A failed exchange discards the provisional software material and closes the device's
provisional ceremony when connected. A fresh pairing generates new ceremony IDs and
independent keys. An uncertain save can be reconciled in the same tab by reading a matching
device record. Reconciliation never repeats the save. The regular wallet creation flow
still needs independent software seats and a verified transaction-capable app.

## Software-seat recovery

A software seat backup uses the existing Zigs Argon2id and XChaCha20-Poly1305 envelope. It
carries that seat's wallet-scoped identity and both chain shares and viewing records. The
restore path verifies an independently retained roster digest, all three archived roster
signatures, the reconstructed software identity and each share against its enrolled
verification share. It re-derives both sets of receiving addresses and checks all six
receipts before returning the restored keys locally. The saved hardware share remains in
the device. The disposable rehearsal restores the two software seats from separate encrypted
envelopes and verifies both chains' fixed-message signatures without querying the device.
The protected browser storage path uses the existing passkey vault. It verifies both chain
packages and every enrolled receipt before writing one software seat as a single sealed record.
It reads the exact record back under the custody lock and verifies both chains again after
unlock. A damaged record stays intact, and storage outside the passkey vault cannot receive
a hardware software seat. The isolated emulator test verifies both software saves before
writing the test wallet to the device. The device signs the saved wallet digest and a fresh
challenge under its enrolled identity. The phone verifies that signature independently.
Both browsers can generate their own encrypted recovery file after the saved wallet verifies.
Each browser reopens the file the user selects and checks the restored identity and both chain
packages against its enrolled seat. Checking a file leaves the saved wallet record intact.
The browser rehearsal uses those restored packages for one fixed non-payment signing round per
network. Enrolled browser identities authenticate the scope, both software commitments, and the
returned shares over the encrypted setup channel. Each browser verifies both shares and the
aggregate against the enrolled wallet. Neither round opens a Ledger connection or submits a payment.
The funded recovery and replacement-wallet exercise is part of [emulator acceptance](hardware-emulator-acceptance.md).

## Wallet and trusted review

The wallet creation sequence is Create, Connect, Verify, Prepare both networks, and Check recovery.
Use the workspace's native forms, Zigs device marks, Manrope text and graphite surfaces. Keep the
current action above the roster. A phone software signer sees the same chain, role and verification
state in a narrow layout. Show exact financial details at their final geometry, and base the approval
status on protocol evidence. Live announcements, focus restoration, light and dark modes, and
reduced motion follow the existing design system. The developer-only connection panel reuses these
tokens and has no access to wallet state.

Zcash review derives the ZIP-244 signing target, pool and action ordering, recipient, value,
fee, memo, change and ZIP-312 randomizer binding from the approved PCZT. Keep proof generation
on the software proposer and verify signed bytes before submission. The initial payment is
shielded with one external recipient and same-wallet change. The embedded review accepts one
pool, up to four ordered actions, and the standard ZIP 317 fee. It recovers up to 96 printable
ASCII memo characters from the authenticated note ciphertext. The native parser uses a bounded
projection of the PCZT to stay within the Flex stack. It reconstructs the effects from their
serialized fields, checks the note and amount commitments, verifies a wallet spend's nullifier
and randomized key, and checks dummy signatures over the same ZIP-244 digest. Its standalone
test image reviews a compiled-in Ironwood fixture or accepts the same bytes from the companion
over a bounded transfer. The browser's Zcash engine projects a canonical Testnet PCZT into
this format. It refuses extra pools, transparent effects, unsupported flags, and missing note
openings. The emulator test submits those browser-generated bytes. The Ledger allocates one
transfer, checks each exact offset and the full SHA-256 digest, and erases the buffer after
finish, abort, or out-of-order data.
It compares the uploaded bytes against the fixed fixture before displaying the reviewed
network, recipient, amount, fee, change and memo on the Flex. Payment review requires the
device-enrolled viewing key and authenticated chain height. For the saved test wallet, the
Ledger reconstructs the Zcash viewing key from its stored seed and FROST group, rederives the
receiving address, and checks its saved receipt before fixed-message signing. The host reference
checks both Orchard and Ironwood engine vectors.

The public Solana checker supports the existing Devnet SOL and USDC transfer templates. It
decodes the bounded v1 message, validates program and account roles, derives the exact amount,
fee and maximum token-account rent, and checks nonce evidence. A standalone Flex image renders
the existing synthetic fixtures from the software engine, including the full recipient and fee
payer. Its command accepts a fixture selector and returns an acknowledgement after review. Live
signing requires the nonce and account context to come from a source the Ledger can authenticate.
The private SOL review recomputes the input nullifiers and commitments from the wallet's
local notes, derives output blindings, and verifies the recipient, change, amounts, owner tags,
transaction viewing key, and output ciphertext bytes. It builds the private and external
hashes and compares the resulting approval digest to the account owned by the pinned Devnet
approval program. The account and clock still need a device-authenticated source. The program
checks the submitted Groth16 proof. Witness and proof refresh can preserve the reviewed statement.
The standalone Flex image verifies a fixed SDK fixture and displays the full private recipient
in three numbered parts, with the amount and change. The combined test wallet reports zero
transaction-signing capabilities. Devices
submit approved transactions to chain infrastructure. The coordination relay carries encrypted
records and authenticated recovery evidence.

## Evidence required before release

The [emulator PRD](hardware-wallet-prd.md) ends at the testnet review handoff. The following
requirements apply to a future production release.

1. Confirm fixed curve operations, entropy, state persistence and resource limits on a retail
   Flex with the pinned OS. Verify the isolated test counter under interruption.
2. Run reference DKG, partial-share and aggregate vectors through both engines and the firmware.
   Exercise encrypted peer exchange, device-held shares, randomized Zcash action targets,
   pair substitution, and private Solana approval and proof binding.
3. Exercise real setup, receive and spend with each of the three signer pairs and the third seat
   offline. Include public SOL, the supported SPL transfer and private SOL on Devnet, and a
   funded shielded Zcash Testnet payment. Reconcile balances and final chain confirmations.
4. Rehearse hardware loss, app deletion, reset and update with disposable wallets. A replacement
   wallet receives reconciled assets authorized by the two remaining seats on both chains.
   A hardware seed and a software backup have different recovery scopes.
5. Collect independent audit results, app provenance and distribution approval, verified
   platform coverage, incident procedures, and exact-revision release authorization before
   activating Mainnet. Plan Android USB and iOS hardware transport against physical evidence.

The current feasibility image reports zero transaction-signing capabilities. Browser and host
tests cover its transport and wire checks. The Speculos integration runs the compiled Flex image
through both ceremonies, receiving checks and fixed-message signing. Use [the firmware build and physical procedure](../firmware/ledger/README.md)
to gather device evidence.

## Dual-chain FROST compatibility

The hardware reference feature decodes the canonical FROST packages for a 2-of-3 ceremony.
It holds the accepted round-one packages through finalization and invokes the same RedPallas
normalization as the Zcash engine. Host tests use two reference software seats and one seat
using the bounded hardware interface. For each suite they derive the same public package and
verify one aggregate from each possible pair. Solana aggregates pass strict Ed25519 verification.

The Solana dependency requires frost-rerandomized 2.2.0 in the Flex compilation. The pinned Zcash
engine still uses 2.1.0. In the upstream library source, the change between these versions is
the unconditional no_std attribute. The RedPallas implementation and patched frost-core
are shared with the Zcash engine. The standalone Flex image confirms the reference exchange on
the device screen and returns two boolean results for temporary groups. The full image uses
app-local disposable shares for its fixed signing fixtures. Production use of the reference
curve backend requires a separate security decision.
