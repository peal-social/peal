# The development stack and the images

Running the development stack is in the root [`AGENTS.md`](../../AGENTS.md),
under Development stack. The App stack builds this package's Dockerfiles
(`packages/peal-stacks/app/src/RepositoryImage.ts`,
`packages/peal-server/src/Docker/Postgres.ts`); Peal's telemetry and alerts
are the Telemetry stack's, at Axiom.

## Compose file

- In `packages/peal-docker/compose.yaml`, pin every image to an exact
  version, publish ports on 127.0.0.1 only, give every service a health
  check, and use synthetic credentials.
  `packages/peal-docker/test/compose.test.ts` enforces these rules, and checks
  that every image built here runs as nonroot (Postgres's entrypoint drops
  to its own user), uses the Bun in `.bun-version` or CI's Node, and pins
  every image it builds on or copies from by digest. The server's image is
  the App stack's (`packages/peal-server/src/Docker/images/`), not this
  package's.
- Mount no image (`type: image`): Docker mounts the image when it creates
  the container and not again after its daemon restarts (a reboot, an engine
  upgrade), so the container restarts on an empty folder.
- Self-hosters have no Compose file: they deploy the App stack
  (`PEAL_STAGE_KIND=self-host`).
- Keep `MP_SMTP_DISABLE_RDNS` on Mailpit, in compose and CI: its reverse DNS
  lookup otherwise stalls each SMTP greeting for about 10 seconds, and the
  email tests time out.

## Images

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
