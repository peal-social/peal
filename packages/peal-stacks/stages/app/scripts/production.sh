#!/bin/sh
# Plans or deploys the production stage with its settings from Proton Pass:
#
#   sh scripts/production.sh plan
#   sh scripts/production.sh deploy
#
# Run from this package (`PEAL_TUNNEL_CONNECTOR=off` in front keeps the
# connector out, as CUTOVER.md says). The stack's `secrets`
# (`src/Secrets.ts`) name where the stage's are kept in Proton Pass, and
# Alchemy's Proton Pass provider reads them through `pass-cli` into the
# stack's config; the media bucket's key comes from the Environment
# stack's outputs. The commands that are not alchemy's (the release, the
# smoke test, the deploy's marker) each get only their own settings, in
# their environment alone, by `pass-cli run`, which resolves the references
# given in front of it and masks their values in what the command prints.
# No value is written to a file or printed.
#
# A deploy that serves (the connector on) is also the app's release, by
# the repository's `scripts/app-release.ts`: before the deploy it checks
# that the operator's `gh` may publish on GitHub and that GitHub has the
# commit; after it, GitHub gets the commit's release, tagged after the day,
# with the changelog entries it ships, and each entry's post goes out once
# on Peal's own accounts through Peal's API, with the key and the accounts
# `release` below names. A plan says what the release would be.
# `PEAL_PUBLISH_RELEASE=off` in front leaves the release out, as a deploy
# with the connector off does.
#
#   sh scripts/production.sh release      the release alone, again
#   sh scripts/production.sh post <tag>   a release's posts again, under
#                                         the same keys: made once each
#   sh scripts/production.sh smoke        the smoke test, at production's
#                                         public names, with the
#                                         workspace "Smoke"'s key (deploys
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
root=$(cd ../../../.. && pwd)
# The stage, for what reads it from the environment.
export ALCHEMY_STAGE=production

if ! pass-cli info >/dev/null 2>&1; then
  echo "pass-cli is not signed in: run pass-cli login first." >&2
  exit 2
fi

# The app's release, with the posting key and accounts from Proton Pass in
# its environment alone, never in alchemy's, and none of the deploy's: a
# key of Peal's own workspace, made in production's app (Settings, API
# keys) with post:create and post:schedule, and the ids of the social
# accounts each changelog entry's post goes to, separated by commas:
# accounts that take text alone (X, Bluesky, Mastodon, Threads, LinkedIn),
# never one that needs media. The workspace must not hold posts for
# approval, or the posts wait for one.
release() {
  PEAL_CHANGELOG_API_KEY='pass://Peal/Changelog posts · production/PEAL_CHANGELOG_API_KEY' \
    PEAL_CHANGELOG_TARGETS='pass://Peal/Changelog posts · production/PEAL_CHANGELOG_TARGETS' \
    pass-cli run -- bun "$root/scripts/app-release.ts" "$@"
}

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

# The smoke test (`packages/peal-server/scripts/smoke.ts`): a made-up person
# signs up at Resend's address that reaches no one, then the Smoke
# workspace's key sends one image through the public API and deletes it,
# checked in the bucket with the media key read from Environment stack
# outputs. Unknown short links are looked for at production's own name.
# (During plan/deploy, alchemy.run.ts reads Environment.stage.production
# directly without shell scraping.) The key is of the workspace "Smoke",
# kept for this by an account of its own on Resend's address that reaches
# no one, with no social account, with the permissions the smoke test's
# steps need (`smokeKeyPermissions` in
# `packages/peal-server/scripts/smoke-settings.ts`). Never a key of Peal's
# own workspace.
if [ "$command" = smoke ]; then
  output() {
    alchemy state read "$1" --reveal --profile peal --backend cloudflare --no-input 2>/dev/null |
      jq -er "$2 | if type == \"object\" then .__redacted__ else . end"
  }
  environment=Environment/production/output
  PEAL_S3_ENDPOINT=$(output "$environment" .r2Endpoint)
  PEAL_S3_BUCKET=$(output "$environment" .media.bucket)
  PEAL_S3_ACCESS_KEY_ID=$(output "$environment" .media.key.accessKeyId)
  PEAL_S3_SECRET_ACCESS_KEY=$(output "$environment" .media.key.secretAccessKey)
  PEAL_S3_REGION=auto
  PEAL_S3_KEY_PREFIX=app-stack-production/
  export PEAL_S3_ENDPOINT PEAL_S3_BUCKET PEAL_S3_ACCESS_KEY_ID PEAL_S3_SECRET_ACCESS_KEY PEAL_S3_REGION PEAL_S3_KEY_PREFIX
  SHORT_LINK_BASE=https://peal.link/ \
    PEAL_SMOKE_KEY='pass://Peal/Smoke test · production/PEAL_SMOKE_KEY' \
    pass-cli run -- bun "$root/packages/peal-server/scripts/smoke.ts" https://app.peal.social
  exit
fi

if [ "$command" = deploy ]; then
  # The web image's build uploads its source maps to PostHog with a key
  # BuildKit reads from the build's environment (`src/Web.ts`,
  # `--secret …,env=POSTHOG_CLI_API_KEY`), which is alchemy's: the one
  # secret a deploy is given there, so it stays out of the image and of
  # Alchemy's state. Without it the build uploads nothing.
  POSTHOG_CLI_API_KEY='pass://Peal/PostHog · production/POSTHOG_CLI_API_KEY' \
    pass-cli run -- alchemy deploy --stage production --profile peal --yes
  sha=$(git rev-parse --short=12 HEAD)
  # The deploy's marker at Axiom, with the stage's token in that command's
  # environment alone.
  AXIOM_TOKEN='pass://Peal/Axiom · production/AXIOM_TOKEN' \
    pass-cli run -- bun scripts/deploy-marker.ts production "$sha" || true
  if [ "$releases" = yes ]; then
    release publish
  fi
  exit
fi
alchemy plan --stage production --profile peal
if [ "$releases" = yes ]; then
  release publish --dry-run
fi
