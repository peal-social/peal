#!/bin/sh
# Plans or deploys the production stage with its settings from Proton Pass:
#
#   sh scripts/production.sh plan
#   sh scripts/production.sh deploy
#
# Run from this package (`PEAL_TUNNEL_CONNECTOR=off` in front keeps the
# connector out, as CUTOVER.md says). `pass-cli run` resolves
# `production.pass.env`'s references into alchemy's environment, and the
# media bucket's key and the heartbeat's token come from the Environment
# and Uptime stacks' outputs into this shell's variables: no value is
# written to a file or printed (`pass-cli run` also masks any it sees in
# alchemy's output).
set -eu
command=${1:-plan}
case "$command" in
  plan | deploy) ;;
  *)
    echo "usage: sh scripts/production.sh plan|deploy" >&2
    exit 64
    ;;
esac
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"

if ! pass-cli info >/dev/null 2>&1; then
  echo "pass-cli is not signed in: run pass-cli login first." >&2
  exit 2
fi

# One field of a stack's output, revealed. `jq -e` fails on a missing field.
output() {
  alchemy state read "$1" --reveal --profile peal --backend cloudflare --no-input 2>/dev/null |
    jq -er "$2 | if type == \"object\" then .__redacted__ else . end"
}

environment=Environment/production/output
PEAL_S3_ENDPOINT=$(output "$environment" .r2Endpoint)
PEAL_S3_BUCKET=$(output "$environment" .media.bucket)
PEAL_S3_ACCESS_KEY_ID=$(output "$environment" .media.key.accessKeyId)
PEAL_S3_SECRET_ACCESS_KEY=$(output "$environment" .media.key.secretAccessKey)
PEAL_HEARTBEAT_TOKEN=$(output Uptime/peal/output .productionHeartbeatToken)
PEAL_S3_REGION=auto
PEAL_S3_KEY_PREFIX=app-stack-production/
export PEAL_S3_ENDPOINT PEAL_S3_BUCKET PEAL_S3_ACCESS_KEY_ID PEAL_S3_SECRET_ACCESS_KEY PEAL_S3_REGION PEAL_S3_KEY_PREFIX PEAL_HEARTBEAT_TOKEN

if [ "$command" = deploy ]; then
  exec pass-cli run --env-file production.pass.env -- alchemy deploy --stage production --profile peal --yes
fi
exec pass-cli run --env-file production.pass.env -- alchemy plan --stage production --profile peal
