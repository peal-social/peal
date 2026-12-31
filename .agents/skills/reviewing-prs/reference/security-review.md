# Security Review Reference

Load this before Step 10. Every confirmed or plausible security issue is
**blocking** (`needs-changes` + `requires-more`) on ALL PRs, including
maintainer PRs.

## Core Heuristic: Trace Tainted Input to a Dangerous Sink

Do not grep for scary keywords alone — trace data flow across trust boundaries:

1. **Identify sources** touched by the diff: HTTP request bodies, path/query
   params, headers, cookies, uploaded filenames/MIME/bytes, OAuth callbacks,
   webhook payloads, MCP tool arguments, external social/ad API responses,
   capability tokens (`/review/:token`, `/connect/:token`), and DB fields
   originally populated from any of these.
2. **Identify sinks**: command dispatch & authorization checks, SSRF-sensitive
   outbound HTTP calls, R2/S3 object storage keys & filesystem paths,
   `@effect/sql-pg` SQL queries, HTML/email/Astro `<script>` output,
   `TokenVault` crypto & webhook HMAC verification, OTLP telemetry spans & logs,
   PostHog session replay DOM, and shell/child-process calls.
3. **Inspect what sits between source and sink:** Schema validation, actor/
   role/scope enforcement, URL/host validation, key normalization, parameterized
   bindings, HTML/JSON escaping, or redaction. If tainted data reaches a sink
   unchecked, that is a `[Security]` finding.

If you cannot tell from the diff whether a variable is tainted, read its
callers and schema definition.

## Highest-Value Red Flag: A Diff That WIDENS User Input Reaching a Sink

The most commonly missed security regressions remove an implicit protection:

- Routing more of a tainted input into a path, R2/S3 key, URL, or SQL clause
  (e.g., switching from `path.basename(filename)` to prepending a caller-supplied
  directory segment containing `..` or leading `/`).
- Dropping a `PublicHttp` wrapper, `escapeHtml`, `plainMailText`,
  `requireInteractiveHumanOwner`, allow-list check, length cap, or
  `encodeURIComponent`.
- Loosening a `Schema` regex/refinement, adding an overly broad wildcard scope,
  or exposing a previously internal command in `pealHttpExpose` /
  `pealRpcExpose` / `pealCliExpose` / `pealMcpExpose`
  (`packages/domain/src/Apis.api.ts`).
- Making a previously server-derived value (`workspaceId`, `userId`,
  `entitlements`, redirect origin) caller-supplied.

Whenever a diff widens input into a sensitive sink, ask: _"What is the worst
string or actor an attacker can supply here, and where does it land?"_

## Peal Security Checklist (Step 10)

### 1. Auth, RBAC, Actor Separation & Tenant Isolation

Read `packages/domain/src/shared/Actor.ts`,
`packages/domain/src/shared/Authorization.ts`,
`packages/server/src/runtime/CommandGuard.ts`, and
`packages/server/src/auth/AuthService.ts`:

- **Workspace isolation:** every workspace-scoped command, view, REST handler,
  and DB query MUST authorize against the `CurrentActor`'s bound `workspaceId`
  (never trusting a request `workspaceId` without verifying membership via
  `requireWorkspaceAccess` / `requireHumanOwner` / `requireInteractiveHumanOwner`).
- **Actor / credential separation (`Session` vs `ApiKey` vs `OAuthMcp` vs
  `Visitor` vs `System`):**
  - **Human-only commands (canonical rule):** any command whose `decide` calls
    `requireHumanOwner`, `requireInteractiveHumanOwner`, or
    `requireHumanWorkspaceAccess` MUST refuse `ApiKey` and `OAuthMcp` callers
    with `HumanSessionRequired` and MUST NEVER be in `pealMcpExpose`
    (`requireHumanOwner` and `requireHumanWorkspaceAccess` admit `System` by
    design; `requireInteractiveHumanOwner` refuses it with `Forbidden`)
    (`packages/domain/src/Apis.api.ts`) — for example `ApproveAdChange`,
    `RejectAdChange`, `RollbackAdChange`, `ConfigureAdAccountWrites`,
    `CancelSubscription`, `RemovePaymentMethod`, `EraseWorkspace`,
    `IssueApiKey`, and `RegisterWebhookEndpoint`.
  - **Paid ad spend approvals** (`ApproveAdChange`, `RollbackAdChange`) MUST
    require `requireInteractiveHumanOwner` (rejects `System` too, guaranteeing
    a real human owner `userId`).
  - **YouTube & TikTok Direct Post human-approval gate:** enforced in
    `packages/domain/src/publishing/Post.aggregate.ts`
    (`requiresHumanApprovalForTargets`, covering both YouTube and TikTok Direct
    Post where `deliveryMode !== "draftInbox"`): `SchedulePost` and
    `StartPostPublishing` MUST refuse YouTube and TikTok Direct Post targets
    with `HumanSessionRequired` for `ApiKey`, `OAuthMcp`, and `System` callers
    unless `approvedByHuman` is set or an interactive `Session` approves
    (`ReviewPost`). Note that `PostStatus`
    (`packages/domain/src/publishing/Post.command.ts`) has no `PendingApproval`
    literal, and `packages/server/src/http/PublicRestHandlers.ts` only emits a
    `YOUTUBE_HUMAN_APPROVAL_REQUIRED` validation warning — verify enforcement in
    `Post.aggregate.ts`.
  - **Internal headers:** `INTERNAL_DOMAIN_SYNC_HEADER` is stripped from
    untrusted requests in `packages/server/src/mcp/PealMcpServer.ts` (while
    `packages/server/src/http/PealHttpServer.ts` generates its own sync ID), and
    `x-peal-internal-system-token` is verified in constant time
    (`timingSafeEqualString`) against `processSystemSecret` in
    `packages/server/src/auth/AuthService.ts`. Flag any change that trusts an
    `x-peal-internal-*` header without those mechanisms.
  - **Partner/OAuth/MCP scopes:** verify new endpoints/tools check the exact
    `ApiScope` (`workspace:read`, `workspace:write`, `workspace:publish`,
    `ads:read`, `ads:propose`) and `roleHasCapability`.

### 2. SSRF Protection (`PublicHttp`)

- All server-side outbound HTTP requests outside
  `packages/server/src/outbound/**` MUST route through `PublicHttp`
  (`packages/server/src/outbound/PublicHttp.ts`) and `validateOutboundUrl`
  (blocks private/loopback/link-local/metadata IPs, DNS rebinding, unsafe
  schemes, and redirect-to-private hops).
- Never allow raw `FetchHttpClient` or `globalThis.fetch` on user-supplied
  webhook URLs, media import URLs, OAuth metadata URLs, or callback URLs.
- Check redirect handling: validating only the initial URL while following
  unvalidated `302` redirects is an SSRF bypass.

### 3. Object-Storage (R2/S3) Key Traversal & Filesystem Path Traversal

- Applies to **both** filesystem paths
  (`packages/server/src/http/StaticAppSpaRoutes.ts`, `packages/server/src/backup/`)
  AND R2/S3 object keys (`packages/server/src/media/MediaStorage.ts`,
  `packages/server/src/backup/BackupStore.ts`), cache keys, and URL paths (note:
  `LocalMedia.ts` is an in-memory `Map`, not filesystem storage).
- Cloud object stores treat keys as opaque strings — prepending
  `${workspaceId}/` does NOT stop `../other-workspace/asset.png`, leading `/`,
  or encoded `%2e%2e` / `%2f` from escaping tenant prefixes or overwriting
  another workspace's media.
- Preserve existing object-key guards `isSafeMediaObjectKey` and
  `validateMediaObjectKey` (`packages/server/src/media/MediaStorage.ts`),
  require server-generated IDs (`MediaAssetId`) or strict allow-listed
  normalized segments before building keys/paths, and verify containment after
  resolution.

### 4. Database Injection & Query Safety

- Drizzle is used only for table definitions in `packages/server/src/db/schema.ts`;
  server queries (`packages/server/src/db/OperationalStorePostgres.ts`,
  `packages/server/src/db/PlatformStore.ts`) use `@effect/sql-pg` `sql` tagged
  templates exclusively.
- Flag any `sql.literal(...)` or `sql.unsafe(...)` containing tainted input.
  Plain `${value}` interpolation inside a `@effect/sql-pg` `sql` tagged template
  IS a bound parameter (safe — do not false-positive on it).
- Dynamic sort columns, filter keys, or cursor payloads (`pageCursor`) MUST be
  decoded through strict `Schema` allow-lists — never passed into
  `sql.literal(...)` / `sql.unsafe(...)` or unvalidated filter maps.
- Check row-level workspace predicates on every `SELECT`/`UPDATE`/`DELETE` in
  `OperationalStorePostgres.ts` and `PlatformStore.ts` so one workspace cannot
  read or mutate another workspace's rows by guessing an ID.

### 5. Output Encoding, XSS, Email Safety & Prototype Pollution

- **Zero raw HTML injection:** `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
  `document.write`, `dangerouslySetInnerHTML` are banned in
  `packages/{app,ui,site,emails}/src`.
- **Email HTML & header safety (`packages/emails/src/escape.ts`):** every
  user- or platform-sourced string in HTML emails MUST pass through
  `escapeHtml` / `safeHttpUrl` / `plainMailText`, and email subjects/headers
  MUST pass through `sanitizeEmailHeader` (preventing CR/LF header injection
  and phishing links).
- **Astro `<script>` & inline JSON (`packages/site`):** never interpolate raw
  `JSON.stringify(data)` into inline `<script>` or HTML without escaping `<`,
  `>`, `&`, U+2028, U+2029 (otherwise `</script>` causes XSS).
- **Prototype pollution:** guard `__proto__`, `constructor`, and `prototype`
  keys whenever merging or indexing parsed JSON/object records with untrusted
  keys; decode untrusted JSON via `Schema.fromJsonString(...)` rather than raw
  `JSON.parse` + spread.
- **Security headers:** preserve `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
  and `Cache-Control: no-cache` on SPA responses (verified in `ci.yml`).

### 6. Cryptography, Webhooks, OAuth & `TokenVault`

- **Webhook HMAC verification:** verify constant-time signature comparison,
  timestamp replay window, and raw-body verification in
  `packages/sdk/fern/custom/typescript/webhooks.ts`,
  `packages/sdk/fern/custom/python/webhooks_custom.py`, and
  `packages/server/src/billing/StripeWebhook.ts`.
- **Webhook secret redaction:** `CommandGuard.ts` MUST redact plaintext
  signing secrets before domain persistence (`REDACTED_WEBHOOK_SECRET_PREFIX`);
  plaintext secrets belong only encrypted in `peal_webhook_endpoints`.
- **OAuth & Better Auth (`packages/server/src/auth/`, `packages/server/src/http/OAuthConnectRoutes.ts`):**
  verify CSRF `state` binding, PKCE `code_verifier`, strict redirect URI
  allow-listing (no open redirects), and SAML size/entity limits
  (`packages/server/src/auth/SamlResponseLimits.ts`).
- **`TokenVault` (`packages/server/src/auth/TokenVault.ts`):** preserve
  canonical base64 validation (`buf.toString("base64") !== encoded`), AES-256-GCM
  authenticated encryption, workspace/platform ownership checks on decrypted
  tokens, and `Redacted` wrappers so decrypted tokens never escape into logs or
  errors.

### 7. Observability, Privacy & GDPR Erasure

- **OTLP redaction (`packages/server/src/telemetry/Observability.ts`):**
  `makeRedactingOtlpHttpClient` MUST scrub sensitive keys (tokens, cookies,
  passwords, emails, IPs, JWTs, PEMs, review/OAuth codes) across logs, metrics,
  traces, AND **span events**. Flag any new telemetry exporter or logger that
  bypasses this redacting client or logs raw `Redacted.value(...)`.
- **PostHog session replay masking (`packages/app/src/telemetry/PostHogClient.ts`):**
  preserve rrweb input/text/sensitive-region masking verified by
  `packages/e2e/test/replay-masking.browser.ts`. Never unmask auth forms, API
  keys, webhook secrets, billing fields, or user-authored post/ad content.
- **GDPR erasure isolation:** erasing one workspace MUST remove/scrub its
  tokens, secrets, media, operational rows, and cached domain objects without
  touching any other workspace
  (`packages/e2e/test/workspace-erasure-isolation.test.ts`).
- **Developer log redaction:** keep `packages/server/src/db/DeveloperLogRedaction.ts`
  intact; never return stack traces, SQL errors, or secrets in API responses.

### 8. Supply Chain & CI Security

- Exact version pins only (no `^`/`~`), 3-day cooldown (`bunfig.toml`),
  `pkg-distilled-cloud` / `registry.npmjs.org` registry integrity,
  `dependency-review-action` license deny-list, no suspicious lifecycle scripts,
  and `bun.lock` consistency.
- GitHub Actions SHA pinning, minimal `permissions:`, no untrusted `${{ github.event.pull_request.title/body }}`
  shell interpolation in `run:` blocks (`zizmor` + `actionlint`).

## Severity & Phrasing

- Every confirmed or plausible security finding is **blocking**
  (`needs-changes` + `requires-more`).
- Use `close-malicious` ONLY for deliberate attacks (backdoors, secret
  exfiltration, typosquats, intentional CI injection), never for good-faith
  implementation bugs.
- Format: `[Security]` + vulnerability class + concrete attack scenario +
  exact `Fix:`.

## Common Mistakes

- [ ] Missing a human-only command exposed in `pealMcpExpose` or lacking `requireInteractiveHumanOwner`
- [ ] Allowing `ApiKey`/`OAuthMcp`/`System` callers to schedule or publish YouTube or TikTok Direct Post targets without `approvedByHuman` / interactive `Session` approval (`Post.aggregate.ts`)
- [ ] False-positiving on bound `${value}` parameters inside `@effect/sql-pg` `sql` templates, or missing tainted `sql.literal(...)` / `sql.unsafe(...)`
- [ ] Treating path traversal as filesystem-only and overlooking R2/S3 keys (`isSafeMediaObjectKey` / `validateMediaObjectKey` in `MediaStorage.ts`, `BackupStore.ts`) or SPA/backup filesystem paths (`StaticAppSpaRoutes.ts`, `packages/server/src/backup/`)
- [ ] Allowing raw `FetchHttpClient` or unvalidated redirects to bypass `PublicHttp` SSRF checks
- [ ] Missing telemetry/log leaks where a new span event or error message bypasses `Observability.ts` redaction
- [ ] Ignoring PostHog replay masking regressions on new forms or secret displays
- [ ] Assuming a workspace ID passed in a request body proves the caller belongs to that workspace
