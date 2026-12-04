# peal-domain

Sixteen `@alchemy.run/domain` bounded contexts plus `peal-domain-shared`. Workspace dependency isolation (`peal-domain-*` imports only `@alchemy.run/domain`, `effect`, and `peal-domain-shared`) and no `Bun` globals are enforced by `scripts/repo-invariants.test.ts` and `oxlint.effect.config.ts`.

## Non-obvious domain judgment

- **Cross-model `Announcements` payloads:** Carry IDs, codes, instants, and amounts only — never user text, names, or email addresses. Pass `<stream>:<seq>` as `eventId`.
- **Startup slots invariant:** Policies may await slots; command decisions never wait on slots (keep `publishing`'s `Webhooks`/`Notices`/`Watching` as plain services for the same reason).
- **Replies:** Person/agent commands declare a `reply` computed from post-event state; fire-and-forget internal commands declare none.
- **Audit middleware:** List `Audited` after `Session` on every member-facing Api; never serve `-internal` Apis externally. Overwrite the surface header at server entry routes so callers cannot spoof it.
- **Persisted names are add-only:** Never rename stored events, commands, sagas, steps, statuses, or failure reasons.
- **Naming:** Prefer domain terms (`Customer`, social accounts/profiles); avoid "channel" except for platform-specific channels. When `Prove` cannot decide a rule, note beside the rule that it rests on stories/property tests.
