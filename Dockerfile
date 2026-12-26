# syntax=docker/dockerfile:1

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS manifests
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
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
# The changes bun.lock makes to third-party packages (`patchedDependencies`).
COPY packages/server/patches ./packages/server/patches

# The two stages below each install only what they need, at the same time, from
# the exact lockfile. The manifests come before the sources, so a code edit
# keeps both installs in the Docker layer cache, and a build that uses that
# cache downloads only the layers its own stage needs.
FROM manifests AS app-builder
WORKDIR /app

RUN bun install --frozen-lockfile --ignore-scripts --filter @peal/app \
    && rm -rf /root/.bun/install/cache

COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY packages/domain ./packages/domain
COPY packages/ui ./packages/ui
COPY packages/app ./packages/app

# Bundle the static SPA only (tsrs typechecking already runs in CI).
RUN (cd packages/app && ./node_modules/.bin/vite build) \
    && find /app/packages/app/dist -name '*.map' -delete

FROM manifests AS prod-deps
WORKDIR /app

# Install the server's production dependencies at the exact versions and hashes
# in bun.lock, and prune test/bundler-only transitive artifacts and Bun's
# download cache in a single layer. Peer dependencies the server needs are its own
# direct dependencies; the rest is test and build tooling, so they are left out.
RUN bun install --frozen-lockfile --production --omit=peer --ignore-scripts --linker=hoisted --filter @peal/server \
    && rm -rf \
      /root/.bun/install/cache \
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

COPY --chown=bun:bun LICENSE NOTICE ./
COPY --chown=bun:bun packages/shared/LICENSE packages/shared/NOTICE ./packages/shared/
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
