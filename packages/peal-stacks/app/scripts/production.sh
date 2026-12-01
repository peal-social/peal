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
#
# A deploy that serves (the connector on) is also the app's release, by
# the repository's `scripts/app-release.ts`: before the deploy it checks
# that the operator's `gh` may publish on GitHub and that GitHub has the
# commit; after it, GitHub gets the commit's release, tagged after the day,
# with the changelog entries it ships, and each entry's post goes out once
# on Peal's own accounts through Peal's API, with the key and the accounts
# `release.pass.env` names. A plan says what the release would be.
# `PEAL_PUBLISH_RELEASE=off` in front leaves the release out, as a deploy
# with the connector off does.
#
#   sh scripts/production.sh release      the release alone, again
#   sh scripts/production.sh post <tag>   a release's posts again, under
#                                         the same keys: made once each
#   sh scripts/production.sh smoke        the smoke test, at production's
#                                         public names, with the key
#                                         `smoke.pass.env` names (deploys
#                                         nothing)
set -eu
# What the deploy writes for an image is readable by every user, whatever
# the operator's umask (alchemy.run.ts says why).
umask 022
command=${1:-plan}
case "$command" in
  plan | deploy | release | smoke) ;;
  post)
    if [ -z "${2:-}" ]; then
      echo "usage: sh scripts/production.sh post <tag>" >&2
      exit 64
    fi
    ;;
  *)
    echo "usage: sh scripts/production.sh plan|deploy|release|smoke|post <tag>" >&2
    exit 64
    ;;
esac
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
root=$(cd ../../.. && pwd)

if ! pass-cli info >/dev/null 2>&1; then
  echo "pass-cli is not signed in: run pass-cli login first." >&2
  exit 2
fi

# The app's release, with the posting key and accounts from Proton Pass in
# its environment alone, never in alchemy's, and none of the deploy's.
release() (
  unset PEAL_S3_ACCESS_KEY_ID PEAL_S3_SECRET_ACCESS_KEY PEAL_HEARTBEAT_TOKEN
  pass-cli run --env-file release.pass.env -- bun "$root/scripts/app-release.ts" "$@"
)

releases=yes
why=
if [ "${PEAL_TUNNEL_CONNECTOR:-on}" = off ]; then
  releases=no
  why="the connector is off, so the deploy serves no one"
elif [ "${PEAL_PUBLISH_RELEASE:-on}" = off ]; then
  releases=no
  why="PEAL_PUBLISH_RELEASE is off"
fi

if [ "$command" = release ]; then
  release publish
  exit
fi
if [ "$command" = post ]; then
  release post "$2"
  exit
fi

if [ "$releases" = no ]; then
  echo "No app release with this $command: $why." >&2
elif [ "$command" = deploy ]; then
  # Before anything changes: gh may publish, GitHub has the commit.
  release check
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

# The smoke test (`packages/peal-server/scripts/smoke.ts`): a made-up person
# signs up at Resend's address that reaches no one, then the Smoke
# workspace's key (`smoke.pass.env`) sends one image through the public API
# and deletes it, checked in the bucket with the media key read above.
# Unknown short links are looked for at production's own name.
if [ "$command" = smoke ]; then
  unset PEAL_HEARTBEAT_TOKEN
  SHORT_LINK_BASE=https://peal.link/ pass-cli run --env-file smoke.pass.env -- \
    bun "$root/packages/peal-server/scripts/smoke.ts" https://app.peal.social
  exit
fi

if [ "$command" = deploy ]; then
  pass-cli run --env-file production.pass.env -- alchemy deploy --stage production --profile peal --yes
  if [ "$releases" = yes ]; then
    release publish
  fi
  exit
fi
pass-cli run --env-file production.pass.env -- alchemy plan --stage production --profile peal
if [ "$releases" = yes ]; then
  release publish --dry-run
fi
