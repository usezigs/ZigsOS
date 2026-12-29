# Zigs Ledger firmware

Zigs Test is the Flex feasibility firmware. It exposes app information, fixed public Pallas and
Ed25519 vectors, a Solana program-address vector, an entropy source smoke test, and an isolated
nonvolatile test counter. It also exercises physical comparison of a fresh pairing code and
Ed25519 proof of possession. Before the pairing prompt, the device verifies fixed public X25519
and HKDF-SHA-256/AES-256-GCM vectors, including rejection of a bad authentication tag. The
capability bitmap is zero. Wallet enrollment and payment signing require a separate build that
implements the signer protocol and passes the physical-device gates.

## Build and verify

- Device OS and Secure SDK target: Ledger Flex OS 1.7.0, API level 27.
- Ledger Secure SDK: tag flex_1.7.0, commit ffe166c598ed0a8149989e92d0d884e6c82d4fe0.
- Ledger Rust SDK and system crate: versions 1.48.0 and 1.20.0 in Cargo.lock.
- Rust: nightly-2026-09-15 with rust-src and llvm-tools. Ledger cargo helper: 1.18.0,
  commit e13a217b9be9afb0b5edce448422c856a1b24e63.
- Use the Ledger development environment with Clang, GNU Arm Embedded tooling, Pillow, and
  Ledger's ledgerblue loader. The first local build used Arm GNU Toolchain 14.3.Rel1,
  Pillow 11.3.0, and ledgerblue 0.1.58. The SDK linker wrapper uses GNU stat.

From firmware/ledger, with LEDGER_SDK_PATH set to the pinned public C SDK checkout:

    cargo ledger setup --sys-version 1.20.0
    cargo test --locked --no-default-features --features zcash-review,solana-viewing --lib
    cargo ledger build flex -- --locked --features zcash-review,solana-viewing -Z build-std=core,alloc -Z build-std-features=compiler-builtins-mem

The ELF, hex file, and local installer are generated under target/flex/release. Compare the
application full hash from the packager across clean builds. Keep installer credentials and
local device identifiers out of the evidence record.

With `arm-none-eabi-size` and `arm-none-eabi-objdump` on `PATH`, run
`python3 firmware/ledger/report-build.py` from the repository root to inspect an existing build.
It prints the packager hash, file hashes, flash coverage, and static ELF RAM sections.
See the [hardware wallet release evidence](../../docs/hardware-release-evidence.md) for what has
been measured and what still needs an emulator or retail run.

The two point vectors are independently checked in the Rust host tests against the curve
libraries pinned in the Zigs engines. On Flex API level 27, the SDK exposes
cx_ecpoint_rnd_scalarmul. The fixed-length variant is declared in the C header but its wrapper
is compiled out in the pinned app SDK. The public probes use the supported operation. Its
runtime availability for both suites, side-channel guarantees for secret operations, and
resource consumption require physical and security evidence before signer use. The loader
metadata restricts derivation to an unused test path. The probe never derives a wallet seed key.

The full image uses a 12 KiB heap within the SDK's 36 KiB application RAM. It uses the
upstream Pasta Curves 0.6.1 source with the large square-root table disabled in the firmware
dependency graph. The reference square-root implementation keeps receiving-address derivation
within the heap budget. The browser engines retain their original curve configuration.

## Emulated checks

From the repository root, start a fresh disposable Flex instance using the compiled ELF and
the pinned Speculos v0.27.0 image:

    docker run --rm -p 127.0.0.1:8898:5000 \
      --mount "type=bind,source=$PWD/firmware/ledger/target/flex/release/zigs-ledger,target=/mnt/zigs.elf,readonly" \
      ghcr.io/ledgerhq/speculos@sha256:6ed9eefd51cddd862b746719af4cd7a3265fe43d0588c388359753cab8d46d11 \
      --model flex --apiLevel 27 --display headless --api-port 5000 /mnt/zigs.elf

With the emulator running, use Node 26:

    npm run test:hardware:speculos --prefix web

The test drives the actual Flex executable and on-screen prompts. It checks both address
receipts, saved-share readback, individual shares and aggregates for every pair, and replay
refusal after a volatile attempt is dropped. Use a fresh instance each run. Speculos v0.27.0
keeps Rust app NVM for one emulator process. Use a dedicated retail Flex to gather reboot
and interrupted-write evidence.


To simulate a host losing its response after the Ledger saves the test record, start another
fresh instance and run:

    npm run test:hardware:speculos --prefix web -- --uncertain-save

The test verifies the recovered state against the expected public record by reading it back.

To exercise independent software signers, start another fresh instance and run:

    npm run test:hardware:speculos --prefix web -- --separate-seats

Each software seat runs its own key exchange and stores its provisional material in a separate
worker. The coordinator handles signed public records and encrypted packets. Each worker
checks its passkey-protected save and reload before the Ledger saves the test wallet. The
workers then verify their fixed-message signatures without querying the device.

The `all-review-fixtures` feature combines both key exchanges, signed test-wallet readback,
and all four payment reviews in one Flex image. Build from `firmware/ledger` with the usual
Flex toolchain and this feature flag, then start a fresh emulator and run:

    npm run test:hardware:speculos --prefix web -- --all-review-fixtures

The combined fixture build occupies 379,690 bytes of the 400 KiB flash region including
nonvolatile data and alignment. The runtime regenerates the Sinsemilla points using the
published Pallas hash-to-curve derivation. The firmware-local source starts from Sinsemilla
0.2.0 at revision `63ac2bb65cf71e3781351feef6fa9458eb55178e`. Its exhaustive test compares all
1,024 points with the published table. The other firmware builds retain table lookup.
The separate dual-chain build covers fixed test-message shares and their independent
journals. Both images report zero transaction-signing capabilities.

For the standalone public SOL and USDC review image, build with
`solana-public-review-fixture` as the sole firmware feature argument, then run in a fresh emulator:

    npm run test:hardware:speculos --prefix web -- --public-review

The command selects one of two compiled-in Devnet fixtures. The Flex validates the existing
message template and displays the recipient, amount, fee payer, network fee and any maximum
token-account rent before returning one byte.

For the standalone private SOL review image, build with `solana-payment-review` as the sole
firmware feature argument and use that ELF in a fresh emulator. Then run:

    npm run test:hardware:speculos --prefix web -- --private-review

The review image recomputes the amounts, output commitments and ciphertexts in the public
`pay-change` SDK fixture. Its empty test command displays the full private address in three
parts and shows the amount and change. The app needs authenticated local notes, clock, and
proposal-account state before applying the same checks to live payment data.

For the standalone Zcash review image, build with `zcash-review-fixture` as the sole firmware
feature argument and use that ELF in a fresh emulator. Then run:

    npm run test:hardware:speculos --prefix web -- --zcash-review

The image reconstructs the payment from the compiled-in Ironwood PCZT projection, verifies
the ZIP-244 digest and renders the reviewed details on the Flex. The fixture can be opened
by an empty APDU or transferred in ordered chunks. The test refuses changed fixture bytes,
incorrect offsets and replays. Both commands return one byte after device confirmation.

## Physical feasibility

Use a dedicated retail Flex initialized for testing. Match the OS to the build target. Install
the reviewed test image locally using Ledger's development flow and the physical device's
confirmation. From the repository root, serve the developer panel:

    python3 -m http.server 8809 --bind 127.0.0.1 --directory web

In desktop Chrome, open http://127.0.0.1:8809/dev/hardware/. Use Connect Ledger to choose the
Flex after opening Zigs Test on the device. Run the fixed vectors and confirm the prompt on
the device. Record the boolean outcomes, OS, build hash, and measured latency. With the
standalone `frost-reference` image, also run the fixed-message multisig check. The full
image checks receiving derivation during enrollment. Confirm the write test on the device. Run the pairing check, compare the code on both screens, and confirm
it on the Flex. Compare the next roster code and use Review test roster. The browser
creates two temporary software identities and the device verifies all three roster signatures
against the exact roster it displayed. Run the test key exchange to compare the Zcash and
Solana public package and receiving-address hashes across the browser engines and the Ledger.
The checklist verifies all three signed receipts on the device for each chain. On the full
0.9 build, Save disposable test keys opens a separate device prompt. The device saves both
test shares in its app-local nonvolatile slot and checks the full readback before responding.
Disconnect, reopen Zigs Test, reconnect, and use Read saved test wallet to compare the
public record digest. Interrupt a write on the dedicated test device and check whether the
slot is empty or returns the expected complete digest. The slot refuses replacement. Repeat
with device rejection and with a disconnect before confirmation.

Keep the browser tab open while reconnecting to preserve the disposable software seats. Run
Verify signing pairs and confirm each pair on the Ledger. The software engines verify the
aggregate for every pair against the saved group's public package. Record both chains'
independent generation counts and the result of Read signing journals after reopening the app.
For the interruption drill, drop the connection after the signed commitment and before the
share response. Reopen the app and read the journal to confirm the abandoned attempt. Retry
with a new generation and verify the aggregate. After a response is lost during the journal
write, record whether the attempt was abandoned or consumed and confirm a replay is refused.

While the same test tab is open, disconnect the device and run Check software recovery.
The panel restores both disposable software seats from separate encrypted envelopes and
verifies the resulting fixed-message signatures. Funded recovery and replacement-wallet
transfers require the retail-device payment trial.

Read the counter after normal reopen, a cable disconnect during the
write, and power loss before and after the write. After one uncertain write the counter must
read either its original value or that value plus one. Reconnect and read the counter before
issuing a new write. Rehearse deletion, reset, and app update on the dedicated test device.

The app never returns entropy bytes or accepts host-supplied scalar data. The test counter is
public, holds no key material, and is for the feasibility image only. Count a device connection,
a valid computation, and a durable write as separate pieces of evidence.

See [the Ledger development framework](https://developers.ledger.com/docs/device-app/references/framework)
and [device app cryptography requirements](https://developers.ledger.com/docs/device-app/integration/requirements/cryptography).

The full reference image fits within the SDK's 400 KiB Flex flash region using the
upstream compact BLAKE2b and SHA-2 implementations. Its receive-address build uses
only the one-input Poseidon parameter set and loads its unchanged round constants in a
shared loop. Linking the verified Zcash review path into the dual-chain reference image
currently exceeds that region by 38,698 bytes. The standalone review image fits. A single
payment-capable image still needs a measured flash budget for Zcash and full private Solana review. The
optional `compact-poseidon` build regenerates the published BN254 round constants from their
public Grain seed. It preserves custom parameters and the browser build. The host checks every
constant against the existing table, and the standalone Flex build saves about 46 KiB of flash
while reviewing the same private SOL fixture.
