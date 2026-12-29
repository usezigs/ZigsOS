#!/bin/sh
# Local review only. Use Node.js 26 and the included disposable fixtures.
set -eu
cd "$(dirname "$0")/.."

node --test scripts/pq-*.test.mjs
node audit-tests/pq-bonsai.mjs
node audit-tests/final-transaction-binding.mjs
node solspike/test/prover-files.test.mjs
