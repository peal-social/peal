# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# Loki, single process, with its configuration inside. Built with
# packages/peal-docker/config/ as its context. The image has no shell, and a
# swarm service's health check always runs through one (Alchemy passes it
# as Docker's --health-cmd): busybox, static, is its /bin/sh.
FROM busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS busybox

FROM grafana/loki:3.7.10@sha256:b43c257ccfc925d4a50b8717cac61a3b51df8c48d01847936057e5c4075a24a7
COPY --from=busybox /bin/busybox /bin/sh
# CONFIG: development's files (.) or production's (production), by the stage (src/ConfigImage.ts).
ARG CONFIG=.
COPY ${CONFIG}/loki.yaml /etc/loki/config.yaml
# Loki throttles writes once the disk under its WAL is 90% full, which on a
# developer's engine is the shared disk of every image and volume there:
# here it waits until 99%.
CMD ["-config.file=/etc/loki/config.yaml", "-ingester.wal-disk-full-threshold=0.99"]
