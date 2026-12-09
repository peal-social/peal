#!/bin/sh
# Plans or deploys the sandbox stage with its settings from Proton Pass:
#
#   sh scripts/sandbox.sh plan
#   sh scripts/sandbox.sh deploy
#
# Run from this package. The stack's `secrets` (`src/Secrets.ts`) name
# where the stage's are kept in Proton Pass (Peal's own secrets, given so a
# deploy never makes new ones), and Alchemy's Proton Pass provider reads
# them through `pass-cli` into the stack's config; the media bucket's key
# comes from the Environment stack's outputs. No value is written to a
# file, printed, or put in alchemy's environment. The sandbox never
# releases (AGENTS.md, "The release").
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
# The stage, for what reads it from the environment.
export ALCHEMY_STAGE=sandbox

if ! pass-cli info >/dev/null 2>&1; then
  echo "pass-cli is not signed in: run pass-cli login first." >&2
  exit 2
fi

# Media bucket credentials (PEAL_S3_*) are read directly from
# Environment.stage.sandbox inside alchemy.run.ts.
if [ "$command" = deploy ]; then
  alchemy deploy --stage sandbox --profile peal --yes
  sha=$(git rev-parse --short=12 HEAD)
  # The deploy's marker at Axiom, with the stage's deploy token in that
  # command's environment alone: `pass-cli run` resolves the reference and
  # masks the value in what the command prints.
  AXIOM_TOKEN='pass://Peal/Axiom deploy · sandbox/AXIOM_TOKEN' \
    pass-cli run -- bun scripts/deploy-marker.ts sandbox "$sha" || true
  exit
fi
exec alchemy plan --stage sandbox --profile peal
