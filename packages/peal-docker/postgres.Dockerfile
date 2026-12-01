# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The production Postgres: the official image with pgBackRest, which archives
# the write-ahead log and takes backups to an S3-compatible bucket (Cloudflare
# R2 in Peal's production). Build it from the repository root:
#
#   bun nx run peal-docker:build-postgres-image
#
# pgBackRest is configured by PGBACKREST_* variables (compose.production.yaml)
# and runs as the postgres user, from Postgres's archive_command and from
# `docker compose exec`. The Debian image is used rather than Alpine because
# pgBackRest comes from the PostgreSQL project's apt repository, which the
# image already trusts, at an exact version.
FROM postgres:18.7-trixie@sha256:eb63372c1e05c755f55fa30cbd07aecc443676fc6c0fa90b9002d01537841e1a

# ca-certificates: pgBackRest checks the bucket's TLS certificate. curl:
# the App stack's backups scheduler (peal-server/src/Docker/Backups.ts),
# which runs on this image, reports to the collector with it.
RUN apt-get update && \
    apt-get install --yes --no-install-recommends \
      ca-certificates=20250419+deb13u1 \
      curl=8.14.1-2+deb13u7 \
      pgbackrest=2.60.0-1.pgdg13+1 && \
    rm -rf /var/lib/apt/lists/*
