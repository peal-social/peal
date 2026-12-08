# Test Failure Log

Every time a test failure is fixed, append a row below for two weeks from the
policy start date (`2026-12-03` to `2026-12-17`) classifying the failure as:

- `caught-regression` — the test caught a real bug or spec violation in production code.
- `test-bug` — a genuine bug in the test harness (race condition, missing strong-consistency read, shared mutable state across files) that we fixed directly instead of retrying or widening timeouts.
- `change-detector` — the test failed solely because a legitimate refactor or UI/locale/dependency update changed an implementation detail with zero behavioral regression.

Files whose failures are exclusively `change-detector` are deleted and their
anti-patterns are banned in [`AGENTS.md`](../AGENTS.md). Never delete tests for
**authorization, privacy, migrations, or concurrency**.

## Log (`2026-11-19` – `2026-12-03` initial 14-day audit)

| Date       | Commit / PR                  | Test file(s)                                                               | Classification      | Action taken                                                                                                                                 |
| ---------- | ---------------------------- | -------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-08 | `t3/api-spec-sdk-ergonomics` | `packages/peal-sdk/test/webhooks.test.ts`                                  | `change-detector`   | `verifyWebhook` now returns the typed event union; the byte-for-byte case reads its made-up `caption` field through `AnyWebhookEvent`        |
| 2026-12-08 | `ba92ecb0fa`                 | `packages/peal-skills/test/skill.test.ts`                                  | `change-detector`   | Followed the error list's move to `ErrorCodes.ts`: the test reads another package's source by regex                                          |
| 2026-12-08 | `b5597b9eb1`                 | `packages/peal-server/test/Public*.test.ts` (six files)                    | `change-detector`   | Deleted loops checking the SDK's flat exports are functions; the SDK's operationId walk covers it                                            |
| 2026-12-08 | `15ae3599b7`                 | `packages/peal-site/test/snippets.test.ts`                                 | `change-detector`   | Replaced the `postsCreate` export text check when the SDK became one client                                                                  |
| 2026-12-07 | PR #850                      | `packages/peal-server/test/PublicWebhooks.test.ts`                         | `test-bug`          | Pinned `Clock` wall time mid-hour via `fixedHourClock` so the 30/hour rate-limit loop cannot split across a UTC `:59:59`→`:00:00` rollover   |
| 2026-12-07 | PR #850                      | `packages/peal-server/test/Staff.test.ts`                                  | `test-bug`          | Awaited async `Oversight` view projection via existing `until` helper right after link creation instead of unguarded read (kept — authz)     |
| 2026-12-07 | `a3f8c210e4` / #835          | Low-value snapshot/style/smoke tests across `peal-web`, `peal-ui`, etc.    | `change-detector`   | Deleted pure change-detector tests after audit; restored MCP tool-name contract list                                                         |
| 2026-12-03 | PR #680                      | `packages/peal-server/test/Legal.test.ts`                                  | `test-bug`          | Used existing `answersSoon` helper for `sam`'s email lookup so async `HoldLedger` projection settles (kept — privacy/legal)                  |
| 2026-12-03 | `a52c65ff57` / #677          | `packages/peal-n8n-e2e/src/n8n.ts`                                         | `test-bug`          | Polled `GET /api/v1/posts?status=draft` via `waitFor` so async `PostLedger` projection settles                                               |
| 2026-12-03 | `6d8890dd86` / #676          | `packages/peal-server/test/{Blogs,Flow*,Platforms/Flow*,Erasure*}.test.ts` | `test-bug`          | Passed `{ consistency: "strong" }` on `media.CreateUpload` before `media.Details.get`                                                        |
| 2026-12-03 | `a24c3ac39d` / #676          | `packages/peal-server/test/Erasure.test.ts`                                | `caught-regression` | Fixed `ErasureLive.ts` 60-second idle wait before first `ErasureStatus` poll (65.7s → 6.7s)                                                  |
| 2026-12-03 | `a24c3ac39d` / #676          | `packages/peal-server/test/SdkHttp.test.ts`                                | `caught-regression` | Fixed `SdkHttp.ts` reading `content-type` before `multipart/form-data` stream consumption                                                    |
| 2026-12-03 | `a24c3ac39d` / #676          | `packages/peal-server/test/Docker/Host.test.ts`                            | `test-bug`          | Reset env/module state per test to eliminate order coupling exposed by `--randomize`                                                         |
| 2026-12-03 | `a24c3ac39d` / #676          | `packages/peal-web/test/posts/{suggestion,queued-slot}.test.ts`            | `change-detector`   | Normalized JSC vs V8 ICU CLDR separator (`at` / `,` / NNBSP) instead of hardcoding engine strings                                            |
| 2026-12-03 | PR 6                         | `packages/peal-ui/test/effect-kit.test.ts`                                 | `change-detector`   | Deleted: asserted literal Tailwind strings (`h-7.5`/`h-8.5`/`h-9.5`) and re-export identity (`heights.test.ts` already enforces `DESIGN.md`) |
| 2026-12-03 | `e347e25cc2` / #663          | `packages/peal-web/test/**/*.views.test.tsx` (20+ files)                   | `change-detector`   | Deleted during Effect UI migration; replaced with behavioral state tests                                                                     |
| 2026-12-03 | `9ebc3f3160` / #658          | `packages/peal-server/test/Docker/EngineLock.test.ts`                      | `test-bug`          | Improved overlap diagnostics on concurrency lock test (kept — concurrency)                                                                   |
| 2026-12-02 | `5cad44ae98` / #652          | `packages/peal-server/test/Platforms/LinkedIn.test.ts`                     | `caught-regression` | Caught LinkedIn pagination > 10 pages and `ugcPost` stats bugs                                                                               |
| 2026-12-02 | `cd16bc5009` / #653          | `packages/peal-server/test/{RateLimit,Notifications}.test.ts`              | `test-bug`          | Removed wall-clock race in rate-limit and email retry tests                                                                                  |
| 2026-12-02 | `b214ee8bf1` / #633          | `packages/peal-server/test/Docker/EngineLock.test.ts`                      | `caught-regression` | Prevented waiter from deleting lock acquired by another deploy (kept — concurrency)                                                          |
| 2026-12-02 | `1a70fc2030` / #632          | `packages/peal-server/test/Inbox*.test.ts`                                 | `caught-regression` | Fixed workspace-scoped live inbox reads and sign-in hold leak (kept — privacy/authz)                                                         |
| 2026-12-02 | `52120bc576` / #629          | `packages/peal-domain/notifications/test/*.test.ts`                        | `test-bug`          | Awaited refusal before advancing `TestClock`                                                                                                 |
| 2026-12-02 | `7aaee44814` / #602–#608     | `packages/peal-domain/*/test/*.prove.test.ts`                              | `caught-regression` | Caught state-machine bugs in ads, blogs, assistant, publishing, social-accounts, access, billing, inbox (kept — concurrency/authz)           |

## Banned change-detector patterns

1. **Literal Tailwind/CSS utility assertions** disconnected from `packages/peal-ui/src/lib/design-tokens.ts` (e.g. `expect(cls).toContain("h-7.5")`). Derive expected tokens from `design-tokens.ts` or test user-visible behavior.
2. **Exact engine-dependent `Intl`/ICU formatting strings** (e.g. narrow no-break spaces or `at` vs `,` between V8 and JSC CLDR builds). Assert semantic parts or normalize whitespace/punctuation.
3. **Static re-export identity checks** (`expect(a).toBe(b)` when `a` is a re-export of `b` already checked by TypeScript).
4. **Full DOM/HTML markup snapshots** that break on harmless wrapper or attribute edits. Assert semantic roles, text, links, and state transitions.
