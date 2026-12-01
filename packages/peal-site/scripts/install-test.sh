#!/bin/sh
# Runs public/install.sh against a fixture release on disk (file:// URLs):
# the latest and a pinned version, the checksum refused, a missing
# executable, bad options. Each fixture executable is a shell script that
# prints its version. Run by test/install-script.test.ts and by CI's
# `installers` job on Linux and macOS.
#
#   sh scripts/install-test.sh
#
# With PEAL_INSTALL_TEST_RELEASE=1, it installs the real latest release
# instead, from GitHub, as the release workflow does after publishing one.

set -eu

script="$(cd "$(dirname "$0")/.." && pwd)/public/install.sh"
work=$(mktemp -d 2>/dev/null || mktemp -d -t peal-install-test)
trap 'rm -rf "$work"' EXIT

failures=0

pass() {
  printf 'ok - %s\n' "$1"
}

flunk() {
  printf 'not ok - %s\n' "$1"
  sed 's/^/#   /' "$work/out" 2>/dev/null || true
  failures=$((failures + 1))
}

# install <name> <expected exit> [arguments]: runs the script, output in $work/out.
install() {
  name=$1
  expected=$2
  shift 2
  set +e
  sh "$script" "$@" >"$work/out" 2>&1
  status=$?
  set -e
  if [ "$status" -ne "$expected" ]; then
    flunk "$name (exit $status, expected $expected)"
    return 1
  fi
}

contains() {
  grep -qF -- "$2" "$work/out" || {
    flunk "$1: no '$2' in the output"
    return 1
  }
}

if [ "${PEAL_INSTALL_TEST_RELEASE:-}" = 1 ]; then
  if install "the latest release installs" 0 --dir "$work/bin" &&
    contains "the latest release installs" "Checksum: verified" &&
    contains "the latest release installs" "Installed peal v"; then
    "$work/bin/peal" --help >/dev/null && pass "the latest release installs and runs"
  fi
  if [ -n "${PEAL_INSTALL_TEST_VERSION:-}" ]; then
    install "the released version is the latest" 0 --dir "$work/pinned" --version "$PEAL_INSTALL_TEST_VERSION" &&
      contains "the released version is the latest" "Installed peal v$PEAL_INSTALL_TEST_VERSION at" &&
      pass "the released version installs by its number"
  fi
  [ "$failures" -eq 0 ] || exit 1
  exit 0
fi

# A release on disk: latest/download/ and download/peal-cli-v<version>/,
# as GitHub serves them.
release() {
  folder=$1
  version=$2
  mkdir -p "$folder"
  for asset in peal-darwin-arm64 peal-darwin-x64 peal-linux-arm64 peal-linux-x64; do
    printf '#!/bin/sh\necho "peal v%s"\n' "$version" >"$folder/$asset"
  done
  (
    cd "$folder"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum peal-* >SHA256SUMS
    else
      shasum -a 256 peal-* >SHA256SUMS
    fi
  )
}

release "$work/releases/latest/download" 9.9.9
release "$work/releases/download/peal-cli-v9.9.8" 9.9.8
mkdir -p "$work/releases/download/peal-cli-v9.9.7"
cp "$work/releases/download/peal-cli-v9.9.8/SHA256SUMS" "$work/releases/download/peal-cli-v9.9.7/"
release "$work/releases/download/peal-cli-v9.9.6" 9.9.6
printf '#!/bin/sh\necho "peal v6.6.6"\n' >"$work/tampered"
for asset in peal-darwin-arm64 peal-darwin-x64 peal-linux-arm64 peal-linux-x64; do
  cp "$work/tampered" "$work/releases/download/peal-cli-v9.9.6/$asset"
done

PEAL_RELEASES_URL="file://$work/releases"
PEAL_ATTESTATION=skip
export PEAL_RELEASES_URL PEAL_ATTESTATION
unset PEAL_INSTALL_DIR PEAL_VERSION

name="the latest release installs in --dir"
if install "$name" 0 --dir "$work/bin" &&
  contains "$name" "Checksum: verified" &&
  contains "$name" "Installed peal v9.9.9 at $work/bin/peal." &&
  contains "$name" "is not on your PATH"; then
  if [ -x "$work/bin/peal" ] && [ "$("$work/bin/peal" --version)" = "peal v9.9.9" ]; then
    pass "$name"
  else
    flunk "$name: $work/bin/peal is not the release's"
  fi
fi

name="a second run replaces it"
install "$name" 0 --dir "$work/bin" && [ "$(ls -A "$work/bin")" = peal ] && pass "$name"

name="--version installs that release"
install "$name" 0 --dir "$work/pinned" --version 9.9.8 &&
  contains "$name" "Installed peal v9.9.8 at" && pass "$name"

name="PEAL_INSTALL_DIR and PEAL_VERSION, with a v"
PEAL_INSTALL_DIR="$work/env" PEAL_VERSION=v9.9.8 install "$name" 0 &&
  [ "$("$work/env/peal" --version)" = "peal v9.9.8" ] && pass "$name"

name="a directory on the PATH is not pointed out"
PATH="$work/bin:$PATH" install "$name" 0 --dir "$work/bin" &&
  ! grep -qF "is not on your PATH" "$work/out" && pass "$name"

name="a checksum that does not match installs nothing"
install "$name" 1 --dir "$work/tampered-bin" --version 9.9.6 &&
  contains "$name" "SHA256SUMS says" &&
  contains "$name" "nothing was installed" &&
  [ ! -e "$work/tampered-bin/peal" ] && pass "$name"

name="a missing executable installs nothing"
install "$name" 1 --dir "$work/missing" --version 9.9.7 &&
  contains "$name" "could not download peal-" &&
  [ ! -e "$work/missing/peal" ] && pass "$name"

name="a version that is not one is refused"
install "$name" 1 --dir "$work/none" --version "1.0; rm -rf /" &&
  contains "$name" "is not a version" && pass "$name"

name="an unknown option is refused"
install "$name" 1 --sudo && contains "$name" "unknown option --sudo" && pass "$name"

name="an unknown attestation mode is refused"
install "$name" 1 --dir "$work/none" --attestation maybe &&
  contains "$name" "--attestation takes auto, require or skip" && pass "$name"

name="--help prints the usage"
install "$name" 0 --help && contains "$name" "Usage: install.sh" && pass "$name"

if [ "$failures" -ne 0 ]; then
  printf '%s failed\n' "$failures"
  exit 1
fi
printf 'every case passed\n'
