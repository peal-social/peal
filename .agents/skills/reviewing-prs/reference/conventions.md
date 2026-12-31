# Peal Development Conventions & Effect Traits

Steps 9 and 9b: conventions to verify manually in code review, especially the
**38 non-linted `.agents/traits/` rules** that Oxlint cannot automatically
decide.

## Automated Gates (Do Not Duplicate — Verify Passing)

`bun run check` (`effect-tsgo --tsrs-lint oxlint --deny-warnings`, `oxfmt`,
`fallow dead-code`, `fallow architecture`) and
`packages/utils/test/repo-invariants.test.ts` already enforce:

- 10 custom `effect/*` rules in `packages/oxlint/src/effect/` and 7 custom
  `effect-ui/*` rules in `packages/oxlint/src/effect-ui/` (17 of the 55 traits).
- `@effect/tsgo` strict preset + opt-in `-in-effect` rules (no `Date`,
  `Math.random`, `console`, `fetch`, `JSON`, `process.env`, timers,
  `crypto.randomUUID`, `crypto.getRandomValues`, `crypto.randomBytes`,
  `new Promise`, `Promise.all` inside Effect code).
- `@cloudflare/oxlint-config` strict TS safety (`no-floating-promises`,
  `no-non-null-assertion`, `no-unsafe-*`, `switch-exhaustiveness-check`,
  `no-only-tests`), `anti-slop` rules, and `Reflect` ban.
- Replaced-library import bans (use Effect `HttpClient`, `Schema`, `FileSystem`,
  `ChildProcess`, `@effect/sql-pg`, `@alchemy.run/*`, `@distilled.cloud/*`,
  `PublicHttp`).
- `.fallowrc.jsonc` acyclic 14-package DAG and Apache-2.0 vs AGPL-3.0-only
  boundaries.

### Zero Inline Suppressions (Blocking)

Flag any added line introducing `oxlint-disable`, `eslint-disable`,
`@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, or `as any` anywhere under
`packages/` (`repo-invariants.test.ts`). Also flag `fallow` suppression
comments lacking a valid reason or workarounds that silence lint/type rules
instead of fixing the root cause.

## Manual Review: The 38 Non-Linted `.agents/traits/` Rules

Lint enforces 17 of the 55 traits in `.agents/traits/`. Review **added and
changed code** manually against the remaining 38 traits (fix pre-existing
violations only in code the PR actually touches, never in passing). **Read the
actual `.agents/traits/<name>.md` file before raising a finding from it.**

### Data Modeling & Schemas (10 traits)

- **`declare-the-stored-shape-first`**: start from the narrowest stored or input
  shape and build wider schemas by adding fields
  (`Schema.Struct({ ...Stored.fields, computed })`); never derive narrower
  schemas by subtracting fields (`omit` or rest-destructuring `fields`).
- **`model-exclusive-phases-as-variants`**: represent mutually exclusive
  workflow phases as a Schema-backed union (or `Data.taggedEnum` /
  `UiSchema.TaggedEnum`) with phase-specific data on the corresponding variant,
  never a flat struct with optional/nullable fields and boolean flags.
- **`represent-missing-lookups-explicitly`**: return `Option` from lookups that
  may miss instead of `null` or `undefined`.
- **`derive-tagged-constructors`**: derive constructors for tagged variants
  from the schema/enum definition rather than hand-writing object literals.
- **`qualify-variant-constructors`**: qualify variant constructors through
  their type namespace (e.g., `Status.Draft(...)`) so call sites stay explicit.
- **`prefer-union-variant-guards`**: call the union's provided variant guard
  (e.g., `DeskState.is("Failed")(desk)`) instead of comparing `._tag` directly
  (use the union matcher for exhaustive dispatch).
- **`prefer-direct-types`**: write direct domain types (`UserId`, `PostState`)
  instead of redundant indirections or `ReturnType<typeof ...>` wrappers.
- **`write-literal-values-in-pascal-case`**: use `PascalCase` for
  application-defined string literals (`Schema.Literals` or TS unions); in Peal,
  values keep their outside/wire spelling when persisted in events/tables/
  storage, used in SQL or URLs, sent through the public API, SDK, CLI, MCP,
  webhooks, or analytics, or borrowed from CSS/DOM/ARIA/HTTP.
- **`make-data-types-pipeable`**: applies to **library packages** only —
  implement `Pipeable` on public data types and give refining functions a
  data-last form via `Function.dual`.
- **`declare-each-list-once`**: for collections of definitions (RPC groups,
  routes, handler sets, registries), declare each area's collection once where
  its contract lives and build larger collections by merging them — never keep a
  parallel list or one flat list across areas.

### Errors & Control Flow (7 traits)

- **`tag-each-failure-reason`**: give each distinct failure mode its own
  `Schema.TaggedError` with structured fields — never collapse distinct domain
  errors into one generic error string.
- **`match-failures-by-tag`**: handle typed errors with `Effect.catchTag`,
  `Effect.catchTags`, or `Match.tags` — NEVER `instanceof` or `err.message`
  string matching.
- **`constrain-match-results-once`**: annotate the return type once on a
  `Match` expression rather than repeating casts across branches.
- **`avoid-nested-ternaries`**: replace nested `? :` with `Match` for named
  cases or a braced `if`/`else` for predicates (also backed by
  `eslint/no-nested-ternary` in Effect packages; check non-Effect packages too).
- **`reserve-early-returns-for-guards`**: use early returns only for real
  preconditions, stale input, or other stop cases; write two ordinary outcomes
  as a braced `if`/`else`.
- **`space-control-flow-by-phase`**: visually separate guard, effectful setup,
  transformation, and return phases with blank lines for readability.
- **`keep-predicates-pure`**: predicate functions must be side-effect-free and
  deterministic.

### Effect Workflows & Module Structure (10 traits)

- **`read-time-and-randomness-through-effect`**: read clocks via `Clock` /
  `DateTime` and randomness via `Random` / `effect/crypto/SecureRandom` —
  NEVER `Date.now()`, `new Date()`, `Math.random()`, or `node:crypto` random
  APIs in production code (check non-Effect boundaries and helpers too).
- **`sequence-effects-with-gen`**: use `Effect.gen` (or `Effect.fn`) for
  multi-step effectful workflows instead of deeply nested `Effect.flatMap`
  chains.
- **`choose-pipes-by-step-count`**: 1 step = direct data-first call
  (`Option.match(maybeDeck, ...)`), 2+ steps = one `pipe(...)` of data-last
  steps (no nested calls), multi-line subjects keep `subject.pipe(step)`, and
  application-owned pipe steps use `Function.dual`.
- **`give-each-job-its-own-module`**: split distinct responsibilities into
  focused modules instead of sprawling utility buckets.
- **`import-folders-through-barrels`**: import across module folders via their
  barrel entrypoint where established, avoiding deep private-path reach-ins.
- **`import-modules-as-namespaces`**: import **project** modules as namespaces
  named after the module through their folder barrel
  (`import { Assistant, Deck } from "#domain"`) and qualify exports at call
  sites (except single-export modules whose only export matches the filename);
  barrel imports from `"effect"` already comply.
- **`name-composed-definitions`**: name non-trivial composed schemas, layers,
  and schedules rather than inlining complex anonymous chains.
- **`name-domain-decisions`**: name domain decision helpers/predicates after
  the business rule they enforce.
- **`name-options-by-purpose`**: govern option, field, and argument property
  names in a module's public API by caller intent (`reads`/`changes`,
  `pollInterval`, `idleTimeout`, `maxAttempts`, `onUnreachable` vs
  `unreachable`), not `*Options` type alias names.
- **`share-domain-lookups`**: centralize repeated aggregate/view lookup logic
  rather than duplicating lookup/filtering queries across handlers.

### Effect UI (7 traits)

- **`evolve-model-fields`**: update Effect UI models using `$.evolve` (never
  object spread `{ ...model, field }`).
- **`match-query-results`**: dispatch Effect UI query states with
  `AsyncResult.match` / `AsyncResult.builder` (combining coupled queries with
  `AsyncResult.all`); for hydrated workspace sections in `@peal/app`, gate via
  `SectionStatus` (`sectionStatus` / `restrictedSectionStatus` / `isPlanKnown`
  in `packages/app/src/state/WorkspaceSections.ts`) and `sectionNotice`
  (`packages/app/src/app/views/SectionNotice.ts`). NEVER display an empty state,
  zero count, plan badge, or permission message before data has loaded.
- **`drop-command-results-nobody-reads`**: map ignored command completions with
  `Command.asNoop` rather than carrying unused result messages.
- **`name-ui-messages-as-facts`**: name Effect UI messages as verb-first,
  past-tense facts (`SelectedPost`, `ApprovedAdProposal`, `AddedQueueSlot`,
  `FailedSavePost`), never imperative verbs (`SavePost`, `SelectPost`).
- **`build-view-pieces-as-fragments`**: define single-component view helpers
  taking `h` with `Def.fragment((h, ...args) => ...)` in `lowerCamelCase`
  instead of hand-typing `h` with `Component.Helper` (shared multi-component
  helpers stay plain functions).
- **`compose-views-by-visible-role`**: organize view helpers around what the
  user sees on screen (toolbar, list, detail panel) rather than technical
  plumbing.
- **`split-large-components-by-role`**: split an Effect UI component into
  `definition.ts`, `init.ts`, `commands.ts`, `update.ts`, `subscriptions.ts`,
  `view.ts`, and an assembly file once non-view roles pass ~150 lines or the
  whole file passes ~500 lines; a long view alone is NOT a reason to split
  (break it into fragments instead).

### Comments & Testing (4 traits)

- **`explain-surprises-not-statements`**: keep comments rare — explain only
  surprising invariants, platform quirks, ordering constraints, or workarounds.
  Remove narrating comments, section banners, and inline issue/PR references.
- **`fake-effect-boundary-services`**: when Effect provides the boundary
  service (`HttpClient`, `Socket.WebSocketConstructor`, `KeyValueStore`,
  `FileSystem`), fake that boundary service and run Peal's own services built on
  it for real — script what the far side sends and assert what was sent rather
  than mocking Peal's own services or reimplementing the far side (also backed
  by `anti-slop/no-module-mocking`).
- **`test-each-behaviour-at-its-cheapest-depth`**: test pure logic in unit
  tests, aggregate state machines in story/Z3 proofs, worker interleavings in
  `*.tear.ts`, and full UI flows in browser models — don't add heavy E2E tests
  for pure logic or skip cheaper proofs.
- **`test-effects-with-effect-vitest`**: run Effect tests using the workspace
  Effect test helpers (`@effect/vitest` / `it.effect` where applicable) so
  fibers, scopes, and test clocks are managed cleanly.

## Step 9b — Issue/PR References in Code Comments (ALL PRs)

> **CRITICAL:** Applies to **all PRs**, including `@maximebrmd`. Only flag
> added (`+`) lines inside source code comments.

Flag any added comment in source code referencing a GitHub issue or PR number
or URL (per `.agents/traits/explain-surprises-not-statements.md`):

```ts
// Wrong — belongs in commit message / PR body, not source comments
// fixes #1234
// see PR #567
// workaround for https://github.com/peal-social/peal/issues/89
```

Keep bare external specification/RFC references (e.g., `// RFC 9728 §3.1`) and
do not flag references in PR descriptions, commit messages,
`.github/test-failure-log.md`, or `.trail/learnings/`.

Every added code comment referencing an issue/PR is a blocking `[Convention]`
finding asking the author to remove the reference and keep only the surprising
invariant (if any) as plain text.

## Trail Learnings Check (Step 7)

Check `.trail/learnings/` (or run `trail check` locally) whenever a PR touches
architectural choices, adapters, runtime persistence, billing, auth, or UI
patterns. Past sessions record why approaches were chosen or ruled out — flag
any PR that silently reintroduces a ruled-out pattern without explaining why
the prior decision is being reversed.

## Public-Repo Hygiene (ALL PRs)

- **Synthetic data only:** use Northstar fixtures and clearly synthetic keys
  (`sk_test_synthetic_...`). Never commit real accounts, real tokens, or
  customer data in code, tests, or screenshots.
- **No competitor names:** never name competing products in code, comments,
  docs, commits, or PR descriptions (only the `model:` and `harness:` lines in
  the `.github/CONTRIBUTING.md` agent note are exempt).

## Common Mistakes

- [ ] Ignoring the 38 non-linted `.agents/traits/` rules because `bun run check` passed
- [ ] Letting `evolve` spread (`{ ...model, x }`) or raw `AsyncResult` loading-as-empty fallbacks slip through in `packages/app` / `packages/ui`
- [ ] Missing an added `// fixes #123` comment in source code (Step 9b)
- [ ] Flagging RFC/spec references or `.github/test-failure-log.md` entries as Step 9b violations
- [ ] Demanding refactors of untouched legacy lines that violate a trait — only enforce on changed/added code
