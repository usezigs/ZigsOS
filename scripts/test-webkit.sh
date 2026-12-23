#!/usr/bin/env bash
# Playwright 1.65.0 on Ubuntu 24.04. Run the normal checks without the host Keychain.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-full}" in
  full) check=(npm run test:browser --prefix web) ;;
  checkout) check=(node web/openglass/onboarding-checkout-check.mjs) ;;
  *) echo "Usage: bash scripts/test-webkit.sh [full|checkout]" >&2; exit 2 ;;
esac
digest=9beb546099e11f52d62e505537914870e01a67e0e6b00ae41da4775324e73dbe
image=mcr.microsoft.com/playwright@sha256:$digest
node -e '
  const locked = require("./web/package-lock.json").packages["node_modules/playwright"].version;
  if (locked !== "1.65.0" || require("./web/node_modules/playwright/package.json").version !== locked)
    throw Error("Match the Playwright image, lockfile and installed package before testing");
'
# Never send project files to a remote Docker context.
socket=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
case "$socket" in
  unix://*) ;;
  *) echo "A local Docker socket is required." >&2; exit 2 ;;
esac
unset DOCKER_CONTEXT
export DOCKER_HOST=$socket
npm run build --prefix web

# Copy just the fixture inputs, without host paths, ownership, secrets or Git metadata.
# No host mounts or network are available to the tests. The browser profile is disposable.
# Give WebKit a larger private shared-memory allowance during full browser runs.
if tar --version | grep -q bsdtar; then
  metadata=(--format gnutar --uid 0 --gid 0 --uname root --gname root)
else
  metadata=(--format=gnu --owner=0 --group=0 --numeric-owner)
fi
tar "${metadata[@]}" -cf - \
  web/*.{js,html,css} web/package.json web/{assets,fonts,pkg,sol,vendor} \
  web/hardware/*.js \
  web/dev/metal-orbs/*.js web/dev/metal-orbs/vendor \
  web/openglass/*.mjs web/openglass-dist/{app.css,app.js,emblem-3d.js} \
  web/test/{android-site-bridge,sol-receive-fixture}.mjs \
  web/node_modules/{playwright,playwright-core} \
  solspike/harness/*.mjs solspike/tools/*_browser.mjs \
  wasm-sol/vectors/plain/mainnet-s2-send-sol.msg |
  docker run --rm --init --shm-size=1g -i --network none --cap-drop=ALL --security-opt no-new-privileges \
    -e CI=1 -e ZIGS_BROWSER=webkit -w /tmp/zigs "$image" \
    bash -ec 'tar --no-same-owner -xf -; exec "$@"' bash "${check[@]}"
