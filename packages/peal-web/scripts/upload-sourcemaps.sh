#!/bin/sh
# Uploads hidden client source maps (dist/client) to PostHog EU Error Tracking
# tagged with OTEL_SERVICE_VERSION (release SHA / tag).
# Opt-in: skips cleanly when POSTHOG_CLI_TOKEN or POSTHOG_CLI_PROJECT_ID is unset.
set -eu

if [ -z "${POSTHOG_CLI_TOKEN:-}" ] || [ -z "${POSTHOG_CLI_PROJECT_ID:-}" ]; then
  echo "peal-web:upload-sourcemaps: POSTHOG_CLI_TOKEN or POSTHOG_CLI_PROJECT_ID unset; skipping upload."
  exit 0
fi

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
CLIENT_DIR="${SCRIPT_DIR}/../dist/client"

if [ ! -d "${CLIENT_DIR}" ]; then
  echo "peal-web:upload-sourcemaps: ${CLIENT_DIR} does not exist. Run build first." >&2
  exit 1
fi

RELEASE="${OTEL_SERVICE_VERSION:-${GITHUB_SHA:-dev}}"
export POSTHOG_CLI_ENV_ID="${POSTHOG_CLI_PROJECT_ID}"
export POSTHOG_CLI_HOST="${POSTHOG_CLI_HOST:-https://eu.i.posthog.com}"

exec bunx @posthog/cli sourcemap process \
  --directory "${CLIENT_DIR}" \
  --project-name peal-web \
  --release-version "${RELEASE}"
