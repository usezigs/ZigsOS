#!/bin/sh
# Local review artifacts only. Never copy generated program keypairs into the package.
set -eu
cd "$(dirname "$0")"
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) checksums=candidate-checksums.darwin-arm64 ;;
  Linux-x86_64) checksums=candidate-checksums.linux-x86_64 ;;
  *) echo "Unsupported build host" >&2; exit 1 ;;
esac
test -s "$checksums" || { echo "Missing candidate checksums" >&2; exit 1; }
sbf=${CARGO_BUILD_SBF:-cargo-build-sbf}
[ "$("$sbf" --version | head -1)" = "cargo-build-sbf 4.3.0" ] || exit 1
unset RUSTFLAGS CARGO_ENCODED_RUSTFLAGS
export RUSTC_WRAPPER="$PWD/remap-rustc.sh"
mkdir -p target
work=$(mktemp -d target/spr-review.XXXXXX)
mkdir "$work/package"
cp "$checksums" "$work/package/SHA256SUMS"
for network in devnet mainnet; do
  for mode in sol usdc; do
    features=$network
    if [ "$mode" = usdc ]; then features="$network,spl-usdc-candidate"; fi
    name="$network-$mode"
    CARGO_TARGET_DIR="$PWD/target/spr-$name" "$sbf" --tools-version v1.54 --jobs 4 \
      --sbf-out-dir "$PWD/$work/$name" -- --locked --features "$features"
    file="$work/$name/zigs_min_multisig.so"
    if LC_ALL=C grep -aFq "$HOME/" "$file" || LC_ALL=C grep -aFq "$PWD/" "$file"; then
      echo "Local path in $name" >&2
      exit 1
    fi
    cp "$file" "$work/package/$name.so"
  done
done
(
  cd "$work/package"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c SHA256SUMS
  else
    shasum -a 256 -c SHA256SUMS
  fi
)
echo "Review only: sol-program/$work/package"
