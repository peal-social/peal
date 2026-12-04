# peal-web

Workspace web app built on **Effect UI (`effect/ui/*`) + Vite 8 + Node `src/server.ts`** (no Next.js, no React). Use `#…` subpath imports. Key/ICU parity (`test/i18n-parity.test.ts`), security headers (`test/security-headers.test.ts`), no `dark:`, no raw HTML injection, and Shotstack `VideoExporter`/`./internal` bans are enforced by lints/tests.

## Runtime & API boundaries

- Browser domain calls use WebSocket RPC (`/api/rpc/<api>`) routed through `byWorkspace` (`src/api/workspace-protocol.ts`) because WebSockets carry no `Peal-Workspace` header.
- Plain server routes go through `callRoute` (`src/api/server-route.ts`); staff routes through `src/api/staff.ts`. Never expose `/api/internal/*` or staff endpoints to member views.
- Draw a fresh idempotency key per user intent (never regenerate inside an automatic retry).
- Single sign-out path (`signOutAndLoad` / `app-context.ts`): clear Better Auth session, Crisp conversation state (`forgetConversation`), and per-person browser storage (`person-storage.ts`). Always namespace per-person `localStorage` keys via `personKeyOf` so switching accounts leaks nothing.

## Product, privacy & compliance judgment

- **Never sum organic and paid metrics** on analytics screens.
- **Never auto-apply AI suggestions**; require explicit user approval in the user's session.
- **Never offer a "Resend" button on `unconfirmed` inbox messages** (provider delivery outcome is unknown; resending risks duplicates).
- **Legal & consumer disclosures:** Preserve required notices (Code du travail L1222-4, Code de la consommation L215-1-1 / L221-21 contract cancellation & withdrawal controls on the billing page only, Google Ads / TikTok disclosures).
- **Pricing:** Always read from `peal-contract/rate-card`; never hardcode prices in UI code or message catalogues.
- **PostHog session replay:** Keep authorized domains restricted and sensitive inputs masked; never leak PII in exception reports (`reportOf`).
- **Studio editor:** Restyle Shotstack's Studio UI in CSS alone; strip AI clip prompts before rendering (Shotstack re-bills prompts); never import `VideoExporter` or `./internal`.
