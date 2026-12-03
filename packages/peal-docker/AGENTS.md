# Dockerfiles (`peal-docker`)

Holds every image's Dockerfile and copied `config/` files. Stacks build each
image via Alchemy's `Docker.Image` (`peal-server/Docker/PealDocker`); there is
no Compose file (local dev uses `packages/peal-stacks/dev`).

| Dockerfile                      | Image                                                | Built by                                |
| ------------------------------- | ---------------------------------------------------- | --------------------------------------- |
| `web`, `static`, `docs`, `blog` | web app, static site+docs (nginx), docs server, blog | App stack `RepositoryImage` (repo root) |
| `postgres`                      | Postgres with pgBackRest                             | `peal-server/Docker/Postgres`           |
| `runtime`                       | Api & runners base (sharp, ffprobe)                  | `peal-server/Docker/Runtime`            |
| `cloudflared`                   | Cloudflare tunnel connector                          | App stack `Tunnel.ts`                   |
| `collector`, `door`             | OpenTelemetry collector, operators' Caddy            | App stack `Collector.ts`, `Door.ts`     |
| `uptime-gatus`, `uptime-caddy`  | Status monitor & its Caddy                           | Uptime stack                            |

## Build & rollout invariants

- **Never build on a server:** `web`, `static`, `docs` and `blog` build on the
  deploying machine from repo root and load into the server's Docker engine via
  `peal-server/Docker/ShippedImage` (tags hash committed trees in
  `RepositoryImage.ts`). Manual local build: `nx run peal-docker:build-<name>-image`.
- **`postgres.Dockerfile`:** Tagged by file content hash (`contentTag`). **Any**
  change to this file, including a comment, restarts Postgres.
- **`runtime.Dockerfile`:** Its text (plus email assets) is embedded via
  `runtimeDockerfileText` when building the Api image and runner pool.
- **`collector`, `door`, `uptime-*`:** Each stack copies the Dockerfile text
  into its own per-deploy build-context folder alongside the generated config
  file (building a Dockerfile outside its context produced a new image ID on the
  Uptime server and rolled the service). Their tags hash the exact Dockerfile and
  config bytes, so they name no BuildKit frontend — avoid casual edits or added
  lines, which roll the service.
- **Pins & workspace filters:** Pin every `FROM`/copy image and BuildKit
  frontend by digest (Dependabot tracks `FROM` lines), match `.bun-version` and
  CI Node, and run source-built images non-root (`test/dockerfiles.test.ts` and
  `test/images-workspace.test.ts` enforce these and `--filter` workspace deps).
- **`docs` vs `static` & `config/docs/serve.ts`:** Docs ship as static files in
  `static` unless `DOCS_ASSISTANT_MODEL` is set, which switches docs to
  `docs.Dockerfile` (`static` never takes that setting). `config/docs/serve.ts`
  is run directly by Node in the image, so it must import `node:` modules only
  (`test/docs-serve.test.ts`). It normalizes `X-Forwarded-For` from
  `AUTH_IP_HEADERS` for Blume's rate limiter and remaps
  `DOCS_TURNSTILE_SECRET_KEY` to `TURNSTILE_SECRET_KEY` (the server rejects
  `TURNSTILE_SECRET_KEY` without `TURNSTILE_SITE_KEY`).
- **`blog.Dockerfile`:** Peal-only (not self-hosted); reads `PG*` and `S3_*`
  only at runtime, never at build.
