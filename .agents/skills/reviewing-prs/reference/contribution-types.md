# Contribution Type Verification

Step 8: load the section(s) matching the paths touched by the PR. Mixed PRs
apply every matching section.

---

## Domain, Shared & SDK (`packages/shared`, `packages/domain`, `packages/sdk`)

**Checklist:**

- [ ] **Dual-license & DAG boundary:** `packages/shared` is `Apache-2.0` and
      MUST keep `effect` as its ONLY runtime dependency (`packages/utils/test/repo-invariants.test.ts`
      and `.fallowrc.jsonc`). It MUST never depend on any `AGPL-3.0-only` package.
- [ ] **Persisted state backward compatibility:** any field added to an
      existing persisted aggregate state (`packages/domain/src/**/*.aggregate.ts`)
      MUST use `Schema.optionalKey(...)` so previously persisted snapshots/rows
      decode cleanly without breaking upgrades.
- [ ] **Pure `decide`, total `evolve`:** aggregate `decide` handlers remain
      pure/deterministic (no wall-clock `Date.now()`, no `Math.random()`, no
      direct I/O; use `Domain.ExternalSystem` or policies/workers for side
      effects) and `evolve` handles every emitted event totally.
- [ ] **Public contract & OpenAPI export:** any change to `@peal/shared`
      schemas, `@peal/domain` commands/events/views/rejections/`PealApi` expose
      lists (`packages/domain/src/Apis.api.ts`), or public REST routes MUST:
  1. Re-export `packages/sdk/fern/openapi/openapi.json` via
     `bun run openapi:export` (zero git diff in CI).
  2. Pass `bun run fern:check && bun --cwd packages/sdk test`.
  3. Include `[BREAKING_CHANGE]` in the PR title if `oasdiff` detects a
     breaking OpenAPI 3.1.0 diff (`.github/workflows/ci.yml`).
  4. Keep `packages/sdk/fern/custom` Apache-2.0 `LICENSE` and `NOTICE` intact.
- [ ] **Formal Z3 SMT proofs:** changes to aggregate invariants, state
      machines, authorization rules, or spend ceilings MUST update or add proofs
      under `packages/domain/prove/*.prove.test.ts` and pass `vp run prove`
      (`bun run test:prove`).
- [ ] **Derived docs regenerated:** run `bun run docs:generate` and
      `bun run docs:impact` whenever limits, plans, MCP tools, webhook events, or
      API counts change.

---

## Server (`packages/server`)

**Checklist:**

- [ ] **SSRF boundary (`PublicHttp`):** outbound HTTP calls outside
      `packages/server/src/outbound/**` MUST use `PublicHttp`
      (`packages/server/src/outbound/PublicHttp.ts`), NEVER `FetchHttpClient` or
      global `fetch` directly (also enforced by `oxlint.config.ts`).
- [ ] **Environment variables synced everywhere:** every new variable added to
      `packages/server/src/config/ServerConfig.ts` MUST be:
  1. Forwarded in `docker-compose.yaml` (unless explicitly excluded in
     `packages/utils/test/repo-invariants.test.ts`, e.g., `NODE_ENV`,
     `PEAL_ENABLE_DEV_SEED`, `PEAL_SERVER_IMAGE`).
  2. Documented in `packages/site/src/content/docs/environment-variables.mdx`
     via `bun run docs:generate`.
  3. Never added to a root `.env.example` (forbidden by `repo-invariants.test.ts`).
- [ ] **Domain erasure & compaction hygiene:**
  - `Domain.Rewrite` migrations/scrubs MUST be paired appropriately with
    `Domain.Compaction` where history grows; NEVER issue direct SQL `DELETE`
    statements against individual aggregate rows in domain storage.
  - Keep `WorkspaceAnalytics` (`packages/domain/src/analytics/Analytics.model.ts`)
    at `version: 1` unless an explicit coordinated migration is reviewed.
  - GDPR workspace erasure MUST invalidate in-memory caches and preserve
    cross-workspace isolation (`packages/e2e/test/workspace-erasure-isolation.test.ts`).
- [ ] **`PostgresClusterRuntime` invariants:** keep `{ retention: false }` in
      `packages/server/src/runtime/PostgresClusterRuntime.ts` so Postgres row
      timestamps replace per-write KV `aged:*` scans, and ensure cache invalidation
      covers erased or rewritten domain objects.
- [ ] **Worker supervision, leases & retries:** ensure background workers
      preserve cycle error isolation, metrics, wake-ups, and clean scope
      shutdown under `packages/server/src/workers/WorkerSupervisor.ts`, and
      verify lease acquisition/renewal and bounded retry/backoff logic in the
      individual workers (`PostDispatchWorker.ts`, `WebhookDeliveryWorker.ts`,
      `LiveVerificationWorker.ts`, `ErasureWorker.ts`, `TokenHealthWorker.ts`),
      `packages/server/src/workers/JobSlots.ts`, and
      `packages/server/src/db/OperationalStorePostgres.ts` /
      `packages/server/src/db/OperationalStoreMemory.ts`.
- [ ] **Human-only & MCP safety boundaries:** verify the canonical rules in
      [security-review.md](security-review.md) (Section 1):
      no command guarded by `requireHumanOwner`, `requireInteractiveHumanOwner`,
      or `requireHumanWorkspaceAccess` in `pealMcpExpose`, and YouTube + TikTok
      Direct Post (`deliveryMode !== "draftInbox"`) targets refused with
      `HumanSessionRequired` for `ApiKey`, `OAuthMcp`, and `System` callers in
      `Post.aggregate.ts` (`requiresHumanApprovalForTargets`) unless
      `approvedByHuman` is set or an interactive `Session` approves (`ReviewPost`).
- [ ] **Worker & concurrency verification:** changes to workers, leases, locks,
      retries, or operational stores MUST include or update concurrent model tests
      in `packages/server/test/*.tear.ts` (`bun run test:tear`) and/or TLA+ models
      in `packages/server/tla/*.tla.ts` (`bun run test:tla`), plus Postgres
      persistence coverage (`bun run test:postgres`) when touching SQL/DDL.

---

## App, UI & Emails (`packages/ui`, `packages/app`, `packages/emails`)

**Checklist:**

- [ ] **Zero React or retired UI packages:** NEVER import or add `react`,
      `react-dom`, `lucide-react`, `recharts`, `shadcn`, `class-variance-authority`,
      `@ui-sdk/*`, `frimousse`, `react-day-picker`, `tw-animate-css`, or
      `@astrojs/react` (`repo-invariants.test.ts` + `oxlint.config.ts`). Use
      Effect UI (`effect/ui`, `@peal/ui`, `lucide` via
      `packages/ui/src/tokens/icons.ts`).
- [ ] **Zero raw HTML injection:** NEVER use `innerHTML`, `outerHTML`,
      `insertAdjacentHTML`, `document.write`, or `dangerouslySetInnerHTML`.
- [ ] **Effect UI correctness pitfalls:**
  - **Stable child keys:** key dynamic lists by stable domain IDs — NEVER by
    serialized `View` fields or mutable form content.
  - **Never return `null` from `Html.component`:** return `h.text("")` for
    empty branches instead.
  - **No no-op child `.on("click")` handlers:** omit empty click handlers on
    child elements so they do not intercept or swallow parent click events.
  - **Viewport caps via CSS tokens:** use `data-viewport-cap` attributes backed
    by `packages/ui/src/tokens/colors.css` rather than arbitrary `calc(...)`
    strings in TypeScript.
  - **Class merging:** merge Tailwind classes via `cn` / `cx` from
    `packages/ui/src/tokens/cx.ts` (`tailwind-merge`), never raw string
    concatenation when overrides can conflict.
  - **Loaded data before empty/zero/permission UI:** NEVER render an empty
    state, a `0` counter, a plan label, or a permission refusal before data
    has loaded — gate hydrated workspace sections in `@peal/app` via
    `SectionStatus` (`sectionStatus`, `restrictedSectionStatus`, `isPlanKnown`
    in `packages/app/src/state/WorkspaceSections.ts`) and `sectionNotice`
    (`packages/app/src/app/views/SectionNotice.ts`), and use
    `AsyncResult.match` for views reading an Effect UI query
    (`.agents/traits/match-query-results.md`).
- [ ] **Live browser & devtools verification:** web/app PRs MUST include live
      verification via **both** `@effect/ui-devtools` MCP
      (`http://127.0.0.1:4774/mcp`) and `chrome-devtools-cli` at desktop AND 390px
      mobile viewports (zero console/network errors, LCP/a11y check, before/after
      screenshots in the PR description). Also verify `bun run test:tear:browser`
      when user flows or replay masking change.
- [ ] **Emails (`packages/emails`):**
  - Free of `@react-email/*`, `dangerouslySetInnerHTML`, and `process.env`
    (`repo-invariants.test.ts`).
  - Use the PNG brand logo (NEVER inline/linked SVG in HTML email templates,
    which mail clients strip or block).
  - Escape all dynamic values through `packages/emails/src/escape.ts`
    (`escapeHtml`, `safeHttpUrl`, `safePlainHttpUrl`, `plainMailText`,
    `sanitizeEmailHeader`).

---

## Docs, Site & Skills (`packages/site`, `packages/skills`, `SELF_HOST.md`)

**Checklist:**

- [ ] **Docs skills compliance:** follow `.agents/skills/peal-docs/SKILL.md`
      and `.agents/skills/writing-docs/SKILL.md` for accuracy,
      task-oriented tone, generated regions (`{/* generated:name */}`), and
      `sources` frontmatter globs.
- [ ] **Docs drift & impact gates:** any behavioural, UI-label, limit,
      permission, endpoint, event, default, or env-var change MUST update matching
      docs in the same PR and pass `bun run docs:check && bun run docs:impact` (or
      include a genuine `Docs-Reviewed: <page>: <reason>` commit trailer after
      reading the page).
- [ ] **Site checks & smoke tests:** changes to `packages/site` MUST pass
      `bun run --cwd packages/site build`, `bun run --cwd packages/site test`,
      `bun run site:check`, and `bun run site:smoke`, plus live verification via
      `chrome-devtools-cli` (desktop + 390px mobile, zero console/network errors).
- [ ] **No orphan marketing blocks:** every `.astro` component under
      `packages/site/src/components/blocks/` MUST be reachable from a page or
      active component (`repo-invariants.test.ts`).
- [ ] **Generated Peal agent skill (`packages/skills`):**
  - `packages/skills/skills/peal/SKILL.md` is generated — NEVER hand-edit it
    without updating its generator (`bun run docs:generate`).
  - Must remain `Apache-2.0` (with standalone `LICENSE` and `NOTICE`), depend
    on zero `AGPL-3.0-only` packages, and pass `packages/skills/test/skill.test.ts`
    (ClawHub SkillSpector rules).
- [ ] **Self-hosting docs (`SELF_HOST.md` and `packages/site/src/content/docs/self-hosting.mdx`):**
      must stay true to the 2-container `docker-compose.yaml` (`peal` + `postgres`)
      and never instruct creating a root `.env.example`.

---

## Stacks, Docker & CI (`packages/stacks`, `.github/workflows`, `Dockerfile`, `docker-compose.yaml`)

**Checklist:**

- [ ] **Infrastructure plan before deploy & cost approval:** changes to
      `packages/stacks` MUST be previewed with `plan` before `deploy` (and
      `packages/stacks` must stay decoupled from `@peal/domain`). Any server
      resize or new paid cloud resource requires explicit `@maximebrmd` approval
      (`needs-owner`).
- [ ] **2-container self-hosting invariant:** `docker compose config --services`
      MUST resolve to exactly `peal postgres` (`.github/workflows/ci.yml`), the
      `Dockerfile` runner stage MUST run non-root (`bun:bun`) and copy `LICENSE`,
      `NOTICE`, and `packages/shared/{LICENSE,NOTICE}`.
- [ ] **GitHub Actions hardening:** every `uses:` action MUST be pinned to a
      full 40-character commit SHA with a version comment (`# vX.Y.Z`), declare
      minimal `permissions:`, and pass both `actionlint` and `zizmor --offline`
      (`.github/workflows/ci.yml`).
- [ ] **Axiom monitors & queries (`packages/stacks/src/telemetry.stack.ts`):**
      wrap optional/sparse APL fields in `column_ifexists(...)` so monitors do not
      fail when a dataset temporarily lacks a column.
- [ ] **Varlock hygiene (`.varlock/config.json`, `packages/stacks/**/.env.schema`):**
      keep `"telemetryDisabled": true` and NEVER use `forEnv()` in `.env.schema`
      files (`repo-invariants.test.ts`).
- [ ] **Pricing & currency rules:** Peal SaaS plans are priced in USD only via
      Stripe Managed Payments; connected external Ad Accounts operate in their
      native ISO-4217 currency.

---

## CLI, Tooling & E2E (`packages/cli`, `packages/e2e`, `packages/oxlint`, `packages/utils`)

**Checklist:**

- [ ] **Node-compatible CLI:** `packages/cli/src/**` and `packages/domain/src/**`
      MUST stay free of `Bun` globals (`oxlint.config.ts`). `@peal-social/cli`
      package files MUST retain
      `packages/cli/{LICENSE,NOTICE,THIRD_PARTY_NOTICES.txt}`.
- [ ] **Never delete critical tests:** NEVER approve a PR that deletes or
      weakens authorization, privacy, migration, or concurrency tests.
- [ ] **Test-failure log:** if a PR fixes a test failure, confirm the fix is
      logged in `.github/test-failure-log.md`.
- [ ] **Sibling `CLAUDE.md` shims:** any new `AGENTS.md` file in the repo MUST
      have a sibling `CLAUDE.md` containing `@AGENTS.md` (`repo-invariants.test.ts`).
- [ ] **No `.local/references/` imports:** `.local/references/` clones are
      read-only reference material and must never be edited or imported.
