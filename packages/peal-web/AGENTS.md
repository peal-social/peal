# peal-web

Workspace web app built on **Effect UI (`effect/ui/*`) + `@alchemy.run/domain/EffectUI` + Vite 8 + Node `src/server.ts`** (no Next.js, no React). Use `#…` subpath imports. Key/ICU parity (`test/i18n-parity.test.ts`), security headers (`test/security-headers.test.ts`), no `dark:`, no raw HTML injection, and Shotstack `VideoExporter`/`./internal` bans are enforced by lints/tests.

## Runtime & API boundaries

- All 24 Domain APIs (17 Member/Visitor + 7 Staff) are wrapped with `DomainEffectUI.make` in `#api/domain-ui.ts`, with all 19 paged queries declaring `{ take, key }` for `$.loadMore(...)`. Never cast Domain calls with `as never` or `as unknown`.
- Browser domain calls use WebSocket RPC (`/api/rpc/<api>`) routed through `byWorkspace` (`src/api/workspace-protocol.ts`) because WebSockets carry no `Peal-Workspace` header.
- **Zero mutable globals & isolation:** `WorkspaceBoundary` (`src/App.ts`) wraps `workspaceDomainLayer(wsId)` in `Layer.fresh(...)` so nested `Component.provide` gets a fresh `MemoMap`, `CommandHeaders` (`peal-workspace`), and `Query.Cache` per workspace. On SSR (`src/entry.server.ts`), `Query.layer()` runs per request via `Component.provide(..., { local: true })`.
- Read live Views via `Option.match(AsyncResult.value(...))` (never `AsyncResult.match`) so `previousSuccess` survives transient drops. Wrap user-typed secrets (`password`, `code`, `token`, `secret`) in `Schema.Redacted(Schema.String)`.
- Plain server routes go through `callRoute` (`src/api/server-route.ts`); Staff Console uses the 7 Staff `DomainEffectUI.make` wrappers over `/api/rpc/*-staff` plus `StaffHttpQueriesLayer` (`#api/staff-queries.ts`) for `/api/health`, `/api/staff/users`, and `/api/staff/rate-limits`. Never expose `/api/internal/*` or staff endpoints to member views.
- Draw a fresh idempotency / entity ID once per user intent (`AllocateIdCommand` / `DomainEffectUI.NewCommandId`), preserving `commandId` on `Unknown` retry backed by `PEAL_RECEIPT_KEY` (`Domain.SecretReceiptKey`).
- Single sign-out path (`signOutAndLoad` / `app-context.ts`): clear Better Auth session, Crisp conversation state (`forgetConversation`), and per-person browser storage (`person-storage.ts`). Always namespace per-person `localStorage` keys via `personKeyOf` so switching accounts leaks nothing.

## Product, privacy & compliance judgment

- **Never sum organic and paid metrics** on analytics screens.
- **Never auto-apply AI suggestions**; require explicit user approval in the user's session.
- **Never offer a "Resend" button on `unconfirmed` inbox messages** (provider delivery outcome is unknown; resending risks duplicates).
- **Legal & consumer disclosures:** Preserve required notices (Code du travail L1222-4, Code de la consommation L215-1-1 / L221-21 contract cancellation & withdrawal controls on the billing page only, Google Ads / TikTok disclosures).
- **Pricing:** Always read from `peal-contract/rate-card`; never hardcode prices in UI code or message catalogues.
- **PostHog session replay:** Keep authorized domains restricted and sensitive inputs masked; never leak PII in exception reports (`reportOf`).
- **Studio editor:** Restyle Shotstack's Studio UI in CSS alone; strip AI clip prompts before rendering (Shotstack re-bills prompts); never import `VideoExporter` or `./internal`. The SDK is under the PolyForm Shield License 1.0.0, not the AGPL: the root `NOTICE` grants the AGPL section 7 permission to combine the two, and its build keeps Shotstack's `/*!` notice (`scripts/relay-studio-assets.ts`).
