#!/bin/sh
# Installs @peal-social/cli from its tarball (scripts/npm.ts, then `npm pack`)
# in a scratch project, as a user would from npm, and runs it on Node.js:
# `peal --version` must print the version, and a subcommand's help answer.
#
#   sh scripts/npm-smoke.sh <tarballs folder> <version>

set -eu

tarballs=$1
version=$2

project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
printf '{"name":"peal-npm-smoke","private":true}\n' >"$project/package.json"

cd "$project"
npm install --no-audit --no-fund "$tarballs/peal-social-cli-$version.tgz"
printed=$(npx --no-install peal --version)
if [ "$printed" != "peal v$version" ]; then
  printf 'npx peal --version printed "%s", not "peal v%s"\n' "$printed" "$version" >&2
  exit 1
fi
npx --no-install peal publishing --help >/dev/null
printf 'npx peal --version: %s\n' "$printed"
