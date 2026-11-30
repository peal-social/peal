# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# Tempo, monolithic, with its configuration inside. Built with
# packages/peal-docker/config/ as its context. The image has no shell, and a
# swarm service's health check always runs through one (Alchemy passes it
# as Docker's --health-cmd): busybox, static, is its /bin/sh.
FROM busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS busybox

FROM grafana/tempo:3.1.1@sha256:64e2fbd56d9c2b3412a4b430a58ea59e91a670b1e75f920a0c702213ad145044
COPY --from=busybox /bin/busybox /bin/sh
# CONFIG: development's files (.) or production's (production), by the stage (src/ConfigImage.ts).
ARG CONFIG=.
COPY ${CONFIG}/tempo.yaml /etc/tempo/config.yaml
CMD ["-target=all", "-config.file=/etc/tempo/config.yaml"]
