---
title: Drizzle DESC indexes must chain nullsFirst to avoid Postgres sorts
author: Maxime
date: 2026-12-07
branch: t3/api-query-index-audit
id: l-7fd853f7
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/ads/src/Reads/PostInsights.query.ts
  - packages/peal-domain/analytics/src/Workspace/Engagement.query.ts
  - packages/peal-domain/inbox/src/Automation/Automations.query.ts
  - packages/peal-domain/inbox/src/Contact/ContactStore.ts
  - packages/peal-domain/inbox/src/Review/Reviews.query.ts
  - packages/peal-domain/publishing/src/Import/CheckImport.query.ts
  - packages/peal-server/src/Ads/schema.ts
  - packages/peal-server/src/Analytics/schema.ts
  - packages/peal-server/src/AuditLogs/schema.ts
  - packages/peal-server/src/Auth/MemberDirectory.ts
---

## Decided
- Chain `.desc().nullsFirst()` on every descending index column in Drizzle schemas so `drizzle-kit generate` emits `DESC` (PostgreSQL's default `DESC NULLS FIRST`) instead of `DESC NULLS LAST`.
- Always verify new indexes with real PostgreSQL `EXPLAIN` against the generated migration SQL rather than assuming a `.desc()` declaration eliminates `Sort` nodes.

## Tried and ruled out
- Using bare `table.col.desc()` in Drizzle `pgTable` index builders: `drizzle-kit` emits `"col" DESC NULLS LAST`, whereas Drizzle's `.orderBy(desc(table.col))` emits `ORDER BY "col" DESC` (PostgreSQL default `NULLS FIRST`). Even on `NOT NULL` columns, PostgreSQL 17's planner refuses to satisfy `DESC` (`NULLS FIRST`) ordering from a `DESC NULLS LAST` index, forcing a full `Bitmap Heap Scan` + `Sort` or an unrelated index + `Incremental Sort`.

## Watch out
- Always run `bun packages/peal-server/scripts/embed-migrations.ts` right after `bun --cwd packages/peal-server drizzle-kit generate` so `Migrations.generated.ts` stays in sync (enforced by `packages/peal-server/test/stores/Migrations.test.ts`).

## In the code:
- `packages/peal-server/src/*/schema.ts` (all 12 schema files with `DESC` indexes: `Ads`, `AuditLogs`, `Automations`, `Blogs`, `Inbox`, `Legal`, `Media`, `Notifications`, `Publishing`, `ShortLinks`, `SocialAccounts`, `Webhooks`)
- `packages/peal-server/drizzle/20261207091738_api_query_indexes/migration.sql`
- `packages/peal-server/src/Migrations.generated.ts`
