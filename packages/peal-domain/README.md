# Domain models

Peal's 16 contexts modelled with [`@alchemy.run/domain`](https://alchemy.run/domain): `short-links`, `audit-logs`, `access`, `billing`, `social-accounts`, `media`, `publishing`, `inbox`, `analytics`, `ads`, `blogs`, `webhooks`, `notifications`, `legal`, `assistant` and `agent`, plus shared types in `peal-domain-shared` (`Workspace.id`, `SocialAccount.id`, `MediaAsset.id`, `Post.id`, `PostTarget.id`, `User.id`, `Actor`, `Credential`, `CurrentActor`, `Role`, `Grants`, session/audit middlewares, shared rejections and permission guards).

- **Conventions:** Follow Alchemy/Effect conventions (`alchemyPackages` in root `oxfmt.config.ts`, checked by `oxlint.effect.config.ts` / `oxfmt.effect.config.ts`). Use one `<Noun>.<kind>.ts` file per building block, one `<Noun>.id.ts` per ID, keep a command's events and rejections in its command file, and name schemas like their types. Packages export sources by path (`peal-domain-shared/Workspace.id`) and depend on siblings via `workspace:*`.
- **Operational guides:** For hosting, Postgres stores/migrations, Better Auth/OAuth, local dev (`peal-server:dev`), CLI/MCP serving and OTLP telemetry, see [`packages/peal-server/AGENTS.md`](../peal-server/AGENTS.md). For local Docker Swarm and cloud deploys, see [`packages/peal-stacks/app/AGENTS.md`](../peal-stacks/app/AGENTS.md).

## Dependency rule

- A model depends only on `peal-domain-shared`, `@alchemy.run/domain` and `effect` — **never on another model**.
- Cross-model needs are declared as ports in the consuming model (e.g. `LinkStanding`, `Announcements`) and implemented in `peal-server` over the target model's Api.
- `peal-contract` depends only on `peal-domain-shared` and `effect`. Shared constants (page sizes, day ranges, audit surfaces, retention periods) are re-declared in `peal-contract` and verified against models by `peal-server/test/Contract.test.ts`.
- `peal-sdk` has no workspace dependencies; its tests read `peal-contract/out/openapi.json` as a file.
- `peal-ai` depends on `peal-domain-shared` and the models its processes mention (`agent`, `assistant`, `publishing`). **No model imports `peal-ai`**: models declare ports implemented in `peal-server`.
- `peal-mcp` and `peal-cli` depend on `peal-domain-shared` and the models they expose.
- `peal-server` depends on all models, `peal-contract`, `peal-ai`, `peal-mcp`, `peal-cli` and `peal-domain-shared` (plus `peal-sdk` for `test/Sdk.test.ts`). End-to-end tests for CLI, MCP and SDK against the server live in `peal-server/test/{Cli,Mcp,Sdk}.test.ts`.
- `peal-web` depends on `peal-domain-shared`, the models whose member Apis and grants it uses over `/rpc/<api>`, and `peal-contract` value modules — never on `peal-server`.
- `peal-site` and `peal-docs` import only `peal-domain-publishing/Rules/PostText` from domain packages.
- **No stack depends on a model.** `peal-stacks-app` depends on `peal-server` (`src/Docker/`), `peal-stacks-environment`, `peal-stacks-servers` and `peal-stacks-providers`.

## Names & domain vocabulary

- Names are scoped to their model and never repeat the model name (e.g. `Link`, `CreateLink`, `DisableLink`, `LinkNotFound` in `short-links`; `RecordEntry`, `EntryIndex`, `LogDay` in `audit-logs`). Commands use `<Verb><Noun>`. Apis are named by audience: `MemberApi`, `StaffApi`, `InternalApi` (use import aliases like `MemberApi as ShortLinksApi` when combining models in `peal-server`).
- **Account vocabulary:**
  - `SocialAccount` / `SocialAccountId` (`shared/src/SocialAccount.id.ts`, fields `socialAccountId` / `socialAccountIds`): any connected social network, chat or website account. Inside `social-accounts` itself, the aggregate is `Account` (`accountId`), just as `media` uses `Asset` (`assetId`); audit logs target it as `socialAccount`.
  - `Account` (outside `social-accounts`): the Better Auth login account.
  - `Customer`: the billing payer (never "billing account").
  - `AdAccount`: an ad network account.
  - Never use "channel" except for a platform's own channels (Discord, Slack, Telegram, YouTube).
- **Surface naming:** CLI and MCP derive names from declarations (e.g. `peal short-links choose-default`, `short-links_ChooseDefault_send`). Audit entry `action` is `<domain>.<command>` in camelCase (`shortLinks.chooseDefault`), keyed by command so two models may share a command name. Public HTTP routes and schemas live in `peal-contract` (`/api/v1/...`).

## Cross-model communication (`Announcements` & erasure)

- Models never call each other directly. Facts others react to are emitted through a model-local `src/Announcements.ts` port: a `Context.Service` with `announce(fact)` and a tagged `Fact` union.
- **Payload rule:** Facts carry **IDs, codes, instants and amounts only** — never user text, names or addresses. The announcing policy passes the causing event's `<stream>:<seq>` as `eventId`, and stories assert each fact once with it.
- **Server wiring:** `peal-server/src/<Model>/Announcements.ts` implements each port over internal clients: webhooks (`PublishEvent` under `webhook:<eventId>`, decoded with `Told`), notices (`IssueNotice` under `<model>:<fact>:<eventId>`), and inbox/analytics commands (`follow:`, `track:`, `untrack:`, `gone:`).
- **Startup slots:** Models hosted before their consumers receive their port through a slot (`peal-server/src/Announcing.ts`) filled once all models are up. **Policies wait on the slot; commands never do.** `publishing`'s `Webhooks`, `Notices` and `Watching` ports are plain services for the same reason.
- **Erasure:** `access` sagas (`EraseWorkspace`, `ForgetAccount`) call its `Erasure` external system step by step in fixed order; `peal-server/src/Access/ErasureLive.ts` dispatches each model's erasure commands.

## Audit boundary

Every member-facing command is recorded at the domain boundary by the `Audited` middleware (`shared/src/Audit.middleware.ts`, implemented in `peal-server/src/AuditLogs/AuditedLive.ts`), listed **after `Session`**. Because every surface enters through a model's Api, this covers public HTTP, Domain RPC (web/CLI) and MCP uniformly.

- **Recorded:** `action` (`<domain>.<command>`), `actor` (`user` or `apiKey`), `targets` (inferred from input field names: `workspaceId` → `workspace`, `postId` → `post`, `code` → `link`), `result` (`success` | `failure`) with `reason` (rejection tag or `null`), request ID, timestamp, and `surface` (`api` | `rpc` | `mcp`).
- **Surface header:** Server entry routes set and **overwrite** the surface header so callers cannot spoof it.
- **Not recorded:** reads, audit recording itself, requests refused before reaching the domain (e.g. decode failures), and staff commands (which go to staff's own audit log).

## Replies & surfaces

- **Replies:** Commands sent by people or agents declare a `reply` computed by the aggregate from post-event state and returned in the receipt, so callers never reconstruct results from inputs. Fire-and-forget internal commands (`RecordClick`, `RecordEntry`) declare no reply.
- **Public HTTP API:** Hand-shaped in `peal-contract` (`/api/v1`, `Peal-Workspace` header); handlers in `peal-server/src/Public/` call member Apis in-process and map to contract schemas. `peal-sdk` is generated from its OpenAPI document.
- **MCP & CLI:** Built with `toMcp` / `toCli` using explicit `expose` lists in `peal-mcp/src/PealMcp.ts` and `peal-cli/src/Peal.ts`. Neither exposes staff, internal or `agent` Apis.
- **Web app & staff:** `peal-web` calls member Apis over Domain RPC at `/rpc/<api>` (and live workspace views at `/rpc/<api>/w/<workspace>`). Staff Apis are served via `toHttpApi` under `/staff/<model>`. No `-internal` Api is served externally.

## Proofs

Beside stories, critical invariants can be exhaustively proved with `@alchemy.run/domain`'s `Prove` in `test/*.prove.test.ts`, over a small `test/*.ledger.ts` when the full aggregate is too large (currently `ads/test/Ceiling.prove.test.ts`, `publishing/test/Journal.prove.test.ts`, `billing/test/Period.prove.test.ts`).

- Slow proofs are gated behind `PEAL_PROVE_SLOW=1` (run nightly in CI; run manually from the model folder):
  ```sh
  PEAL_PROVE_SLOW=1 bunx vitest run test/Period.prove.test.ts
  ```
- Rules the prover cannot decide rest on stories and property tests (e.g. `publishing/test/CallJournal.prop.test.ts`); document this beside the rule.

## Typecheck, test & regenerate

Run across all domain and core packages from the repo root:

```sh
NX_PARALLEL=2 bun nx run-many -t typecheck,test -p 'peal-domain-*' 'peal-stacks-*' peal-contract peal-sdk peal-ai peal-mcp peal-cli peal-server
```

After changing contracts, Apis, MCP tools or CLI commands, regenerate all derived artifacts in one shot:

```sh
bun nx run-many -t generate -p peal-contract,peal-sdk,peal-mcp,peal-cli
```

This writes `peal-contract/out/openapi.json`, `peal-sdk/src/generated/` + `types/`, `peal-mcp/out/tools.json` and `peal-cli/out/help.txt`. Package tests fail while any generated file is stale.
