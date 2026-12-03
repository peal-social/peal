# peal-server

The server hosting the sixteen domain models (layout, dependency rule and run
instructions: [`packages/peal-domain/README.md`](../peal-domain/README.md)).
Subfolders with rules of their own: [`Access`](src/Access/AGENTS.md),
[`Billing`](src/Billing/AGENTS.md), [`Docker`](src/Docker/AGENTS.md),
[`Media`](src/Media/AGENTS.md), [`Platforms`](src/Platforms/AGENTS.md) and
[`Webhooks`](src/Webhooks/AGENTS.md).

## Composition and cross-model calls

- Keep `hostPeal` (`src/PealLive.ts`) on concrete types (`PlatformServices`,
  `Stores`, `Auth`). A generic version made `tsc` take 48 CPU-minutes.
- Cross-model commands from policies or ports carry deterministic command ids
  from their cause (`webhook:<eventId>`, `<model>:<fact>:<eventId>`,
  `follow:<targetId>`, `track:<targetId>`) so redelivery sends one command.
- Models hosted before their targets receive ports through slots
  (`announcingSlot` in `src/Announcing.ts`, `attachmentsSlot`, `erasureSlot`),
  filled by `fills` in `PealLive.ts` once every model is up. Only policies wait
  on a slot, never a command's decision.
- Announced facts carry ids, codes, instants and amounts only. Text, names,
  handles and addresses are read where needed, at send time.

## Routes

- Route handlers read services from what is provided where the router is served
  (`clients`, `serving`), never from a `Layer` provided to the route alone
  (that `Layer` never reaches the handler).
- Public API handlers map model rejections through `answer`
  (`src/Public/Domain.ts`). An undeclared rejection is a defect answered 500:
  declare it in the contract and regenerate the SDK.
- Any path whose URL holds a secret (e.g. digest unsubscribe) joins
  `isUntraced` in `src/Telemetry.ts`. Never annotate spans or logs with
  content, destinations or visitor data.
- `GET /api/health` answers 204 and `GET /api/ready` 204 or 503 (read by Swarm
  and uptime monitoring).
- Cookie auth mutates only from a trusted `Origin`, and reads only from one
  when the request names an origin or opens a WebSocket (`Authenticator.ts`).
- Impersonating staff receive `403 IMPERSONATION_REFUSED` on every Better Auth
  route whose effect outlives impersonation (OAuth consent/auth, device
  approval, account name/email/password/sessions/2FA: `Auth/Impersonation.ts`)
  and on routes that join a workspace or bind an app (`personOf` in
  `Auth/Routes.ts`). Enforce this on any new route of that kind.
- API keys, partner keys and apps share the public API rate limit across
  `/api/v1`, the Domain protocol (each call, message headers included) and MCP
  (`/mcp`, `/api/mcp`) via `Public/ProtocolRateLimit.ts`; browser sessions
  never do.
- Key per-request state on a server-drawn id; client `x-request-id` is data
  only (audit/staff/legal logs). Read client IPs only from HTTP headers named
  by `AUTH_IP_HEADERS` (`ClientAddress.ts`), never from Domain-protocol
  messages (`atRpc` drops address headers).

## Analytics and outbound HTTP

- Analytics (`src/Analytics/`): `savePost` and `saveSocialAccount` update only
  rows the model's ledger already wrote—never upsert missing rows, so erased or
  untracked items keep nothing. Deadline policies must wait for the ledger
  before arming the first refresh (`test/Analytics.test.ts`).
- Billed platform reads (X) are claimed before the call via `UsageLive.ts` and
  `ReadClaims.ts` (billing meter when billed, `X_ANALYTICS_DAILY_READS`
  otherwise) and released only while held; repeat claims the same day return
  `fresh: false` without double-counting.
- Outbound (`src/Outbound/`): every request to a user-chosen host (webhooks,
  Mastodon instances, feeds, sites) goes through `PublicHttp`, never
  `FetchHttpClient` or an SDK's default client. `OutboundGuard.ts` enforces
  HTTPS, resolves once and refuses non-public or server-own IPs (except
  `PEAL_OUTBOUND_ALLOWED_HOSTS`); `Transport.ts` pins the checked IP while
  preserving the hostname for TLS and `Host` (`test/OutboundTls.test.ts`).
- Stream large outbound uploads via `StreamedBody` (`Transport.ts`: length plus
  sequential chunks), never buffering whole bodies in memory; a failed chunk or
  length mismatch aborts the request. Refusals surface as `OutboundRefused`
  with `reason`; never log or span bodies or URL queries.
- `receiver.fake.invalid` (`FakeReceivers.ts`, backed by `FakeStateStore`)
  exists only in memory and on developer stages; server stages use
  `NoFakeReceivers`.

## Fakes, stores and tests

- Fakes (`PEAL_FAKE_PLATFORM=on`) and test routes (`PEAL_TEST_ROUTES=on`,
  `SHORT_LINKS_TEST_ROUTES=on`) stay off on server stages
  (`test/StageSettings.test.ts`). Any fake state shared between the Api and
  runners lives in a `FakeStateStore` (`src/SharedFakeState.ts`: memory in one
  process, `peal_test.fakes` on developer stages), never module/closure state.
- Each model's tables live in its own Postgres schema in
  `src/<Model>/schema.ts`, listed in `drizzle.config.ts`. After schema changes,
  run `bun nx run peal-server:db:generate` and commit `drizzle/` with
  `src/Migrations.generated.ts` (`test/stores/Migrations.test.ts`). No tables
  are created any other way except `peal_test.fakes`.
- Tests hosting a second copy of a model beside `pealInMemory()` must build the
  server with `apart(...)` (`test/support.ts`) so sub-layers are not shared.
- Every Docker command run by tests or setup must carry a timeout
  (`test/postgres.setup.ts`, `test/Billing/support.ts`).
