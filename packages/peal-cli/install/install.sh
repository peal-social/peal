#!/bin/sh
# Installs the peal command line from Peal's GitHub releases.
#
#   curl -fsSL https://cli.peal.social/install.sh | sh
#   curl -fsSL https://cli.peal.social/install.sh | sh -s -- --dir /opt/bin --version 0.1.0
#
# It picks the executable for this system, checks it against the release's
# SHA256SUMS, checks its provenance attestation when the GitHub CLI is
# signed in, and puts it at <dir>/peal. It never asks for sudo and changes
# no shell profile.
#
# Options, or the environment variable beside each:
#   --dir <dir>          PEAL_INSTALL_DIR   where to put peal (~/.local/bin)
#   --version <x.y.z>    PEAL_VERSION       a release (the latest)
#   --attestation <mode> PEAL_ATTESTATION   auto, require or skip (auto)
#                        PEAL_RELEASES_URL  the releases' address, for a mirror
#
# Each release of the command line carries the script it was released with
# (cli.peal.social/install.sh redirects to the latest release's). The source:
# https://github.com/peal-social/peal/blob/main/packages/peal-cli/install/install.sh

set -eu

repository="peal-social/peal"

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'peal install: %s\n' "$*" >&2
  exit 1
}

usage() {
  say "Usage: install.sh [--dir <dir>] [--version <x.y.z>] [--attestation auto|require|skip]"
}

# This system's executable, as the release names it: peal-<os>-<arch>.
detect_target() {
  kernel=$(uname -s)
  machine=$(uname -m)

  case "$kernel" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    MINGW* | MSYS* | CYGWIN* | Windows_NT)
      fail "on Windows, run install.ps1 in PowerShell: irm https://cli.peal.social/install.ps1 | iex"
      ;;
    *) fail "no executable for $kernel; the releases have macOS, Linux and Windows ones" ;;
  esac

  case "$machine" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "no executable for $machine; the releases have x64 and arm64 ones" ;;
  esac

  # A shell under Rosetta reports x86_64 on Apple silicon: take the native one.
  if [ "$os" = darwin ] && [ "$arch" = x64 ] &&
    [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
    arch=arm64
  fi

  # The Linux executables link against glibc.
  if [ "$os" = linux ] && { ls /lib/ld-musl-* >/dev/null 2>&1 || ldd --version 2>&1 | grep -qi musl; }; then
    fail "this Linux uses musl, and the executables need glibc; run peal in Docker instead: docker run --rm ghcr.io/peal-social/peal-cli --help"
  fi

  asset="peal-$os-$arch"
}

download() {
  if command -v curl >/dev/null 2>&1; then
    curl --fail --silent --show-error --location --proto '=https,file' --output "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget --quiet --https-only --output-document "$2" "$1"
  else
    fail "curl or wget is needed to download peal"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is needed to check the download"
  fi
}

verify_attestation() {
  case "$attestation" in
    skip)
      say "Provenance attestation: not checked (--attestation skip)."
      return
      ;;
    auto | require) ;;
    *) fail "--attestation takes auto, require or skip, not $attestation" ;;
  esac

  if ! command -v gh >/dev/null 2>&1 || ! gh auth status >/dev/null 2>&1; then
    if [ "$attestation" = require ]; then
      fail "--attestation require needs the GitHub CLI (gh), signed in"
    fi
    say "Provenance attestation: not checked (the GitHub CLI is not installed or not signed in)."
    return
  fi

  if ! gh attestation verify "$work/$asset" --repo "$repository" >/dev/null 2>&1; then
    fail "$asset has no valid provenance attestation from $repository; nothing was installed"
  fi
  say "Provenance attestation: verified, built by $repository's release workflow."
}

main() {
  dir="${PEAL_INSTALL_DIR:-${HOME:?HOME is not set}/.local/bin}"
  version="${PEAL_VERSION:-}"
  attestation="${PEAL_ATTESTATION:-auto}"
  releases="${PEAL_RELEASES_URL:-https://github.com/$repository/releases}"

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --dir)
        [ "$#" -ge 2 ] || fail "--dir needs a directory"
        dir=$2
        shift 2
        ;;
      --version)
        [ "$#" -ge 2 ] || fail "--version needs a version"
        version=$2
        shift 2
        ;;
      --attestation)
        [ "$#" -ge 2 ] || fail "--attestation needs auto, require or skip"
        attestation=$2
        shift 2
        ;;
      -h | --help)
        usage
        return
        ;;
      *)
        usage >&2
        fail "unknown option $1"
        ;;
    esac
  done

  version=${version#v}
  if [ -z "$version" ] || [ "$version" = latest ]; then
    base="$releases/latest/download"
  else
    printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' ||
      fail "$version is not a version (x.y.z)"
    base="$releases/download/peal-cli-v$version"
  fi

  detect_target

  work=$(mktemp -d 2>/dev/null || mktemp -d -t peal-install)
  trap 'rm -rf "$work"' EXIT
  trap 'exit 130' INT TERM

  say "Downloading $asset from $base"
  download "$base/SHA256SUMS" "$work/SHA256SUMS" || fail "could not download SHA256SUMS from $base"
  download "$base/$asset" "$work/$asset" || fail "could not download $asset from $base"

  expected=$(awk -v file="$asset" '$2 == file || $2 == "*" file { print $1 }' "$work/SHA256SUMS")
  printf '%s\n' "$expected" | grep -Eq '^[0-9a-f]{64}$' ||
    fail "SHA256SUMS has no single checksum for $asset"
  actual=$(sha256 "$work/$asset")
  if [ "$actual" != "$expected" ]; then
    fail "the checksum of $asset is $actual, SHA256SUMS says $expected; nothing was installed"
  fi
  say "Checksum: verified (SHA-256 $expected)."

  verify_attestation

  mkdir -p "$dir" || fail "could not create $dir; choose another with --dir"
  # Copied beside the target, then renamed over it, so a peal that is
  # running is replaced whole.
  cp "$work/$asset" "$dir/.peal.$$" || fail "could not write to $dir; choose another with --dir"
  chmod 755 "$dir/.peal.$$"
  mv -f "$dir/.peal.$$" "$dir/peal"

  installed=$("$dir/peal" --version 2>/dev/null) || fail "$dir/peal was installed but does not run on this system"
  say "Installed $installed at $dir/peal."

  case ":$PATH:" in
    *":$dir:"*)
      found=$(command -v peal || true)
      if [ -n "$found" ] && [ "$found" != "$dir/peal" ]; then
        say "Another peal comes first on your PATH, at $found."
      fi
      ;;
    *)
      say "$dir is not on your PATH. Add it in your shell's profile:"
      say "  export PATH=\"$dir:\$PATH\""
      ;;
  esac
  say "Run 'peal --help' to start, or read https://docs.peal.social/developers/cli"
}

main "$@"
