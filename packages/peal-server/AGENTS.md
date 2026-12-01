# peal-server

The server that hosts the sixteen domain models. The layout, the dependency
rule and how to run it are in
[`packages/peal-domain/README.md`](../peal-domain/README.md). A folder of
`src/` with rules of its own has its guide: [`Platforms`](src/Platforms/AGENTS.md),
[`Access`](src/Access/AGENTS.md), [`Analytics`](src/Analytics/AGENTS.md),
[`Billing`](src/Billing/AGENTS.md),
[`Docker`](src/Docker/AGENTS.md), [`Media`](src/Media/AGENTS.md),
[`Outbound`](src/Outbound/AGENTS.md) and [`Webhooks`](src/Webhooks/AGENTS.md).

## Where code goes

- A model's server code lives in `src/<Model>/`: its stores (memory and
  Drizzle), its Drizzle schema, the implementations of its ports, its
  routes. Its tests are `test/<Model>.test.ts` or `test/<Model>/`, its
  store suites `test/stores/`, one suite per port run against both
  implementations.
- `src/PealLive.ts` composes every model (`hostPeal`), `src/Http.ts` serves
  them, `src/Outside.ts` is what they reach outside the server, in memory
  (`outsideInMemory`) or from the settings (`OutsideFromConfig`), and
  `src/Jobs.ts` holds every scheduled job.
- Keep `hostPeal` on concrete types (`PlatformServices`, `Stores`, `Auth`).
  A generic version made `tsc` take 48 CPU-minutes.

## What one model asks of another

- A cross-model call sent by a policy or a port carries a command id made
  from what caused it (`webhook:<eventId>`, a notice's
  `<model>:<fact>:<eventId>`, `follow:<targetId>`, `track:<targetId>`), so a
  delivery run twice sends one command.
- A model hosted before the models it tells gets its port through a slot
  (`announcingSlot` in `src/Announcing.ts`, `attachmentsSlot`,
  `erasureSlot`), filled by `fills` in `PealLive.ts` once every model is
  up. Only a policy's call waits on a slot, never a command's decision.
- A fact a model announces carries ids, codes, instants and amounts. Text,
  names, handles and addresses are read where they are needed, at send
  time.

## Routes

- A route handler reads its services from what is provided where the
  router is served (`clients`, `serving`), never from a Layer provided to
  the route alone: that Layer never reaches the handler.
- A public API handler maps the model's rejections through `answer`
  (`src/Public/Domain.ts`). A rejection an endpoint does not declare is a
  defect, answered 500: declare it in the contract, then regenerate the
  document and the SDK (`bun nx run peal-sdk:generate`).
- A path whose address holds a secret (the digest's unsubscribe link) joins
  `isUntraced` in `src/Telemetry.ts`. No handler annotates a span or a log
  with content, a destination or anything of a visitor.
- `GET /api/health` answers 204 and `GET /api/ready` 204 or 503: the swarm,
  the uptime monitor and Ansible's release check read these statuses.
- A cookie changes something only from a trusted `Origin`, and reads only
  from one when the request names an origin or opens a WebSocket
  (`Authenticator.ts`).
- Staff acting as someone are refused, 403 `IMPERSONATION_REFUSED`, every
  Better Auth route whose effect outlives the impersonation (an OAuth
  client's authorization or consent, a device approval, the account's
  name, address, password, sessions and two-step verification:
  `Auth/Impersonation.ts`), and Peal's own routes that join a workspace or
  bind an application to one (`personOf` in `Auth/Routes.ts`). A new
  route of that kind refuses them too.
- A key, a partner key or an application counts against the public API's
  rate limit on `/api/v1`, on the Domain protocol (each call, its message
  headers included) and on MCP, `/mcp` or `/api/mcp`, alike
  (`Public/ProtocolRateLimit.ts`); a
  browser's session never.
- Anything kept per request is keyed on an id the server draws: a
  client's `x-request-id` is data only (the audit logs, the staff's log,
  the legal journal). A client's address is read from the HTTP request's
  headers `AUTH_IP_HEADERS` names (`ClientAddress.ts`), never from a
  Domain-protocol message, whose address headers `atRpc` drops.

## Fakes and test routes

- The fakes (`PEAL_FAKE_PLATFORM=on`) and the test routes
  (`PEAL_TEST_ROUTES=on`, `SHORT_LINKS_TEST_ROUTES=on`) are for tests, the
  local entry and a developer's stage. A server's stage keeps them off,
  which `test/StageSettings.test.ts` checks.
- A fake whose state a test route reads on the Api while the runners call
  it keeps that state in a `FakeStateStore` (`src/SharedFakeState.ts`):
  memory in one process, a row of `peal_test.fakes` on a developer's stage.
  Never in a module's or a closure's memory, which each process of a
  cluster holds apart.

## Stores and migrations

- A model's tables live in a Postgres schema of its own, declared in
  `src/<Model>/schema.ts` and listed in `drizzle.config.ts`. After a change,
  run `bun nx run peal-server:db:generate` and commit the folder it writes
  in `drizzle/` with `src/Migrations.generated.ts`
  (`test/stores/Migrations.test.ts` fails while they part). No table is
  made any other way, but the fakes' `peal_test.fakes`.
- A setting the runners read joins `optionalSettings` in
  `src/Docker/RunnerSettings.ts` (or the stage's record in
  `src/Docker/Settings.ts`), and the docs' environment variables page in
  both languages.

## Tests

- A test that hosts its own copy of a model beside `pealInMemory()` builds
  the server with `apart(...)` (`test/support.ts`): a Layer is built once
  per build, its sub-layers included, so the two copies would otherwise
  share every piece.
- A Docker command a test or its setup runs has a time limit
  (`test/postgres.setup.ts`, `test/Billing/support.ts`): an engine that
  hangs must not hold the run.
- A test on the shared test database counts only the rows it made: suites
  run at once on one database, and the fakes' rows outlive a run.
