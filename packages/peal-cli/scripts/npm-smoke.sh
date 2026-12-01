#!/bin/sh
# Installs `@peal-social/cli` and this system's platform package from their tarballs
# (scripts/npm.ts, then `npm pack`) in a scratch project, as a user would
# from npm, and checks that `npx peal --version` prints the version. The
# other platform packages are left out, so nothing comes from the registry.
#
#   sh scripts/npm-smoke.sh <tarballs folder> <version> <os-cpu, e.g. linux-x64>

set -eu

tarballs=$1
version=$2
platform=$3

project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
printf '{"name":"peal-npm-smoke","private":true}\n' >"$project/package.json"

cd "$project"
npm install --no-audit --no-fund --omit=optional \
  "$tarballs/peal-social-peal-$platform-$version.tgz" "$tarballs/peal-social-cli-$version.tgz"
printed=$(npx --no-install peal --version)
if [ "$printed" != "peal v$version" ]; then
  printf 'npx peal --version printed "%s", not "peal v%s"\n' "$printed" "$version" >&2
  exit 1
fi
printf 'npx peal --version: %s\n' "$printed"
