# Stacks

Peal's stacks: what runs Peal's own instance, one Nx project per folder,
each with its own guide. Alchemy stacks are being added here, one package
per stack, beside the Pulumi and Ansible projects they will replace; the
root [`MIGRATION.md`](../../MIGRATION.md) says what replaces what. Read the
guide of the project a change touches:

- [`app/AGENTS.md`](app/AGENTS.md) (`peal-stacks-app`): the App stack,
  Peal's server on a Docker swarm with its Postgres, the cluster's runners
  and the telemetry stack.
- [`account/AGENTS.md`](account/AGENTS.md) (`peal-stacks-account`): what
  Peal's Cloudflare account holds once, on Alchemy: the zones, Access
  policies and Email Routing. Not applied yet: Pulumi still owns them.
- [`environment/AGENTS.md`](environment/AGENTS.md)
  (`peal-stacks-environment`): what each environment, sandbox and
  production, has at Cloudflare, on Alchemy: the tunnel, Access
  applications and R2 buckets. Not applied yet: Pulumi still owns them.
- [`pulumi/AGENTS.md`](pulumi/AGENTS.md) (`peal-stacks-pulumi`): what Peal
  keeps at Cloudflare, as code, today.
- [`ansible/AGENTS.md`](ansible/AGENTS.md) (`peal-stacks-ansible`): the
  servers, configured and released with Ansible.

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
Nothing else is ever carried.
