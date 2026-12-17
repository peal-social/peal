FROM oven/bun:1.4.5 AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.base.json ./
COPY scripts ./scripts
COPY packages ./packages

RUN bun install --frozen-lockfile
RUN bun run --cwd packages/app build && find /app/packages/app/dist -name '*.map' -delete

FROM oven/bun:1.4.5 AS prod-deps
WORKDIR /app

COPY --from=builder /root/.bun/install/cache /root/.bun/install/cache
COPY package.json ./package.root.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/domain/package.json ./packages/domain/package.json
COPY packages/emails/package.json ./packages/emails/package.json
COPY packages/server/package.json ./packages/server/package.json

# Restrict workspace manifest to the 4 server runtime packages (every direct
# dependency is exact-pinned) and reuse builder's tarball cache (`--prefer-offline`)
# so workerd, Cloudflare/AWS/GitHub/Stripe/Axiom stack providers, Astro, Shiki,
# Sharp, LightningCSS, Vite, Lucide, and Playwright are never installed.
RUN bun -e ' \
      import { readFileSync, writeFileSync } from "node:fs"; \
      const root = JSON.parse(readFileSync("package.root.json", "utf-8")); \
      writeFileSync("package.json", JSON.stringify({ \
        name: root.name, \
        private: true, \
        license: root.license, \
        type: "module", \
        workspaces: ["packages/shared", "packages/domain", "packages/emails", "packages/server"], \
        overrides: root.overrides, \
      }, null, 2) + "\n"); \
    ' \
    && rm package.root.json \
    && bun install --production --prefer-offline --ignore-scripts --linker=hoisted \
    && rm -f bun.lock

# Prune test/bundler-only transitive artifacts unused by @peal/server at runtime
# (z3-solver & oxc-parser from @alchemy.run/domain/Prove; rolldown from alchemy CLI),
# trim @distilled.cloud/gcp to only the two services Peal uses (youtube_v3 + googleads_v26),
# strip TypeScript declaration & source-map files, and remove any dangling symlinks.
RUN rm -rf \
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

FROM oven/bun:1.4.5-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV PEAL_APP_DIST_DIR=/app/packages/app/dist

COPY --from=prod-deps --chown=bun:bun /app/package.json ./package.json
COPY --from=prod-deps --chown=bun:bun /app/node_modules ./node_modules

COPY --from=builder --chown=bun:bun /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=bun:bun /app/packages/shared/src ./packages/shared/src
COPY --from=builder --chown=bun:bun /app/packages/domain/package.json ./packages/domain/package.json
COPY --from=builder --chown=bun:bun /app/packages/domain/src ./packages/domain/src
COPY --from=builder --chown=bun:bun /app/packages/emails/package.json ./packages/emails/package.json
COPY --from=builder --chown=bun:bun /app/packages/emails/src ./packages/emails/src
COPY --from=builder --chown=bun:bun /app/packages/server/package.json ./packages/server/package.json
COPY --from=builder --chown=bun:bun /app/packages/server/src ./packages/server/src
COPY --from=builder --chown=bun:bun /app/packages/app/dist ./packages/app/dist

RUN mkdir -p /app/.local && chown -R bun:bun /app/.local

USER bun

EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=5 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:3001/healthz'); if (!r.ok) process.exit(1);"]

CMD ["bun", "run", "packages/server/src/main.ts"]
