# The App stack

`peal-stacks-app`: Peal's server on a one-node Docker swarm, as one Alchemy
stack (`alchemy.run.ts`, its program in `src/App.ts`, its typed handle in
`src/Stack.ts`). One code path runs four kinds of stage; what differs is
the stage's settings, one typed record per kind
(`peal-server/src/Docker/Settings.ts`):

| Kind | Stage | Engine | State |
| --- | --- | --- | --- |
| local | one per checkout (`live_<user>_<folder>`, `scripts/stage.sh`) | the Docker CLI's current context | `.alchemy/` here |
| sandbox | `sandbox` | the server's, over SSH through SSH's own tunnel and Access (`ssh://ops@sandbox-ssh.peal.social`, the Servers stack's `sshTarget`), as production | Cloudflare's state store |
| production | `production` | the server's, over SSH through SSH's own tunnel and Access (`ssh://ops@ssh.peal.social`, the Servers stack's `sshTarget`) | Cloudflare's state store |
| self-host | any other, deployed with `PEAL_STAGE_KIND=self-host` | `PEAL_DOCKER_HOST` when set, else the current context | `.alchemy/` here |

A self-hoster's stage takes its addresses and sender from the deploy's
settings (`selfHost` in `Settings.ts`: `PUBLIC_URL` and `MAIL_FROM`
required, `SHORT_LINK_BASE`, `SITE_URL` and `DOCS_URL` optional), needs
neither the Servers nor the Environment stack, adopts the engine's swarm,
generates Peal's own secrets in its state as a server's stage does, and
runs the web app with Caddy in front (`src/Proxy.ts`, `proxy` in its
record): the one service that publishes ports, 80 and 443 on the node
itself, sending everything to the web app, which forwards the server's
paths to the Api. Short links default to `PUBLIC_URL/api/l/`, which that
forward reaches. No tunnel, door, mail catcher, site, docs or blog.

## What it declares

Every stage: the swarm (`peal-server/Docker/Engine`), Postgres with
production's image and pgBackRest (`peal-server/Docker/Postgres`), its
backups' scheduler (`peal-server/Docker/Backups`, "Backups" below), the
server's base image (Node, sharp's C++ runtime, a static ffprobe:
`peal-server/Docker/Runtime`), the cluster's two runners and the Api
service on it (`Peal`, `PealApi`): every model the server hosts, with
sign-in's mail through the mailer the settings name and product analytics
(off without `PEAL_POSTHOG_KEY`). Then the telemetry stack (`src/`: the
collector, Tempo, Loki, Prometheus, Grafana) on an internal network.
Development's configuration files on a local stage; production's
(retention, the host's metrics with `/` mounted at `/hostfs`) on a server.
The collector's configuration is written at deploy, as TypeScript
(`peal-server/Docker/CollectorConfig`, its image's Dockerfile in
`src/Collector.ts`): every record names its stage
(`deployment.environment.name`); on the sandbox and production it also
sends all three signals to Axiom, beside the stores, to the datasets of
the Telemetry stage of the same kind, with that stage's ingest token
from its outputs ([`../telemetry/AGENTS.md`](../telemetry/AGENTS.md)),
given in the
collector's environment, never in its file; on any stage it also sends
them to `PEAL_TELEMETRY_OTLP_ENDPOINT` when that is set. The development
compose stack and the old server still mount `peal-docker`'s
`otel-collector.yaml` files: the App stack no longer reads them.
Grafana's dashboards are provisioning files in its image; its data
sources are `Grafana.DataSource` resources (`peal-stacks-providers`) on a
stage whose Grafana the deploying machine reaches (a developer's), and a
provisioning file in the image on a server's stage, until the deploy
reaches that Grafana through the tunnel (`src/Grafana.ts`).

A local stage adds the development services (`src/DevServices.ts`): Mailpit,
the S3 store (SeaweedFS) with its bucket and the payment provider's mock,
plain containers on the loopback address, which the server reaches on its
network. `alchemy deploy` replaces `nx run peal-docker:up`. The stage
publishes the Api on a port of its own (20000 to 29999, from the stage's
name), and Grafana and the development services on ports Docker picks;
the deploy prints them.

A developer's stage turns the test routes and the fakes on (the fake
platform, the fake ads network, the made-up webhook receiver), so
`peal-server/scripts/drive.ts` and `flow.ts` run against it. The Api and
the runners are separate processes: the fake platform's and the
receivers' state is one row each in the index database
(`peal_test.fakes`), which the Api's test routes read while the runners
call them. The fake inbox and the fake site still keep theirs in each
process's memory, so the flow's two checks on them fail on a stage. The
web app is not part of a developer's stage (no edge reaches it there): run
it on its own against the stage's Api. The base image installs sharp's
binary for the engine's architecture, arm64 on an Apple machine.

A server's stage adds, each where its settings want it: the tunnel's
connector (`src/Tunnel.ts`), the mail catcher (Mailpit, `MailCatcher` in
`src/DevServices.ts`, while the stage has no `RESEND_API_KEY`), the operators'
door (`src/Door.ts`), the site and the docs as static files
(`Site.ts`), the docs server (`DocsServer.ts`), the blog with its database
and role on the stack's Postgres (`Blog.ts`), and the web app (`Web.ts`).
Their images build from `packages/peal-docker` (`web`, `static`, `docs`,
`blog`), each installing the workspace packages its package depends on,
the domain models' among them (`peal-docker/test/images-workspace.test.ts`
follows them), and are tagged by the committed trees they build from:
the Dockerfile, `.dockerignore` and every path its `COPY` lines read, the
root's `package.json`, `bun.lock`, `patches` and `tsconfig.base.json`
among them (`RepositoryImage.ts`, `test/RepositoryImage.test.ts`). A
stage whose image sources hold uncommitted changes is refused: the tag
names `HEAD`, the build reads the working tree. They are built on the deploying machine, for the
server's platform (amd64, emulated on an Apple machine), and loaded into
the server's engine over the context's SSH connection
(`peal-server/Docker/ShippedImage`): never built on a server, whose
memory the running stack needs. The deploy ends by pruning the server's
old image tags, its build cache past its bound and its untagged unused
images (`ServerPrune`), on every deploy, so a plan always shows that one
update and no other when nothing changed: every build Alchemy runs leaves
BuildKit's attestations out (`SteadyBuilds` among the providers). Nothing is published on a server: the connector
reaches each origin by its alias on a network of their own (`peal-server/Docker/Edge`), and the tunnel's routes
name those addresses (`originUrl`). The stage reads the Environment
stack's outputs (the tunnel's token, the blog's bucket, the docs'
Turnstile keys), the Servers stack's (the architecture, which must be
amd64) and the Telemetry stage of the same kind's (its ingest token at
Axiom): deploy those first. A developer's stage and a self-hoster's read
none of them.

## The sandbox

The `sandbox` stage runs on the Servers stack's `sandbox` server (Hetzner
Cloud, 2 shared vCPUs, 4 GB; its guide), beside the Uptime stack. It
differs from production by its settings record:

- **Mail stays on the server.** The sandbox has no mail credential, so
  its mail goes to the mail catcher, Mailpit, as `SMTP_URL`, and reaches no
  one; read it through the door. Email confirmation stays required, as in
  production. Setting `RESEND_API_KEY` sends through Resend instead
  (`MailSettings`: Resend wins over SMTP).
- **The operators' door.** Nothing is published to the world, so the
  door, one Caddy container on the server's loopback, gives an SSH port
  forward the Api (13000, answering as at `https://sandbox.peal.social`:
  host, scheme and origin), Grafana (13001) and the mail catcher (13002):
  `ssh -N -L 13000:127.0.0.1:13000 -L 13001:127.0.0.1:13001 -L
  13002:127.0.0.1:13002 ops@<server>`. Its networks are attachable for it:
  only a process on the server can join them.
- **Media** goes to the sandbox's R2 bucket under the prefix
  `app-stack-sandbox/` (`PEAL_S3_KEY_PREFIX`), with the bucket key the
  Environment stack made at its adoption.
- **The fake platform and the test routes stay off**, as on every server.
- **The web app** runs there, and the site and the docs as static files
  on nginx (one service, about 12 MiB); the blog does not
  (`Settings.ts`'s record): with its Node server the stack would pass its
  share of the 4 GB server (`peal-server/Docker/Memory`, `stackBudget`).

## The tunnel's connector

On a server's stage the connector runs as the service `Tunnel`, from the
Environment stack's token alone, and reads its routes from the tunnel's
configuration at Cloudflare (the Environment stack's `TunnelRoutes`,
`tunnelIngress: "remote"`). `PEAL_TUNNEL_CONNECTOR=off` at deploy leaves it
out: a stage deployed beside another server that still serves the tunnel,
or before the Environment stack's routes name this stage's origins. Two
connectors of one tunnel share its traffic, so never run this one beside
another still serving the same tunnel.

## Settings

The plain settings are in the typed record; the stack gives the server's
to Alchemy as the first source of `Config` (`src/Secrets.ts`), then `.env`,
then the process environment, which override it. The Api gets each one it
reads while it is constructed; the runners get them all from
`peal-server/Docker/RunnerSettings`, provided to their pool, since a
runner builds the models' settings only once it runs. On a developer's
stage the S3 store listens on the Api's port minus 10000, the address the
URLs the server signs name (`PEAL_S3_PUBLIC_ENDPOINT`).

The secrets fall in two kinds.

**Peal's own**, which no outside service issues: a server's stage makes
each from 32 random bytes at its first deploy (`Alchemy.Random`, in the
stack's encrypted state, `peal-server/Docker/StageSecrets`) and gives the
same value to the Api and every runner, unless the operator's
environment gives one, which wins. A developer's stage derives synthetic
ones from its name (`localSecrets`). Losing the stack's state loses them,
and what they sealed: keep the state store, and a copy in the owner's
Proton Pass vault, `App stack · <stage>` (`bun scripts/keep-secrets.ts
<stage> [--with-given]` after a deploy; the sandbox's is there since
2026-12-01). Production is given all of them from there (`--new` before
its first deploy, `production.pass.env`, CUTOVER.md). Until 2026-12-01 a
generated secret reached the runners as the deploy's public stand-in,
not its value (fixed in `peal-server`, `test/StageBindings.test.ts`):
whatever the sandbox's runners sealed or signed with one before is
exposed.

| Setting | What it keys | Form |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | sign-in's sessions, the digest's and the contract requests' links, and invitees' addresses' keyed digests | text |
| `PEAL_TOKEN_KEYS` | the connected accounts' tokens, webhooks' signing secrets, workspaces' provider keys | `stage-1:<base64 of 32 bytes>` |
| `PEAL_VISITOR_SALT` | a review link visitor's address, hashed | text |
| `PEAL_INBOX_DIGEST_KEY` | a commenter's id in the inbox, hashed | text |
| `PEAL_LEGAL_ROOT_KEY` | the legal model's keys, wrapped | text |
| `PEAL_BILLING_ROOT_KEY` | the billing model's keys, wrapped | text |
| `PEAL_ACCESS_ROOT_KEY` | the access model's keys (invitees' addresses), wrapped | text |
| `BLUESKY_CLIENT_KEYS` | Bluesky's OAuth client (confidential), published at `PUBLIC_URL` | `stage-1:<base64url of an ES256 JWK>` |
| `PEAL_BACKUP_CIPHER_PASS` | pgBackRest's encryption of the backups (`Postgres.ts`) | text |
| `OTEL_SERVICE_VERSION` | not a secret: the commit deployed, which staff's health page and telemetry show (`src/Secrets.ts`) | 12 hex characters |

**An outside service's**, read from the operator's environment (or
`.env`) at deploy, each optional unless said, never in Git:

| Setting | From | Without it |
| --- | --- | --- |
| `PEAL_DOCKER_HOST` | `ssh://ops@<host>`, to reach the engine another way | the Servers stack's `sshTarget`: `sandbox-ssh.peal.social` on the sandbox, `ssh.peal.social` on production |
| `PEAL_S3_ENDPOINT`, `PEAL_S3_BUCKET`, `PEAL_S3_REGION` (`auto`), `PEAL_S3_ACCESS_KEY_ID`, `PEAL_S3_SECRET_ACCESS_KEY`, `PEAL_S3_KEY_PREFIX` | the Environment stack's media bucket and key (`alchemy state read Environment/<stage>/output --reveal`) | no media on a server's stage |
| `RESEND_API_KEY` | Resend | mail to the mail catcher (sandbox) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_METER_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION` | Stripe | billing off |
| `PEAL_POSTHOG_KEY`, `PEAL_POSTHOG_HOST` | PostHog | no product analytics |
| each platform's app (`X_CLIENT_*`, `LINKEDIN_*`, `META_*`, …: `RunnerSettings.ts`) | the platform | that platform off |
| `PEAL_AI_*`, `TURNSTILE_*`, `GOOGLE_SIGN_IN_*`, `PEAL_OIDC_*` | their providers | the feature off |
| `DOCS_ASSISTANT_MODEL`, `DOCS_ANTHROPIC_API_KEY` | Anthropic | required where the docs server runs (production) |
| `PEAL_BLOG_RESEND_API_KEY` | Resend | the blog sends no mail |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SLACK_ALERTS_WEBHOOK_URL` | the owner's vault | alerts show in Grafana only ("Alerting") |
| `PEAL_HEARTBEAT_URL`, `PEAL_HEARTBEAT_TOKEN` | the Uptime stack's output | no heartbeat |
| `PEAL_TELEMETRY_OTLP_ENDPOINT`, `PEAL_TELEMETRY_OTLP_HEADERS` | the operator's own OTLP/HTTP endpoint and its headers (`name=value,…`), mostly a self-hoster's | telemetry stays on the stage (and, on Peal's server stages, Axiom) |
| `PEAL_TUNNEL_CONNECTOR` | `off` to leave the connector out | `on` |
| `PEAL_MEDIA_FOLDER_CLAIM` | a word, such as the day, on the deploy after a database made again: the new database claims the bucket's media folder once | nothing claimed |

The backups' bucket and key come from the Environment stack's outputs
directly, as the tunnel's token does: no setting.

Every setting the server reads is bound onto the Api and the runners alike
(`peal-server/Docker/RunnerSettings`, `bindServerSettings`): a setting the
server's code names and that list lacks fails `test/StageProcesses.test.ts`.

To check a stage once deployed, run the smoke test through its door (or
at a developer's stage's Api): `bun packages/peal-server/scripts/smoke.ts
http://127.0.0.1:13000 http://127.0.0.1:13002 https://sandbox.peal.social`.
It signs a made-up person up, confirms the address from the mail catcher,
opens a workspace, issues a key, uploads and deletes an image, and uses no
test route. With `PEAL_S3_*` in its environment it also checks the object
in the bucket. Production has no mail catcher: `bun
packages/peal-server/scripts/smoke.ts https://app.peal.social` signs up at
Resend's address that accepts mail and reaches no one
(`delivered+<run>@resend.dev`), checks that the sign-in waits for the
confirmation, and runs the file's steps with `PEAL_SMOKE_KEY` (a key of a
workspace kept for it), skipping them without. Production's short links
live on their own name, so the unknown one is looked for under
`SHORT_LINK_BASE` (`https://peal.link/`; the Api's `/l/` without it).
`sh scripts/production.sh smoke` runs it all on production: the key comes
from Proton Pass (`smoke.pass.env`, item `Smoke test · production`, the
workspace "Smoke" of an account of its own, which connects no social
account, with `member:read` and the media permissions), and the object is
checked in the bucket with the media key the script reads.

The sandbox's are kept in a file of mode 600 outside the repository on the
operator's machine and exported into the deploy's environment. Its
`PEAL_TOKEN_KEYS`, `PEAL_VISITOR_SALT` and `PEAL_LEGAL_ROOT_KEY` were
generated there before the stack made its own, and win over them while
they stay in that file.

## Backups

Postgres archives each write-ahead log segment as it fills, or after 5
minutes, with pgBackRest (`archive_mode=on`, the archive command set by
the scheduler), and the scheduler (`PostgresBackups`, a swarm service on
Postgres's own image, beside it on the one node, with its data folder
read-only and its socket) takes a full backup weekly and a differential
one daily, keeping four full ones, the log between them: a restore to any
point of the last three to four weeks. Its schedule is the repository's
own state (`pgbackrest info`), so a scheduler down for a day backs up as
soon as it is back. It reports `peal_backup_last_success_timestamp` and
`peal_backup_last_failure_timestamp` to the collector every 10 minutes,
which the alerts read. What `main`'s Ansible role `peal_backup` did with
systemd timers.

- **Where.** A server's stage: the Environment stack's backups bucket at
  R2, under `/app-stack`, apart from `/peal`, where the servers Ansible
  runs keep theirs. A developer's stage: a volume of its own
  (`PostgresBackupRepository`), kept with the data when `keepData` says so.
- **Encrypted** with `PEAL_BACKUP_CIPHER_PASS` (above). A copy is kept
  apart from the stack's state, in Proton Pass (`App stack · sandbox`;
  production's is `pgBackRest cipher · production`, given at deploy): a
  backup without it is unreadable.
- **The drill.** `bun scripts/restore-drill.ts <stage> [--context
  <docker context>]` restores the latest backup into a throwaway
  container on the stage's engine, replays the archived log to its end,
  and compares the migrations applied and the cluster's messages with the
  live database; it changes nothing on the stage. Run it after the first
  deploy of a stage, and monthly. Proved on a developer's stage on
  2026-12-01: full backup `20261201-084055F`, 1 migration and 129 of 130
  messages restored (the live one had taken one since).
- **Not yet:** the backup copy into a locked bucket (`main`'s
  `peal_backup_copy`, off on both environments there too).

## Alerting

Grafana's alert rules are provisioning files in its image
(`peal-server/grafana/alerting/rules.yaml`, which
`peal-server/test/AlertRules.test.ts` ties to what reports each name),
on a server's stage, where Grafana provisions its data sources itself
(`src/GrafanaAlerting.ts`): requests failing (the Api's `answered` lines),
publishing late or failing (`domain_lag` and `domain_runs` of `Dispatch`
and `SendTarget`), a cron that stopped (`peal_cron_last_success`), the
disk and the memory (the collector's host metrics), a degraded RAID
array or a failing disk (the host's `peal-disk-health`, posted on a
dedicated server), errors logged, and backups older than 25 hours or
failing. The Grafana SDK cannot write
rules or contact points, so they stay files. Where alerts go is the
stage's settings: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, with
`SLACK_ALERTS_WEBHOOK_URL` for Slack too
(`peal-docker/config/production/grafana/alerting/telegram*.yaml`); with
neither, alerts show in Grafana and reach no one. `PEAL_HEARTBEAT_URL`
and `PEAL_HEARTBEAT_TOKEN` add the heartbeat to the uptime monitor, which
alerts when Grafana's own alerting stops. Whether the Api answers at all
is the uptime monitor's check, from outside. Beside Grafana, each
Telemetry stage runs the same twelve rules as Axiom monitors on its own
datasets, with a dead man's switch and the backups' silence (the
Telemetry stack's guide): production's by Slack, Telegram and the Claude
Code routine, the sandbox's by Slack and Telegram.

## Production

The `production` stage runs on production's dedicated server, which the
Servers stack looks up (`servers/src/Settings.ts`, `peal-production` at
Scaleway's Dedibox, `fr-par-1`), with every front (the web app, the site,
the docs server, the blog), Resend's mail and no door. Its record is
`production` in `peal-server/Docker/Settings.ts`. Moving production from
the server Ansible runs to this stage is [CUTOVER.md](CUTOVER.md).

## The release

A production deploy that serves is also the app's release: what `main`'s
Ansible `release.yml` did after a release, `scripts/production.sh` does
around `alchemy deploy`, through the repository's `scripts/app-release.ts`
(its tests in `scripts/app-release.test.ts`, run by CI's plan job). The
sandbox never releases, nor a deploy with `PEAL_TUNNEL_CONNECTOR=off`
(it serves no one) or `PEAL_PUBLISH_RELEASE=off`.

- **Before the deploy** (`check`): the operator's `gh` may push to
  `peal-social/peal`, and GitHub has the commit `HEAD` names. Either
  missing stops the deploy before anything changes.
- **After it** (`publish`): the app's tags are fetched from GitHub, and the
  site's generator (`packages/peal-site/scripts/changelog.ts release`)
  names the commit's release after the day, in UTC (`v2026.12.01`, then
  `.2`, `.3`), with its notes: the changelog entries no earlier release
  shipped, then the pull requests no earlier release holds, but those
  labelled `no-changelog`. GitHub gets the release with `gh release
  create`, which tags the commit, with its discussion in Announcements,
  never as the latest release (the command line's stays the latest: the
  docs download from `releases/latest`). A commit an app tag names keeps
  it; a release GitHub has already is left alone and posts nothing; a
  commit the newest release holds (a roll-back) gets no release and no
  post.
- **The posts**, by the run that publishes the release: each entry with a
  `post`, its text then its link, goes out now on each account
  `PEAL_CHANGELOG_TARGETS` names, one request per account, through
  production's own public API and `peal-sdk` (`postsCreate`), with
  `PEAL_CHANGELOG_API_KEY`, a key of Peal's own workspace with
  `post:create` and `post:schedule`. Both come from Proton Pass
  (`release.pass.env`, item `Changelog posts · production`), into the
  release's environment alone, never alchemy's, and are never printed.
  Without them the release is published and says what was not posted.
- **Once.** Each request carries `Idempotency-Key:
  changelog-<slug>-<account>`. Peal applies a request sent again under
  its key once, and draws the post's id from the key, so no key ever makes
  a second post. A request with no answer, or a 5xx, is sent again under
  the same key (three tries), then reported as unconfirmed; `sh
  scripts/production.sh post <tag>` sends a release's posts again under
  the same keys, which makes only those never made. A post Peal refuses
  (4xx) is reported with its code, to post by hand; one held for an
  approval is reported too: the workspace must not ask for approvals.
- **A run that stopped** after the deploy (gh failed, the machine
  slept): `sh scripts/production.sh release` publishes the release and
  posts its entries; it deploys nothing.
- `sh scripts/production.sh plan` ends with what the release would be
  (`publish --dry-run`): its tag, its notes, and how many posts.

GitHub is reached as the operator, with the `gh` sign-in of the deploying
machine: no token in GitHub or in the repository, and no workflow. The
site's Changelog page links an entry to the release that shipped it from
Git's tags when it builds with Git; the site's image builds without Git
and without `packages/peal-site/changelog.json` (which only `main`'s
Ansible release wrote), so the deployed page links no entry to a release.

## Stages

Several checkouts run this stack on one machine. Never run `alchemy`
directly for a local stage: use the Nx targets, which name the stage after
the checkout:

```sh
bun nx run peal-stacks-app:plan
bun nx run peal-stacks-app:deploy
bun nx run peal-stacks-app:destroy
```

The swarm is the engine's, shared by every local stage: a stage adopts it
and leaves it on destroy. Destroy your stage before deleting a worktree:
its state is in `.alchemy/` here. A server's stage is deployed with
`alchemy deploy --stage sandbox` (then `production`) from the operator's
machine, after the Environment and Servers stacks.

Grafana's `admin` password is in the stack's state and in the service's
environment; read it into a variable, never print it.

## What Alchemy's Docker resources cannot keep yet

- A swarm service takes no tmpfs, no `no-new-privileges`, no dropped
  capabilities and no memory limit: read-only services get a volume for
  their scratch space, and the rest waits for `Docker.Service`. Until then
  each process bounds its own memory to its share of a 4 GB server
  (`peal-server/Docker/Memory`, sized from the sandbox's figures): Go's
  `GOMEMLIMIT` for Tempo, Loki, Prometheus, Grafana, the collector and the
  connector, Node's heap for the Api, the runners, the web app, the docs
  server and the blog, the collector's `memory_limiter` by size, Docker's
  own limit for the plain containers. A new service gets its budget
  there, and `test/StageSecrets.test.ts` keeps the sandbox's total
  (`stackBudget`, the processes its settings run) within three quarters
  of its server.
- A swarm service publishes on every address, never the loopback alone, so
  on a server nothing is published. The backups' gauges come from the
  scheduler on the stack's network; the host's own (RAID, SMART) from the
  host's `peal-disk-health` timer (the Servers stack's configuration),
  which posts them through the collector's container (`docker exec`).
- A service's command is joined with spaces on an update and split again
  as shell words: a command with a space inside one word (the archive
  command, a script) breaks on the second deploy. The scheduler runs its
  script from its environment (`schedulerCommand`), and the archive
  command is set by SQL.
- The pool's runners join one network, so the collector shares
  Postgres's; and the pool takes no read-only root.
- There is no resource for Swarm secrets: passwords travel in service
  environments, readable with `docker service inspect`.
