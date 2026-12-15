FROM oven/bun:1.4.5 AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.base.json ./
COPY scripts ./scripts
COPY packages ./packages

RUN bun install --frozen-lockfile
RUN bun run --cwd packages/app build

FROM oven/bun:1.4.5-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV PEAL_APP_DIST_DIR=/app/packages/app/dist

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/packages/domain ./packages/domain
COPY --from=builder /app/packages/emails ./packages/emails
COPY --from=builder /app/packages/server ./packages/server
COPY --from=builder /app/packages/app/dist ./packages/app/dist

EXPOSE 3001
CMD ["bun", "run", "packages/server/src/main.ts"]
