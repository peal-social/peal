# Code Analysis (Pass, Performance, Bugs & Verification Filter)

Steps 9c, 11, 12, and 12b: how to walk changed files systematically, catch
Peal-specific performance regressions and bugs, and apply the 5-point
verification filter before emitting any finding. Security (Step 10) lives in
[security-review.md](security-review.md).

## Step 9c — Per-File & Cross-File Analysis Pass (ALL PRs)

Run security, performance, and bug checks in one disciplined pass — not three
shallow skims:

1. **Order changed non-test files by risk:**
   1. Auth, authorization, `CommandGuard`, MCP exposure, and billing/webhooks
   2. Domain aggregates, commands, rewrites, compactions, and `Apis.api.ts`
   3. HTTP routes (`PublicRestHandlers.ts`, `OAuthConnectRoutes.ts`,
      `PealHttpServer.ts`), `PublicHttp`, and `TokenVault`
   4. Database stores (`OperationalStorePostgres.ts`, `PlatformStore.ts`,
      `schema.ts`), `PostgresClusterRuntime.ts`, and workers
   5. Social & Ad platform adapters (`packages/server/src/adapters/**`)
   6. Effect UI app & components (`packages/app`, `packages/ui`, `packages/emails`)
   7. Stacks, Docker, CI workflows, CLI, docs/site, utilities
2. **Read the PR's full version of each file** alongside its diff hunks. Never
   reason from a 3-line hunk alone or from the base branch copy of a modified
   file.
3. **Trace callers and dependencies** outside the diff with grep/file reads
   (reading the PR version if that caller was also modified).
4. **Collect candidate findings** on added (`+`) lines with exact `path:line`.
5. **Cross-file pass (after all individual files):** most high-impact bugs live
   between files:
   - **Bypass paths:** for every new guard, scope check, spend ceiling, or
     approval gate, grep for every other entrypoint (HTTP REST, Domain RPC,
     MCP tool, CLI command, worker, OAuth callback) performing the same action
     and confirm none bypasses it.
   - **Check-then-act races:** reading an aggregate/view/table count or balance
     and writing in a separate step without an aggregate decision boundary,
     Postgres transaction, or `AdvisoryLock`
     (`packages/server/src/auth/AdvisoryLock.ts`), allowing concurrent requests
     to both pass (e.g., spend ceilings, seat/account limits, double publish).
   - **Contract & schema evolution:** new optional/required fields, renamed
     tags, updated projections, or config defaults — grep every consumer
     (server, app, CLI, SDK, docs generator, Z3 proofs, Tear models) and verify
     handling of old persisted snapshots and empty/missing values.
   - **Cache & erasure coherence:** cached domain objects or views invalidated
     in one path but missed on rewrite, compaction, disconnect, or GDPR erasure.
   - **Memory vs Postgres parity:** changes to `OperationalStorePostgres.ts`
     must match `OperationalStoreMemory.ts` (and `PlatformStore.ts` / DDL) so
     unit/Tear suites and production Postgres do not diverge.
6. **Verify every candidate through Step 12b** before adding it to
   `blocking_points`.

On very large PRs, review riskiest files first until every non-test,
non-generated file is covered. If anything remains unreviewed, list it
explicitly under `**Not reviewed:**` in `summary`.

## Step 11 — Performance Analysis (ALL PRs)

> **CRITICAL:** Only flag issues that plausibly cause measurable production
> degradation. Read the full file first. Only flag added (`+`) lines.

Check for:

- **Postgres N+1 queries:** calling `OperationalStore`, `PlatformStore`, or
  `@effect/sql-pg` queries inside a loop over posts, accounts, campaigns, or
  webhooks instead of batching with `sql.in(...)` / joins.
- **Unbounded queries & missing pagination:** list endpoints or worker sweeps
  querying entire workspace/global tables without `LIMIT` / `pageCursor`
  (`packages/shared/src/PageCursor.ts`).
- **`PostgresClusterRuntime` retention scans:** re-enabling `{ retention: true }`
  or reintroducing per-write KV `aged:*` scans in
  `packages/server/src/runtime/PostgresClusterRuntime.ts` (must keep
  `{ retention: false }` with Postgres `at` timestamps).
- **Missing database indexes:** new `WHERE` / `ORDER BY` predicates on hot
  tables in `packages/server/src/db/schema.ts` / `OperationalStoreDdl.ts` /
  `PlatformStoreDdl.ts` lacking supporting indexes.
- **Unbounded Effect concurrency:** `Effect.forEach(..., { concurrency: "unbounded" })`
  over workspace items, external API calls, or Postgres queries where a bounded
  concurrency limit is needed to avoid exhausting DB pools or tripping platform
  rate limits.
- **Memory & payload bloat:** buffering entire media uploads/downloads into
  memory instead of streaming, or returning full raw payloads on list views.
- **Effect UI render churn:** recreating subscriptions/queries on every model
  update or doing quadratic filtering inside hot view loops.

Quantify the cost in the first line of every `[Performance]` blocking point
(e.g., `"issues one Postgres query per post in a workspace list"`). Blocking:
N+1, unbounded queries, pool/memory exhaustion, re-enabling retention KV scans.
Non-blocking micro-optimizations go in `Suggestions (non-blocking)`.

## Step 12 — Bug Detection (ALL PRs)

> **CRITICAL:** Any confirmed or strongly suspected bug on an added line is
> blocking (`needs-changes` + `requires-more`). Do NOT flag style nits here.

### General Correctness

- Logic errors (off-by-one, inverted conditions, wrong operator precedence).
- Unhandled `Option.None`, empty arrays, `0` vs `null`/`undefined` coercion
  (never turn missing analytics `null` into `0` — see `formatMcpCompactAnalytics`
  in `packages/server/src/mcp/PealMcpServer.ts`).
- Race conditions, missing `Effect.ensuring` / scoped cleanup, swallowed errors,
  or non-idempotent retries in workers and webhook handlers.
- Wrong HTTP status codes or error tags.

### Peal-Specific Bug Patterns

- **Money & currency math:**
  - All monetary amounts (SaaS USD pricing and connected Ad Account budgets/
    spend ceilings in native ISO-4217 currency) MUST use integer minor units —
    flag floating-point arithmetic (`dollars * 100` without safe integer
    handling, float accumulation, rounding drift) or cross-currency mixing
    (assuming USD for an Ad Account's native currency).
  - Never blend organic analytics and paid ad analytics metrics
    (`strictSeparationInvariant: "organic_and_paid_never_blended"`).
- **TikTok HTTP 200 error bodies:**
  - `packages/server/src/adapters/ads/TikTokAdsAdapter.ts` (Marketing API v1.3)
    returns HTTP `200 OK` with a numeric `code` field where only `code === 0`
    is success.
  - `packages/server/src/adapters/social/TikTokAdapter.ts` (Open API v2)
    returns HTTP `200 OK` with `error.code` strings (`"ok"` on success).
    Flag any TikTok adapter code that treats HTTP 200 as success without checking
    the body error code.
- **Domain persistence & lifecycle:**
  - Adding a required (non-`Schema.optionalKey`) field to persisted aggregate
    state breaks decoding of existing Postgres rows.
  - Issuing direct SQL `DELETE` on individual domain aggregate rows instead of
    `Domain.Rewrite` + `Domain.Compaction`, or bumping `WorkspaceAnalytics`
    past `version: 1` unintentionally.
  - Forgetting cache invalidation in `PostgresClusterRuntime.ts` after erasure
    or rewrite.
- **Worker supervision, leases & retries:**
  - Under `packages/server/src/workers/WorkerSupervisor.ts`, check that worker
    loops preserve cycle error isolation, metrics, wake-ups, and clean scope
    shutdown.
  - Check lease acquisition/renewal and bounded retry/backoff logic in the
    individual workers (`PostDispatchWorker.ts`, `WebhookDeliveryWorker.ts`,
    `LiveVerificationWorker.ts`, `ErasureWorker.ts`, `TokenHealthWorker.ts`),
    `packages/server/src/workers/JobSlots.ts`, and
    `packages/server/src/db/OperationalStorePostgres.ts` /
    `packages/server/src/db/OperationalStoreMemory.ts`.
- **Effect UI rendering & interaction bugs:**
  - Rendering an empty state, `0`, plan notice, or permission error while data
    is still loading or failed — check `SectionStatus` (`sectionStatus`,
    `restrictedSectionStatus`, `isPlanKnown` in
    `packages/app/src/state/WorkspaceSections.ts`) and `sectionNotice`
    (`packages/app/src/app/views/SectionNotice.ts`) in `@peal/app`, and
    `AsyncResult.match` for views reading an Effect UI query.
  - Returning `null` from `Html.component` instead of `h.text("")`.
  - Using unstable keys (serialized View fields, array index on reorderable
    lists, or editable field values) that reset focus/DOM state mid-typing.
  - Adding no-op `.on("click")` handlers on children that swallow/interfere
    with parent click handling.
- **Test quality & mutation survival (`[Tests]`):**
  - **No pure change-detector tests:** reject tests asserting literal Tailwind
    class strings outside `packages/ui/src/tokens/`, engine-specific
    `Intl`/ICU formatting strings, static re-export identity, or full HTML/DOM
    snapshots.
  - **Assert exact error tags:** in Effect tests, assert the exact failure
    `_tag` (e.g., `HumanSessionRequired`, `Forbidden`, `TokenVaultError`)
    rather than generic `Exit.isFailure(exit)` (which survives wrong-error
    mutants in `bun run mutate:diff`).
  - **Every new test must justify its existence:** ask what production code
    change would break this test while every cheaper existing test still passes.
  - **Never delete critical tests:** flag any deleted/skipped authorization,
    privacy, migration, or concurrency (`*.tear.ts`, `*.prove.test.ts`) test.

## Step 12b — 5-Point Finding Verification Filter (ALL PRs)

Before ANY candidate from Steps 9-12 enters `blocking_points`, verify **all
five**:

1. **On an added line:** confirm the exact `+` line and its line number in the
   PR's head version of the file. Not on an added line -> drop it.
2. **Concrete failure scenario:** state the exact input/state/actor and the
   wrong result, crash, exploit, or measurable cost. Cannot name one -> drop it
   (or ask a crisp blocking question if a real risk cannot be ruled out).
3. **Not already handled:** inspect upstream `Schema` validation,
   `CommandGuard.ts`, `Authorization.ts`, `PublicHttp.ts`, DB constraints, and
   caller guards that may already prevent it.
4. **Not already fixed elsewhere in the diff:** check the rest of the PR before
   asking for a fix the PR already includes.
5. **Not a duplicate:** merge multiple symptoms of one root cause into a single
   blocking point anchored on the causal line (naming secondary `path:line`
   locations in the body).

Only findings passing all five reach `blocking_points`.

## Common Mistakes

- [ ] Reporting a finding that failed one of Step 12b's 5 checks
- [ ] Reading a modified file from the base checkout instead of the PR head
- [ ] Checking a new guard only in the edited file without grepping for sibling HTTP/MCP/CLI/worker bypass paths
- [ ] Missing `OperationalStoreMemory.ts` vs `OperationalStorePostgres.ts` divergence
- [ ] Missing floating-point money math or assuming USD for connected Ad Accounts
- [ ] Missing Effect UI loading-as-empty fallbacks, `null` component returns, or unstable keys
- [ ] Accepting `Exit.isFailure` assertions or change-detector tests that fail to catch real regressions
