#!/bin/sh
# The fast suite (VEL-4): the web tests that end in seconds, for every change. It runs the unit
# tests of the pure modules, the engine calls through the wasm build, the short Solana tests and
# the link test of the page modules: about 10 s in all, three tests at a time. Run it from the
# root of the repo:
#   sh scripts/test-fast.sh
# The long page tests (SLOW: minutes) and the browser and live checks run before a merge:
# bash solspike/baseline.sh check. qr.mjs needs the qrencode command; without it, the suite skips
# qr.mjs and says so. A test that runs longer than 60 s counts as failed.
cd "$(dirname "$0")/.." || exit 2
case "$(node -v 2>/dev/null)" in
  v26.*) ;;
  *) echo "test-fast: Node 26 is needed, found $(node -v 2>/dev/null || echo none)" >&2; exit 2 ;;
esac
FAST="wallet-upgrade private-wallet file-setup tor-transport optional-passkey demo-check chain-fallback chat backup-check graph personal sol-rent
  sol-config sol-program-pin sol-receive sol-shared-receive shared-receive-ready public-solana-request sol-errors sol-sdk sol-addsol sol-pool-mainnet sol-one-signer guided-create
  messaging-presentation messaging-cost-review messaging-account-view premium-motion homepage-motion
  outcome-seal passkey-setup wallet-description guided-setup first-deposit local-devices
  recipients swap swap-recovery swapflow near-confidential hackathon-swap
  payees vault lwd zns near-quote wallet-plan-model plan-tier-model business-client payment-request-model plan-creation native-plan-proposals
  requests shim shim-status
  signed util account qr
  sol-docs sol-transfer sol-wasm mainnet-on mempool sol-plain-app sol-mode sol-private
  sol-start-watch sol-wallet-page unified-payments sol-plain-reads
  sol-plain-view sol-plain-load sol-plain-security sol-plain-review sol-plain-direct
  sol-plain-sessions sol-plain-ui
  smoke help contrast orientation overview portfolio earn-model setup-stage approvals recovery security-dashboard
  payment-model error-feedback proposal-history
  card-account card-onboarding card-pilot-client card-reloadable-topup cards-funding-fixture
  cards-order card-funding-quote card-pay-with
  public-zcash-receive public-zcash-send sol-private-usdc private-solana-request
  ledger-hid ledger-app hardware-roster hardware-dkg-box hardware-dkg-records hardware-viewing-seed
  hardware-signing-records hardware-software-identity hardware-setup-channel hardware-live-review
  sol-submission-journal sol-submit-lease-delay sol-submit-reload sol-submit-seat-removal sol-submit-switch
  sol-usdc-gate sol-usdc-swap
  plain-worker
  cf/test/card-staging-preflight cf/test/gate cf/test/plans cf/test/business-operations cf/test/relay-write-auth cf/test/sol-execution-runtime
  sol-nonce-tabs nonce-locks no-storage sync-pause
  audit-tests/pq-bonsai scripts/pq-approvals.test scripts/pq-ironwood.test scripts/pq-restore.test scripts/pq-rehearsal.test scripts/pq-watch.test
  scripts/pq-backup.test scripts/pq-bundle.test scripts/pq-export.test scripts/pq-fees.test
  audit-tests/stale-keystore-save audit-tests/final-transaction-binding audit-tests/solana-message-mutations
  solspike/test/pool-run.test solspike/test/policy.test solspike/test/plain-equiv.test
  solspike/test/worker.test solspike/test/worker-schema.test solspike/test/mainnet-proof.test"
SLOW="device-backup app sol-fee sol-sessions sol-limits sol-ceremony sol-app sol-pay sol-pay-exec sol-pay-seats
  sol-pay-lease sol-pay-look sol-pay-end unified-setup sol-prove sol-plain-ceremony sol-shared
  sol-plain-sign sol-shared-sign sol-swap-proposal sol-proposal-recovery sol-execution-recovery
  hardware-software-dkg"
HELPERS="sol-view-rig sol-receive-fixture passkey-fixture sol-rig sol-setup sol-chain sol-vector
  sol-fixture sol-pay-rig page closure hardware-seat-worker hardware-review-browser
  ledger-hid-fixture ledger-speculos-fixture"
BROWSER="sol-journal-browser android-site-bridge ledger-probe-browser hardware-enrollment-browser
  ledger-speculos ledger-speculos-payment"
# Enroll Node tests in FAST or SLOW and maintain the separate inventory in baseline.sh.
# Browser and Speculos tests use their own commands and prerequisites. Slash paths are repo-relative.
all=" $(echo $FAST $SLOW $HELPERS $BROWSER) "
for f in web/test/*.mjs; do
  case "$all" in
    *" $(basename "$f" .mjs) "*) ;;
    *) echo "test-fast: $f is in no list of this script (FAST, SLOW, HELPERS or BROWSER)" >&2; exit 2 ;;
  esac
done
# Three tests run at once, the slowest first (the start of FAST): the tests share no port and no
# file. perl alarm is a portable time limit (macOS has no timeout command by default).
dir=$(mktemp -d) || exit 2
trap 'rm -rf "$dir"' EXIT
export dir
queue=""
ran=0
start=$(date +%s)
for t in $FAST; do
  if [ "$t" = qr ] && ! command -v qrencode >/dev/null; then
    echo "test-fast: qr skipped, qrencode is not installed"
    continue
  fi
  queue="$queue $t"
  ran=$((ran + 1))
done
printf '%s\n' $queue | xargs -P 3 -I{} sh -c '
  file="web/test/$1.mjs"
  case "$1" in */*) file="$1.mjs" ;; esac
  if ! perl -e "alarm shift; exec @ARGV" 60 node "$file" >/dev/null 2>&1; then
    echo "test-fast: $1 FAILED or ran over 60 s (run: node $file)"
    echo "$1" >>"$dir/failed"
  fi
  echo "$1" >>"$dir/done"
' sh {}
# xargs stops the pool when a lane is killed, so a test with no line in done counts as failed.
for t in $queue; do
  grep -qxF "$t" "$dir/done" 2>/dev/null && continue
  echo "test-fast: $t did not run (a lane of the pool stopped)"
  echo "$t" >>"$dir/failed"
done
failed=$(sort "$dir/failed" 2>/dev/null | sed 's/^/ /' | tr -d '\n')
echo "test-fast: $ran tests in $(($(date +%s) - start)) s, ${failed:+failed:}${failed:-all pass}"
[ -z "$failed" ]
