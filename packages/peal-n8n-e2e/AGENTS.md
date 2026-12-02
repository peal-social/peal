# peal-n8n-e2e

The n8n node (`packages/peal-n8n`) in a real n8n, against the server's
local entry. A private project of its own, so the published node's
package.json names only the node's toolchain: what the run needs (the
domain models' clients, `@alchemy.run/domain`, Effect and
`@distilled.cloud/n8n`) are this package's devDependencies.

## The run

`bun nx run peal-n8n-e2e:e2e` (`src/run.ts`, after `peal-n8n:build`) packs
the node, starts `n8nio/n8n` (pinned by the digest of its index, the
release `n8n-workflow` and `@n8n/node-cli` follow) in Docker with the
package installed in its community nodes folder, sets up its owner and an
API key through n8n's REST, starts the server's local entry (every model
in memory, the fake platforms) and makes a member, a workspace, a social
account and an API key there. Then, with `@distilled.cloud/n8n` (Effect's
SDK for n8n's Public API), it creates the Peal credential and a workflow a
webhook starts (list the social accounts, draft a post to them),
publishes it, calls the webhook and reads the execution's data, and checks
the draft through `GET /api/v1/posts?status=draft`. Every credential is
synthetic. It removes the container, the volume and the server, failed or
not.

It is never part of `bun run test`. CI runs it (the `n8n` job) when Nx
finds this project affected: it names `peal-n8n` and `peal-server` as
implicit dependencies, and `peal-n8n` names the contract.

The run covers the Peal node only. Peal delivers webhooks only to public
HTTPS addresses on port 443 (`InvalidWebhookUrl` refuses `http://` when the
trigger creates its endpoint), which a container on the runner is not: the
trigger is covered by peal-n8n's lifecycle and signature tests, and the
server's signed delivery by `packages/peal-server/test/PublicWebhooks.test.ts`.

## The SDK it waits for

`@distilled.cloud/n8n` comes from distilled's registry, pinned by commit
like every distilled package. Until the pinned commit serves it, the run
says so and skips, and lint and typecheck leave `src/` out
(`scripts/sdk.ts`, which `oxlint.config.ts`, `scripts/typecheck-run.ts` and
`src/run.ts` read). `scripts/upstream-builds.ts` lists it in
`awaitedPackages`, and adds it to this package.json once the registry
serves it; never pin a pull request's build.
