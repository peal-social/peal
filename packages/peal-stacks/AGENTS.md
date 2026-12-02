# Stacks

Peal's stacks: what runs Peal's own instance, one Nx project per folder,
each with its own guide. Five Alchemy projects, one package per stack or
tool, have replaced the Pulumi project and will replace the Ansible one;
the root [`MIGRATION.md`](../../MIGRATION.md) says what replaces what.
Read the guide of the project a change touches:

- [`app/AGENTS.md`](app/AGENTS.md) (`peal-stacks-app`): the App stack,
  Peal's server on Docker with its Postgres, the cluster's runners and the
  collector that sends its telemetry to Axiom, on a developer's machine or
  on one of Peal's servers.
- [`cli-image/AGENTS.md`](cli-image/AGENTS.md) (`peal-stacks-cli-image`):
  the command line's container image on GHCR, built from each release's
  own executables and pushed by the release workflow, with a state local
  to that run.
- [`account/AGENTS.md`](account/AGENTS.md) (`peal-stacks-account`): what
  Peal's Cloudflare account holds once: the zones, Access policies and
  Email Routing. Applied (stage `peal`, Alchemy profile `peal`): Alchemy's
  state owns what Pulumi made.
- [`environment/AGENTS.md`](environment/AGENTS.md)
  (`peal-stacks-environment`): what each environment, sandbox and
  production, has at Cloudflare: the tunnel, Access applications and R2
  buckets. Applied (stages `sandbox` and `production`, profile `peal`).
- [`github/AGENTS.md`](github/AGENTS.md) (`peal-stacks-github`):
  what Peal's GitHub organisation holds besides the main repository's
  code: the Homebrew tap (`peal-social/homebrew-tap`, with the Scoop
  bucket), its branch rule, and the repository variables the release
  workflow reads. Applied (stage `peal`, profile `peal`). GitHub is a
  stack of its own, not part of the Account stack, which holds what the
  Cloudflare account shares: one provider per stack, as each stack's
  state and credentials follow its provider.
- [`servers/AGENTS.md`](servers/AGENTS.md) (`peal-stacks-servers`): Peal's
  two servers: the sandbox's Hetzner Cloud server, declared with its first
  boot, SSH key and firewall; production's dedicated server, looked up by
  host name, with its tags and reverse DNS, and its system configured over
  SSH from the baseline the sandbox's first boot shares.
- [`uptime/AGENTS.md`](uptime/AGENTS.md) (`peal-stacks-uptime`): the uptime
  monitor and the public status page, on the sandbox's server, watching
  production and the sandbox from outside. Replaces the `uptime` role.
- [`telemetry/AGENTS.md`](telemetry/AGENTS.md) (`peal-stacks-telemetry`):
  what Peal holds at Axiom, per stage: the datasets, the ingest token,
  which the App stage of the same kind reads, the notifiers and the
  monitors. Stages `sandbox` and `production`, profile `peal`, each with
  its own deploy token (`.env.<stage>`, Varlock), on Axiom Cloud's paid plan.
- [`providers/AGENTS.md`](providers/AGENTS.md) (`peal-stacks-providers`):
  Peal's own Alchemy providers for PostHog and Resend, over the
  `@distilled.cloud` SDKs.
- [`pulumi/AGENTS.md`](pulumi/AGENTS.md) (`peal-stacks-pulumi`): frozen.
  The Account and Environment stacks adopted everything it made: never run
  `pulumi up` again, or the two owners undo each other. Its stacks stay
  until the owner retires them.
- [`ansible/AGENTS.md`](ansible/AGENTS.md) (`peal-stacks-ansible`): what
  configured and released production's old server. No step of the move to
  the App stack runs it; it is deleted once the move's rollback window has
  closed (`app/CUTOVER.md`, "After the window"). Change nothing there.

A new stack or tool gets a folder and an Nx project of its own
(`peal-stacks-<name>`), not a subfolder of another project.

Secrets stay on the server that generated them (the root `AGENTS.md`), with
one exception: in a planned move from one of Peal's servers to its
replacement, `/srv/peal/secrets.env` goes from the old server to the new
one, as the restore runbook's "A planned move" says
([`ansible/runbooks/restore-database.md`](ansible/runbooks/restore-database.md#a-planned-move)):
a pipe between two SSH sessions, written on the new server as root with
mode 600, never shown or passed through GitHub, a file on another machine
or a chat, and deleted from the old server once the copy is checked.
The move to the App stack carries one value the same way, EmDash's key,
piped from the SSH session into the owner's Proton Pass vault and given
to the stack from there ([`app/CUTOVER.md`](app/CUTOVER.md)). Nothing
else is ever carried.

The App stack's server stages keep their own secrets in Proton Pass too
(`App stack · <stage>`, `app/scripts/keep-secrets.ts`), and production's
deploy reads every setting from there through Varlock (`app/.env.production`,
`app/scripts/production.sh`): never a copy in a file.

A stack that reads settings from Proton Pass does it through Varlock
(varlock.dev) and its Proton Pass plugin, never `pass-cli run` and a
file of references: a `.env.schema` declares each setting (sensitive by
default), and `.env.<stage>` holds the stage's values, plain or
`protonPass("pass://Peal/<item>/<field>")`, with `ALCHEMY_STAGE` as the
environment flag, which Alchemy reads too. Run a command with `varlock
run --inject vars` (no blob of every value for the processes it starts),
and `--filter` by tag when a command needs only some of them (the App
stack's guide, "The settings' files"). A program that reads its settings
through Effect's `Config` gets it generated from the schema by Varlock's
Effect plugin, as the Telemetry stack does. `.varlock/config.json` at the
repository's root turns Varlock's usage telemetry off.
