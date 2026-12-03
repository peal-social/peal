# The development stack

The services a developer's checkout and CI's blog job run against, as an
Alchemy stack on this machine's Docker engine (`@alchemy.run/docker`):
Postgres, the S3 store (SeaweedFS) with its bucket, Mailpit and the
payment provider's mock. No telemetry store: a process sends its telemetry
only where `OTEL_EXPORTER_OTLP_ENDPOINT` says.

- `alchemy.run.ts` is the stack, `src/Services.ts` its containers,
  `src/Settings.ts` their images (pinned by tag and digest), names, ports
  and synthetic credentials. The App stack's developer stage runs the same
  images (`app/src/DevServices.ts` imports `devImages`).
- `bun nx run peal-stacks-dev:up` deploys the stage `local` and waits until
  every container reports healthy (`scripts/wait.ts`, two minutes at
  most); `bun nx run peal-stacks-dev:down` destroys it. Its state is this
  checkout's own (`.alchemy/`, ignored by Git).
- Every port is published on 127.0.0.1 only, the service's usual port with
  a leading 1: Postgres 15432, S3 18333 and SeaweedFS's filer 18888, SMTP
  11025 and Mailpit's UI 18025, stripe-mock 12111. The `PEAL_*` settings
  of `.env.example` change them and the credentials, from the environment
  or a `.env` beside it. Use synthetic values only.
- The containers and volumes have fixed names (`peal-dev-*`): one
  development stack per machine, as its ports are. `down` keeps the
  volumes (`RemovalPolicy.retain`), and the next `up` takes them back
  (`adopt`); delete the data with
  `docker volume rm peal-dev-postgres peal-dev-seaweedfs peal-dev-mailpit`
  once the stack is down.
- Postgres allows 400 connections: several runs of the server's tests
  share it, each holding up to about 80.
- Keep `MP_SMTP_DISABLE_RDNS` on Mailpit: its reverse DNS lookup otherwise
  stalls each SMTP greeting for about 10 seconds, and the email tests time
  out.
- Mount no image (`type: image`): Docker mounts an image when it creates
  the container and not again after its daemon restarts, so the container
  restarts on an empty folder.
- Dependabot cannot read the pins: move them by hand, the App stack's
  developer stage with them.
