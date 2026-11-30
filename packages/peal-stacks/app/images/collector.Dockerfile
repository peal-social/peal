# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The OpenTelemetry collector with its configuration inside, so the image is
# all a server's engine needs. Built with packages/peal-docker/config/ as its
# context. The image has no shell, and a swarm service's health check always
# runs through one (Alchemy passes it as Docker's --health-cmd): busybox,
# static, is its /bin/sh and its wget.
FROM busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS busybox

FROM otel/opentelemetry-collector-contrib:0.165.0@sha256:e40d61f10c9a617cca1ffd1be4d7e2b3a4b0f0001798ff07e58cabe82e618cea
COPY --from=busybox /bin/busybox /bin/sh
COPY --from=busybox /bin/busybox /bin/wget
# CONFIG: development's files (.) or production's (production), by the stage (src/ConfigImage.ts).
ARG CONFIG=.
COPY ${CONFIG}/otel-collector.yaml /etc/otelcol-contrib/config.yaml
