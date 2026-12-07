# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# The tunnel's connector, pinned by digest. The image has no shell, and a
# swarm service's health check always runs through one (Alchemy passes it
# as Docker's --health-cmd): busybox, static, is its /bin/sh and its wget,
# which reads the connector's /ready on its metrics address. It copies
# nothing from its build context (the App stack's src/Tunnel.ts).
FROM busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS busybox

FROM cloudflare/cloudflared:2026.12.0@sha256:cfe98613e211b393c5dd7dfd7adc4d302a16d87d7601b5f193edf343cc1e0254
COPY --from=busybox /bin/busybox /bin/sh
COPY --from=busybox /bin/busybox /bin/wget
# The token comes from TUNNEL_TOKEN; the routes from the tunnel's
# configuration at Cloudflare (the Environment stack).
CMD ["tunnel", "--no-autoupdate", "--metrics", "127.0.0.1:20241", "run"]
