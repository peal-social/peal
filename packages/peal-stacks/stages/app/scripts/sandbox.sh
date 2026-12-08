#!/bin/sh
# Plans or deploys the sandbox stage with its settings from Proton Pass:
#
#   sh scripts/sandbox.sh plan
#   sh scripts/sandbox.sh deploy
#
# Run from this package. Varlock (`varlock run`, `.env.schema`) resolves
# `.env.sandbox`'s references into Proton Pass (Peal's own secrets, given
# so a deploy never makes new ones) into alchemy's environment, and the
# media bucket's key comes from the Environment stack's outputs into this
# shell's variables: no value is written to a file or printed (`varlock
# run` also redacts any it sees in alchemy's piped output). The sandbox
# never releases (AGENTS.md, "The release").
set -eu
# What the deploy writes for an image is readable by every user, whatever
# the operator's umask (alchemy.run.ts says why).
umask 022
command=${1:-plan}
case "$command" in
  plan | deploy) ;;
  *)
    echo "usage: sh scripts/sandbox.sh plan|deploy" >&2
    exit 64
    ;;
esac
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
# Varlock's environment flag: loads `.env.sandbox`.
export ALCHEMY_STAGE=sandbox

if ! pass-cli info >/dev/null 2>&1; then
  echo "pass-cli is not signed in: run pass-cli login first." >&2
  exit 2
fi

# The deploy's settings: every one but the release's and the smoke test's.
# Media bucket credentials (PEAL_S3_*) are read directly from
# Environment.stage.sandbox inside alchemy.run.ts.
# `--inject vars` leaves out Varlock's blob of them all, which every
# process alchemy starts would otherwise inherit.
deploy_settings='!#release,!#smoke'
if [ "$command" = deploy ]; then
  varlock run --inject vars --filter "$deploy_settings" -- alchemy deploy --stage sandbox --profile peal --yes
  sha=$(git rev-parse --short=12 HEAD)
  varlock run --path ../telemetry --inject vars --filter AXIOM_TOKEN -- bun scripts/deploy-marker.ts sandbox "$sha" || true
  exit
fi
exec varlock run --inject vars --filter "$deploy_settings" -- alchemy plan --stage sandbox --profile peal
