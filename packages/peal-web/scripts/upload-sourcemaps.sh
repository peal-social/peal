#!/bin/sh
# Injects PostHog chunk IDs and uploads hidden client source maps (dist/client)
# to PostHog EU Error Tracking tagged with OTEL_SERVICE_VERSION (release SHA / tag),
# then removes the .map files so they never ship in the runtime image.
# Opt-in: skips cleanly when POSTHOG_CLI_API_KEY (or POSTHOG_CLI_TOKEN) or
# POSTHOG_CLI_PROJECT_ID is unset.
set -eu

API_KEY="${POSTHOG_CLI_API_KEY:-${POSTHOG_CLI_TOKEN:-}}"
PROJECT_ID="${POSTHOG_CLI_PROJECT_ID:-}"

if [ -z "${API_KEY}" ] || [ -z "${PROJECT_ID}" ]; then
  echo "peal-web:upload-sourcemaps: POSTHOG_CLI_API_KEY or POSTHOG_CLI_PROJECT_ID unset; skipping upload."
  exit 0
fi

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
CLIENT_DIR="${SCRIPT_DIR}/../dist/client"

if [ ! -d "${CLIENT_DIR}" ]; then
  echo "peal-web:upload-sourcemaps: ${CLIENT_DIR} does not exist. Run build first." >&2
  exit 1
fi

RELEASE="${OTEL_SERVICE_VERSION:-${GITHUB_SHA:-dev}}"
HOST="${POSTHOG_CLI_HOST:-https://eu.i.posthog.com}"
export POSTHOG_CLI_API_KEY="${API_KEY}"
export POSTHOG_CLI_PROJECT_ID="${PROJECT_ID}"

if command -v posthog-cli >/dev/null 2>&1; then
  exec posthog-cli --host "${HOST}" sourcemap process \
    --directory "${CLIENT_DIR}" \
    --release-name peal-web \
    --release-version "${RELEASE}" \
    --delete-after
fi

exec npx --yes @posthog/cli@0.20.2 --host "${HOST}" sourcemap process \
  --directory "${CLIENT_DIR}" \
  --release-name peal-web \
  --release-version "${RELEASE}" \
  --delete-after
