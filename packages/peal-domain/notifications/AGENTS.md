# Notifications

The `Notifications` model handles in-app notices, email delivery, per-user preferences, weekly digests and new-account welcomes.

- **Dedup outlives receipts:** `IssueNotice` (internal Api, keyed by `NoticeId` as command ID) deduplicates on the `Notice` aggregate itself because command receipts expire after 30 days — never rely on receipts for dedup. `ResolveNotice` marks a fact dealt with.
- **Retention & compaction:** Notices expire after 180 days (`keep`, `ExpireNotice` deadline armed by `Retention`), leave all lists and compact to a single `NoticeExpired` (`Tombstone`) holding only the ID so dedup still holds. In tests, read compacted notices with `Story.state` (`Story.then` sees nothing of a history compacted in the same step).
- **Strict no-PII / no-content invariant:** `Notice` holds only IDs, counts, amounts, instants and `Kind` reasons — never user text, names, handles or addresses. `Readers` returns only language and confirmation status; `Mailer` reads addresses and names at send time. Never put PII in events, saga steps or external call answers. `Kind` values and fields are persisted (add-only; never rename or remove).
- **Cross-model permission coupling:** `Audience.ts` and `Email.ts` reference permission strings owned by other models — update them when those permissions are renamed.
- **Email delivery & idempotency:** Eligibility is decided twice: when addressed (`Addressing`) and again on each `SendEmail` try (skipped if resolved, category off, or no longer authorized). Notices within `window` (5 minutes) batch in `Outbox` (`CloseEmail`); transient failures retry over `retries` (~5 hours). A per-notice mailer returns `PartlySent` when some succeeded before failing so retries never resend them. Each email reuses one idempotency key across tries.
- **Deadlines, not scans:** Weekly digests (`OpenDigest`, Mondays at `digestAt`) and welcome checks (`CheckWelcome`, `checks`) are per-person deadlines.
- **Erasure:** `ForgetPerson` and `EraseWorkspace` run the rewrites in `Erasure/`. Any projection touched by a new rewrite must implement its `rewrite` handler.
- **Tests:** Stories in `test/` stub `Members`, `Readers` and `Mailer` so every outside call is asserted.
