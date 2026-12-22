# syntax=docker/dockerfile:1

# Anthropic OSS Scanner build environment for Peal (https://github.com/peal-social/peal).
# Network access is available during this build and disabled during the subsequent security scan,
# so all runtime toolchains, dependencies, Effect compiler patches, and package builds happen here.

FROM oven/bun:1.4.5 AS bun-bin

FROM node:26-bookworm
ENV DEBIAN_FRONTEND=noninteractive \
    CI=true \
    ASTRO_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates git python3 build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install Bun at the exact version pinned in .bun-version alongside Node 26.
COPY --from=bun-bin /usr/local/bin/bun /usr/local/bin/bun
RUN ln -sf /usr/local/bin/bun /usr/local/bin/bunx \
    && bun --version \
    && node --version

# Scanner contract: repository checkout lives at /src.
COPY . /src
WORKDIR /src

# Install all workspace dependencies from the committed lockfile and verify the @effect/tsgo patch.
RUN bun install --frozen-lockfile \
    && bun packages/utils/src/patch-typescript.ts --strict

# Build every workspace package (typechecks, SPA bundle, CLI bundle, and Astro site).
RUN bun run build

# Run workspace unit tests to verify the offline image works without aborting the build on any failure.
RUN bun run test:unit || echo "WARNING: unit tests reported failures"
