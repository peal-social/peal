# syntax=docker/dockerfile:1

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS deps
WORKDIR /app

COPY package.json bun.lock ./
COPY packages/app/package.json ./packages/app/package.json
COPY packages/cli/package.json ./packages/cli/package.json
COPY packages/domain/package.json ./packages/domain/package.json
COPY packages/e2e/package.json ./packages/e2e/package.json
COPY packages/emails/package.json ./packages/emails/package.json
COPY packages/oxlint/package.json ./packages/oxlint/package.json
COPY packages/sdk/package.json ./packages/sdk/package.json
COPY packages/server/package.json ./packages/server/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/site/package.json ./packages/site/package.json
COPY packages/skills/package.json ./packages/skills/package.json
COPY packages/stacks/package.json ./packages/stacks/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/utils/package.json ./packages/utils/package.json

# Populate both node_modules and /root/.bun/install/cache once from the exact
# lockfile with --ignore-scripts (skipping TypeScript/Oxlint patching).
# Manifests are copied before source so code edits hit Docker layer cache.
RUN bun install --frozen-lockfile --ignore-scripts

FROM deps AS app-builder
WORKDIR /app

COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY packages/domain ./packages/domain
COPY packages/ui ./packages/ui
COPY packages/app ./packages/app

# Bundle the static SPA only (tsrs typechecking already runs in CI).
RUN (cd packages/app && ./node_modules/.bin/vite build) \
    && find /app/packages/app/dist -name '*.map' -delete

FROM deps AS prod-deps
WORKDIR /app

# Reuse /root/.bun/install/cache already present on the same filesystem from
# `deps` (zero cross-stage cache COPY), restrict workspaces to the 4 server
# runtime packages, install production-only dependencies offline, and prune
# test/bundler-only transitive artifacts in a single layer.
RUN rm -rf node_modules packages/*/node_modules bun.lock \
    && bun -e ' \
      import { readFileSync, writeFileSync } from "node:fs"; \
      const root = JSON.parse(readFileSync("package.json", "utf-8")); \
      writeFileSync("package.json", JSON.stringify({ \
        name: root.name, \
        private: true, \
        license: root.license, \
        type: "module", \
        workspaces: ["packages/shared", "packages/domain", "packages/emails", "packages/server"], \
        overrides: root.overrides, \
      }, null, 2) + "\n"); \
    ' \
    && bun install --production --prefer-offline --ignore-scripts --linker=hoisted \
    && rm -f bun.lock \
    && rm -rf \
      node_modules/z3-solver \
      node_modules/oxc-parser \
      node_modules/@oxc-parser \
      node_modules/rolldown \
      node_modules/@rolldown \
      node_modules/.cache \
    && if [ -d node_modules/@distilled.cloud/gcp ]; then \
         rm -rf node_modules/@distilled.cloud/gcp/lib node_modules/@distilled.cloud/gcp/src/unstable-services; \
         if [ -d node_modules/@distilled.cloud/gcp/src/services ]; then \
           find node_modules/@distilled.cloud/gcp/src/services -type f ! -name 'youtube_v3.ts' ! -name 'googleads_v26.ts' -delete; \
         fi; \
       fi \
    && find node_modules -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' \) -delete \
    && find node_modules -xtype l -delete

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS runner
WORKDIR /app

# Apply Debian security updates to the pinned base image before copying app layers.
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
      -o Dpkg::Options::="--force-confdef" \
      -o Dpkg::Options::="--force-confold" \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV PEAL_APP_DIST_DIR=/app/packages/app/dist

COPY --from=prod-deps --chown=bun:bun /app/package.json ./package.json
COPY --from=prod-deps --chown=bun:bun /app/node_modules ./node_modules

COPY --chown=bun:bun packages/shared/package.json ./packages/shared/package.json
COPY --chown=bun:bun packages/shared/src ./packages/shared/src
COPY --chown=bun:bun packages/domain/package.json ./packages/domain/package.json
COPY --chown=bun:bun packages/domain/src ./packages/domain/src
COPY --chown=bun:bun packages/emails/package.json ./packages/emails/package.json
COPY --chown=bun:bun packages/emails/src ./packages/emails/src
COPY --chown=bun:bun packages/server/package.json ./packages/server/package.json
COPY --chown=bun:bun packages/server/src ./packages/server/src
COPY --from=app-builder --chown=bun:bun /app/packages/app/dist ./packages/app/dist

RUN mkdir -p /app/.local && chown -R bun:bun /app/.local

USER bun

EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=5 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:3001/readyz'); if (!r.ok) process.exit(1);"]

CMD ["bun", "run", "packages/server/src/main.ts"]
