#!/bin/sh
# Normalize every dependency's source paths, not only the top-level working directory.
# Cargo also invokes rustc for version probes, where no manifest directory is available.
set -eu
compiler=$1
shift
if [ -n "${CARGO_MANIFEST_DIR:-}" ]; then
  exec "$compiler" "$@" "--remap-path-prefix=$CARGO_MANIFEST_DIR="
fi
exec "$compiler" "$@"
