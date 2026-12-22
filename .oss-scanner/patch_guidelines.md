# How we would like patches made

## Size and scope of a fix

- Keep patches focused on fixing the vulnerability and any directly affected sibling call sites that share the same root cause.
- When a vulnerability stems from a shared helper (such as `Authorization.ts`, `PublicHttp.ts`, `TokenVault.ts`, `MediaStorage.ts`, or `HttpHelpers.ts`), fix the shared helper rather than patching only one caller.
- Avoid unrelated refactoring, formatting churn in untouched files, or new dependencies.

## Code style

- Follow Peal's Effect v4 TypeScript conventions: use `Effect.fn` / `Effect.gen`, typed `Schema.TaggedError` failures, and `Schema` decoding rather than ad-hoc `throw` or manual type casts.
- Never introduce inline lint or type suppressions (`oxlint-disable`, `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, or `as any`). Repository invariant tests reject them.
- Never introduce raw HTML sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`) or `process.env` reads inside `packages/emails`.
- Keep comments brief and explain only non-obvious invariants or security reasons.
- Format modified files with `bun run fmt` (which uses `oxfmt.config.ts`) and verify with `bun run check` and `bun run typecheck`.

## Tests

- Add a focused regression test that fails before the fix and passes after it, placed in the nearest existing test file under `packages/<pkg>/test/` (for example `packages/server/test/security-and-ssrf.test.ts`, `packages/server/test/public-rest-security.test.ts`, `packages/server/test/enterprise-auth-security.test.ts`, or `packages/domain/test/`).
- Use synthetic data only in tests (no real tokens, accounts, or prefixes that resemble live secrets; use forms like `sk_test_synthetic_...`).
- Run the targeted test file and `bun run test:unit` to confirm there are no regressions.

## Branch and commit message

- Base patches against `main`.
- Use Conventional Commits for the subject line, for example `fix(server): reject IPv4-mapped IPv6 loopback addresses in PublicHttp` or `fix(domain): require human session for RollbackAdChange`.
- Do not change Apache-2.0 / AGPL-3.0 package dependency boundaries (`packages/shared` and `packages/skills` must never depend on AGPL packages).
