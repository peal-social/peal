# The images' Dockerfiles

This package holds every image's Dockerfile, and the files they copy
(`config/`). Nothing here runs anything: the stacks build each image
through Alchemy's `Docker.Image` from the file here
(`peal-server/Docker/PealDocker`), as below. The development stack is
`packages/peal-stacks/dev`; there is no Compose file.

| Dockerfile                      | Image                                                              | Built by                                                      |
| ------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| `web`, `static`, `docs`, `blog` | the web app, the site and docs on nginx, the docs server, the blog | the App stack's `RepositoryImage`, from the repository's root |
| `postgres`                      | Postgres with pgBackRest                                           | `peal-server/Docker/Postgres`                                 |
| `runtime`                       | the base the Api and the runners run on, with sharp and ffprobe    | `peal-server/Docker/Runtime`                                  |
| `cloudflared`                   | the tunnel's connector                                             | the App stack's `Tunnel.ts`                                   |
| `collector`                     | the OpenTelemetry collector, its configuration copied in           | the App stack's `Collector.ts`                                |
| `door`                          | the operators' door (Caddy)                                        | the App stack's `Door.ts`                                     |
| `uptime-gatus`, `uptime-caddy`  | the monitor, the status page and its Caddy                         | the Uptime stack                                              |

## How each is built

- The repository's images (`web`, `static`, `docs`, `blog`) build on the
  deploying machine, from the repository's root, and are loaded into a
  server's engine (`peal-server/Docker/ShippedImage`): never built on a
  server, whose memory the running stack needs. Their tag hashes the
  committed trees they build from (`RepositoryImage.ts`).
- `postgres` and `cloudflared` copy nothing: their context is this
  folder, and their tag hashes the file (`contentTag`). A change to
  `postgres.Dockerfile`, a comment included, restarts Postgres.
- `runtime`'s text, with the emails' pictures written after it, is what
  the Api's image and the runners' pool build (`runtimeDockerfileText`):
  the pool takes a Dockerfile's text, built in the runners' bundle folder.
- `collector`, `door` and the Uptime stack's are a pinned base and a file
  the stack writes at deploy (the collector's configuration, a Caddyfile,
  a Gatus configuration), in a folder of its own that is the build
  context. The stack copies the Dockerfile's text into that folder and
  builds it there: named outside its context, the same Dockerfile gave
  the Uptime server's engine a new image id though nothing had changed
  (2026-12-02), which would roll the service. Their tag hashes this file
  and that one, so their text is the bytes it was in TypeScript: they name
  no BuildKit frontend, and a line added rolls their service.

## Rules

- Pin every image a Dockerfile builds on or copies from by digest, and its
  BuildKit frontend too where it names one. Use the Bun in `.bun-version`
  and CI's Node. The images built from the repository's sources run as a
  user without privileges. `test/dockerfiles.test.ts` holds these.
  Dependabot reads the `FROM` lines here (`.github/dependabot.yml`).
- The images that build a front install the workspace with `--filter`:
  `test/images-workspace.test.ts` follows each one's workspace
  dependencies, so a package that gains one fails here, not in a deploy.
- The docs are static files in the `static` image unless
  `DOCS_ASSISTANT_MODEL` is set: their assistant then needs a server, the
  `docs` image (`docs.Dockerfile`), and the docs' host name goes to it.
  The static image never takes that setting. Blume's rate limit counts
  readers by the first X-Forwarded-For entry, so `config/docs/serve.ts`
  sets that header to the address the header `AUTH_IP_HEADERS` names
  carries (`cf-connecting-ip` behind the tunnel, which appends to a
  reader's own X-Forwarded-For; Caddy replaces it), an IPv6 address cut to
  its /64 and an IPv4-mapped one read as IPv4 (`readerAddressOf`,
  `test/docs-serve.test.ts`: the file keeps to `node:` modules, as Node
  runs it alone in the image), and removes it otherwise. It hands Blume
  `DOCS_TURNSTILE_SECRET_KEY` as `TURNSTILE_SECRET_KEY`, which the stack
  cannot pass under that name: the server stops on `TURNSTILE_SECRET_KEY`
  without `TURNSTILE_SITE_KEY`.
- The blog (`blog.Dockerfile`) is Peal's own, which a self-hoster does not
  run. It reads its database (`PG*`) and bucket (`S3_*`) only when it
  starts, never at build.
- `nx run peal-docker:build-<name>-image` builds one of the repository's
  images, or Postgres's, on this machine by hand.
