#!/bin/sh
# Generic plan/deploy wrapper for any live Alchemy stack under packages/peal-stacks/.
#
# Usage:
#   sh packages/peal-stacks/scripts/stack.sh <group/stack> <stage> [plan|deploy]
#
# Examples:
#   sh packages/peal-stacks/scripts/stack.sh global/account peal plan
#   sh packages/peal-stacks/scripts/stack.sh stages/servers production plan
#   sh packages/peal-stacks/scripts/stack.sh stages/environment sandbox deploy
set -eu
umask 022

if [ $# -lt 2 ] || [ $# -gt 3 ]; then
  echo "usage: sh packages/peal-stacks/scripts/stack.sh <group/stack> <stage> [plan|deploy]" >&2
  exit 64
fi

stack_rel=$1
stage=$2
command=${3:-plan}

case "$command" in
  plan | deploy) ;;
  *)
    echo "usage: sh packages/peal-stacks/scripts/stack.sh <group/stack> <stage> [plan|deploy]" >&2
    exit 64
    ;;
esac

stacks_root=$(cd "$(dirname "$0")/.." && pwd)
stack_dir="$stacks_root/$stack_rel"

if [ ! -f "$stack_dir/alchemy.run.ts" ]; then
  echo "No Alchemy stack at $stack_dir (missing alchemy.run.ts)." >&2
  exit 66
fi

cd "$stack_dir"
export PATH="$PWD/node_modules/.bin:$PATH"
export ALCHEMY_STAGE="$stage"

if [ "$stack_rel" = "global/github" ] && [ -z "${GITHUB_TOKEN:-}" ]; then
  GITHUB_TOKEN=$(gh auth token)
  export GITHUB_TOKEN
fi

if [ "$command" = deploy ]; then
  set -- alchemy deploy --stage "$stage" --profile peal --yes
else
  set -- alchemy plan --stage "$stage" --profile peal
fi

if [ -f ".env.schema" ]; then
  if ! pass-cli info >/dev/null 2>&1; then
    echo "pass-cli is not signed in: run pass-cli login first." >&2
    exit 2
  fi
  exec varlock run --inject vars -- "$@"
fi

exec "$@"
