# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The static builds of the marketing site (port 8080) and the docs (port
# 8081), served by nginx as a user without privileges. Build it from the
# repository root:
#
#   bun nx run peal-docker:build-static-image
#
# Their settings are read at build time, so pass them as build arguments,
# such as --build-arg SITE_URL=https://example.com. Each is optional: unset
# or empty turns its feature off, as in `bun run build`. DOCS_ASSISTANT_MODEL
# is not one of them: the docs with an assistant are a server, in the docs
# image (docs.Dockerfile), and this image keeps building them as static files.

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun

FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS build

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

ENV ASTRO_TELEMETRY_DISABLED=1

# The docs render the API reference from the contract's openapi.json, and
# take their tokens from peal-ui; both count a post's text with the
# publishing model's rules, and the contract names the shared kernel. The
# root names the SDK: its manifest only, for the install.
COPY package.json bun.lock ./
COPY patches patches
COPY packages/peal-contract/package.json packages/peal-contract/
COPY packages/peal-docs/package.json packages/peal-docs/
COPY packages/peal-domain/publishing/package.json packages/peal-domain/publishing/
COPY packages/peal-domain/shared/package.json packages/peal-domain/shared/
COPY packages/peal-sdk/package.json packages/peal-sdk/
COPY packages/peal-site/package.json packages/peal-site/
COPY packages/peal-ui/package.json packages/peal-ui/

RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --filter peal-contract --filter peal-docs --filter peal-site

COPY tsconfig.base.json ./
COPY packages/peal-contract packages/peal-contract
COPY packages/peal-docs packages/peal-docs
COPY packages/peal-domain/publishing packages/peal-domain/publishing
COPY packages/peal-domain/shared packages/peal-domain/shared
COPY packages/peal-site packages/peal-site
COPY packages/peal-ui packages/peal-ui

ARG DOCS_APP_URL=""
ARG DOCS_SITE_URL=""
ARG DOCS_POSTHOG_KEY=""
ARG DOCS_POSTHOG_HOST=""
ARG DOCS_POSTHOG_COOKIE_DOMAIN=""
ARG DOCS_POSTHOG_ENVIRONMENT=""
ARG DOCS_PRIVACY_URL=""
ARG DOCS_CRISP_WEBSITE_ID=""
ARG SITE_URL=""
ARG SITE_APP_URL=""
ARG SITE_DOCS_URL=""
ARG SITE_DISCORD_URL=""
ARG SITE_CRISP_WEBSITE_ID=""
ARG SITE_POSTHOG_KEY=""
ARG SITE_POSTHOG_HOST=""
ARG SITE_POSTHOG_COOKIE_DOMAIN=""
ARG SITE_POSTHOG_ENVIRONMENT=""

RUN cd packages/peal-contract && bun scripts/generate.ts
RUN cd packages/peal-docs && ./node_modules/.bin/blume build
RUN cd packages/peal-site && ./node_modules/.bin/astro build

FROM nginxinc/nginx-unprivileged:1.31.7-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e

COPY packages/peal-stacks/stages/app/docker/config/static/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/packages/peal-site/dist /usr/share/nginx/site
COPY --from=build /app/packages/peal-docs/dist /usr/share/nginx/docs

# The base image's unprivileged nginx user.
USER 101

EXPOSE 8080 8081

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --start-interval=1s --retries=3 \
    CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/", "http://127.0.0.1:8081/"]
