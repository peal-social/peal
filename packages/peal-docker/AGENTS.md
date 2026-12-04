# peal-docker

All Dockerfiles for Peal's stacks. Digest pinning, Bun/Node version sync, non-root `USER`, workspace `--filter` manifest copying, `config/docs/serve.ts` `node:`-only imports, PostHog EU source-map secret mounts & `.map` deletion, `blog.Dockerfile`, and `static.Dockerfile` checks are enforced by `test/*`.

## Judgment

- Never build `web`, `static`, `docs`, or `blog` on a server — build locally and ship via `ShippedImage`.
- **Rollout blast radius:** Any byte change (even a comment) to `postgres.Dockerfile` restarts Postgres; edits to `collector`, `door`, or `uptime-*` Dockerfiles roll those services.
