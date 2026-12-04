# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The production image of peal-web: Effect UI SSR + Vite client bundle served
# on Node, as a user without privileges. Build it from the repository root:
#
#   bun nx run peal-docker:build-web-image
#
# It reads PORT (3001 here), HOSTNAME (0.0.0.0 here) and PEAL_API_URL at
# runtime, so one build runs against any server. Base images are pinned by
# digest, with the tag for reading.

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=bun /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

WORKDIR /app

COPY package.json bun.lock ./
COPY patches patches
COPY packages/peal-contract/package.json packages/peal-contract/
COPY packages/peal-domain/access/package.json packages/peal-domain/access/
COPY packages/peal-domain/ads/package.json packages/peal-domain/ads/
COPY packages/peal-domain/agent/package.json packages/peal-domain/agent/
COPY packages/peal-domain/analytics/package.json packages/peal-domain/analytics/
COPY packages/peal-domain/assistant/package.json packages/peal-domain/assistant/
COPY packages/peal-domain/audit-logs/package.json packages/peal-domain/audit-logs/
COPY packages/peal-domain/billing/package.json packages/peal-domain/billing/
COPY packages/peal-domain/blogs/package.json packages/peal-domain/blogs/
COPY packages/peal-domain/inbox/package.json packages/peal-domain/inbox/
COPY packages/peal-domain/legal/package.json packages/peal-domain/legal/
COPY packages/peal-domain/media/package.json packages/peal-domain/media/
COPY packages/peal-domain/notifications/package.json packages/peal-domain/notifications/
COPY packages/peal-domain/publishing/package.json packages/peal-domain/publishing/
COPY packages/peal-domain/shared/package.json packages/peal-domain/shared/
COPY packages/peal-domain/short-links/package.json packages/peal-domain/short-links/
COPY packages/peal-domain/social-accounts/package.json packages/peal-domain/social-accounts/
COPY packages/peal-domain/webhooks/package.json packages/peal-domain/webhooks/
COPY packages/peal-sdk/package.json packages/peal-sdk/
COPY packages/peal-ui/package.json packages/peal-ui/
COPY packages/peal-web/package.json packages/peal-web/

RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --filter peal-web

COPY tsconfig.base.json ./
COPY packages/peal-contract packages/peal-contract
COPY packages/peal-domain/access packages/peal-domain/access
COPY packages/peal-domain/ads packages/peal-domain/ads
COPY packages/peal-domain/agent packages/peal-domain/agent
COPY packages/peal-domain/analytics packages/peal-domain/analytics
COPY packages/peal-domain/assistant packages/peal-domain/assistant
COPY packages/peal-domain/audit-logs packages/peal-domain/audit-logs
COPY packages/peal-domain/billing packages/peal-domain/billing
COPY packages/peal-domain/blogs packages/peal-domain/blogs
COPY packages/peal-domain/inbox packages/peal-domain/inbox
COPY packages/peal-domain/legal packages/peal-domain/legal
COPY packages/peal-domain/media packages/peal-domain/media
COPY packages/peal-domain/notifications packages/peal-domain/notifications
COPY packages/peal-domain/publishing packages/peal-domain/publishing
COPY packages/peal-domain/shared packages/peal-domain/shared
COPY packages/peal-domain/short-links packages/peal-domain/short-links
COPY packages/peal-domain/social-accounts packages/peal-domain/social-accounts
COPY packages/peal-domain/webhooks packages/peal-domain/webhooks
COPY packages/peal-ui packages/peal-ui
COPY packages/peal-web packages/peal-web

RUN cd packages/peal-web && ./node_modules/.bin/vite build

ARG OTEL_SERVICE_VERSION=""
ARG POSTHOG_CLI_PROJECT_ID=""
ARG POSTHOG_CLI_HOST="https://eu.i.posthog.com"

RUN --mount=type=secret,id=posthog_cli_api_key,required=false \
    if [ -n "$POSTHOG_CLI_PROJECT_ID" ] && [ -s /run/secrets/posthog_cli_api_key ]; then \
      SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
      POSTHOG_CLI_API_KEY="$(tr -d '\r\n' < /run/secrets/posthog_cli_api_key)" \
      POSTHOG_CLI_PROJECT_ID="$POSTHOG_CLI_PROJECT_ID" \
      POSTHOG_CLI_HOST="$POSTHOG_CLI_HOST" \
      OTEL_SERVICE_VERSION="$OTEL_SERVICE_VERSION" \
      sh packages/peal-web/scripts/upload-sourcemaps.sh; \
    fi && \
    find packages/peal-web/dist/client -name '*.map' -delete

# Runtime: Node serving the Effect UI SSR handler and Vite client assets.
FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5

WORKDIR /app

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3001

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/peal-web/package.json packages/peal-web/
COPY --from=build /app/packages/peal-web/node_modules packages/peal-web/node_modules
COPY --from=build /app/packages/peal-web/dist/client packages/peal-web/dist/client
COPY --from=build /app/packages/peal-web/dist/server packages/peal-web/dist/server
COPY --from=build /app/packages/peal-web/src packages/peal-web/src

USER node

EXPOSE 3001

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
    CMD ["node", "--eval", "fetch(`http://127.0.0.1:${process.env.PORT}/healthz`, { redirect: 'manual' }).then((response) => process.exit(response.ok ? 0 : 1), () => process.exit(1));"]

CMD ["node", "packages/peal-web/src/server.ts"]
