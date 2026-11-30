# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The tunnel's connector, pinned by digest (the version the Ansible role
# pinned). The image has no shell, and a swarm service's health check
# always runs through one (Alchemy passes it as Docker's --health-cmd):
# busybox, static, is its /bin/sh and its wget, which reads the
# connector's /ready on its metrics address. Built with
# packages/peal-docker/config/ as its context, from which it copies nothing.
FROM busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS busybox

FROM cloudflare/cloudflared:2026.10.7@sha256:4955524aeaa379e154023d5a027c250f7b35041a2e7e950cf13f144bc9b9c5ba
COPY --from=busybox /bin/busybox /bin/sh
COPY --from=busybox /bin/busybox /bin/wget
# The token comes from TUNNEL_TOKEN; the routes from the tunnel's
# configuration at Cloudflare (the Environment stack).
CMD ["tunnel", "--no-autoupdate", "--metrics", "127.0.0.1:20241", "run"]
