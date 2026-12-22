# Threat model

## What this project does and where untrusted input enters

Peal is an open-source social media scheduling and paid ads control plane for teams and AI agents. It manages multi-tenant workspaces, OAuth credentials for 8 social networks (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and paid ad accounts (Meta Ads, Google Ads, TikTok Ads, X Ads), scheduled post publishing, zero-login client review and OAuth connect links, an OpenAPI 3.1 REST API, an OAuth 2.1 Remote MCP server, transactional webhooks, and encrypted PostgreSQL backups.

Untrusted input enters through:

- **Authenticated HTTP & Domain API (`/v1/...`)**: REST and domain command/query routes (`packages/server/src/http/PealHttpServer.ts`, `PublicRestHandlers.ts`, `DomainSync.ts`, `EnterpriseRoutes.ts`, `packages/domain/src/Apis.api.ts`, `PublicRest.api.ts`). Authenticated callers may belong to one workspace and attempt cross-workspace access or privilege escalation across roles (`owner`, `admin`, `editor`, `viewer`, `reviewer`).
- **Authentication, sessions, API keys, OAuth 2.1, and Enterprise SSO**: Better Auth sessions, 2FA, scoped API keys, OAuth 2.1 clients, and SAML/OIDC flows (`packages/server/src/auth/AuthService.ts`, `EnterpriseAuth.ts`, `packages/domain/src/access/`).
- **Remote MCP server (`/mcp`)**: Tool calls from AI agents (`packages/server/src/mcp/PealMcpServer.ts`, `pealMcpExpose` in `packages/domain/src/Apis.api.ts`). Tool arguments must be treated as untrusted / prompt-injection-controlled. A core safety invariant is that human-owner-only paid ads commands (`ApproveAdChange`, `RejectAdChange`, `RollbackAdChange`, `ConfigureAdAccountWrites`) and destructive workspace/billing commands (`EraseWorkspace`, `CancelSubscription`, `RemovePaymentMethod`) must never be reachable by AI agents or non-human credentials.
- **Unauthenticated public visitor routes (`/review/:token`, `/connect/:token`)**: Token-gated agency approval batches and zero-password client OAuth connect flows (`packages/server/src/http/PublicVisitorRoutes.ts`, `packages/domain/src/reviews/ReviewBatch.aggregate.ts`, `packages/domain/src/accounts/ConnectLink.aggregate.ts`). Token guessing, replay, revocation bypass, scope widening, or open redirects on OAuth return URLs are in scope.
- **OAuth connect callbacks & TokenVault**: Provider callbacks (`packages/server/src/http/OAuthConnectRoutes.ts`, `packages/server/src/http/oauth/`) and AES-GCM credential storage (`packages/server/src/auth/TokenVault.ts`). CSRF/state fixation, PKCE bypass, open redirect leaking authorization codes, or decryption/cross-workspace exposure of stored tokens are in scope.
- **Inbound third-party webhooks**: Stripe billing webhooks (`packages/server/src/billing/StripeWebhook.ts`), Meta data deletion signed requests (`packages/server/src/http/MetaDataDeletionRoutes.ts`), and Resend email webhooks (`packages/server/src/http/`). Signature verification bypass, replay, or forged erasure/entitlement changes are in scope.
- **Outbound HTTP, media fetch, and customer webhooks**: `packages/server/src/outbound/PublicHttp.ts`, `packages/server/src/workers/WebhookDeliveryWorker.ts`, and `packages/server/src/adapters/social/MediaFetch.ts`. User-supplied webhook URLs and external media URLs must not reach private, loopback, link-local, or cloud metadata addresses (including via redirects, IPv4/IPv6 encoding tricks, or DNS rebinding), nor cause unbounded response buffering.
- **Media uploads & object storage**: `packages/server/src/media/MediaStorage.ts` and `packages/domain/src/publishing/MediaAsset.aggregate.ts`. Object key traversal, cross-workspace object access, presigned URL abuse, or MIME/size enforcement bypasses are in scope.
- **Paid ads safety & spend ceilings**: `packages/domain/src/ads/AdAccount.aggregate.ts`, `AdChangeProposal.aggregate.ts`, and `packages/server/src/adapters/ads/`. Bypassing owner-configured write permissions, spend caps, approval state transitions, or target resource ownership checks (e.g., mutating a campaign belonging to another ad account) is in scope.
- **Encrypted PostgreSQL backups & restore**: `packages/server/src/backup/` (`BackupCrypto.ts`, `Backup.ts`, `Restore.ts`, `BackupStore.ts`). Weak key derivation, authentication tag bypass, path traversal on restore, or plaintext leakage are in scope.
- **Web application & CLI**: `packages/app/` (Effect UI SPA), `packages/ui/`, `packages/emails/`, and `packages/cli/` (`@peal-social/cli`). XSS, CSRF, unsafe URL/HTML rendering, token leakage in browser storage/URLs, or CLI credential exposure and injection are in scope.

## Components that matter most / least

- **Most important**: `packages/server/src/` (especially `auth/`, `http/`, `outbound/`, `mcp/`, `media/`, `billing/`, `backup/`, `workers/`, and `adapters/`), `packages/domain/src/` (especially `shared/Authorization.ts`, `access/`, `accounts/`, `ads/`, `billing/`, `publishing/`, `reviews/`), `packages/shared/src/` (schemas, webhook verification, post/media validation), `packages/app/src/`, `packages/cli/src/`, and `packages/emails/src/`.
- **Less important (still in scope)**: `packages/ui/src/` (shared UI primitives and Astro marketing blocks), `packages/site/` (documentation and marketing site), `packages/sdk/` (OpenAPI exporter and contract checks), and `packages/skills/` (agent skill manifests).
- **Out of scope**:
  - `.repos/` (read-only vendored reference repositories, never shipped or imported by workspace packages) and `.trail/`.
  - Internal build/lint/test tooling (`packages/oxlint/`, `packages/utils/`, `packages/e2e/`) and deployment definitions (`packages/stacks/`).
  - Test fixtures, synthetic examples, and sample code (as noted in `SECURITY.md`).
  - Vulnerabilities residing exclusively in third-party dependencies unless Peal code makes them specifically reachable or misconfigures them.

## How to exercise it

Peal runs and tests completely offline from `/src` without an external database, Docker daemon, or third-party credentials:

- Full workspace unit tests (uses `bun:test` with in-memory stores):
  `bun run test:unit`
- Targeted security and hardening suites in `packages/server`:
  `bun test --preload ./packages/utils/src/test-preload.ts packages/server/test/security-and-ssrf.test.ts packages/server/test/public-rest-security.test.ts packages/server/test/enterprise-auth-security.test.ts packages/server/test/auth-2fa-and-delete-user.test.ts packages/server/test/ads-safety.test.ts packages/server/test/billing-hardening.test.ts packages/server/test/mcp-and-http.test.ts packages/server/test/backup-crypto.pbt.test.ts packages/server/test/observability-redaction.test.ts`
- Domain authorization and workflow story tests:
  `bun run --cwd packages/domain test`
- Formal Z3 SMT invariant proofs for domain aggregates:
  `bun run test:prove`
- Seeded concurrent model tests (Tear):
  `bun run test:tear`
- Static checks and typechecking:
  `bun run check` and `bun run typecheck`

## How you rate severity

- **Critical**:
  - Unauthenticated remote code execution or arbitrary file read/write on the server.
  - Authentication bypass or session forgery allowing access to arbitrary accounts or workspaces.
  - Cross-workspace tenant isolation failure (reading or mutating another workspace's posts, media, webhooks, analytics, ad accounts, or decrypted OAuth credentials).
  - Decryption, leakage, or unauthorized use of `TokenVault` secrets or encrypted database backups.
  - Bypass of the human-only safety boundary allowing an AI agent / MCP client or API key to approve/execute/rollback paid ad changes, enable ad writes, erase a workspace, or modify billing.
  - Forged Stripe billing webhooks or Meta data deletion requests accepted as valid and triggering unauthorized plan upgrades or account/workspace erasure.
  - Full-read SSRF reaching loopback, private networks, or cloud instance metadata endpoints.
- **High**:
  - Post-authentication privilege escalation within a workspace (e.g., `viewer`, `editor`, or `reviewer` performing `admin` or `owner` actions).
  - Stored or reflected XSS in `packages/app`, public `/review/:token` or `/connect/:token` pages, or email HTML templates leading to session/token theft.
  - CSRF on state-changing cookie-authenticated endpoints.
  - OAuth callback state/PKCE bypass, account takeover via OAuth linking, or open redirect leaking authorization codes/tokens.
  - Blind SSRF or DNS rebinding bypassing `packages/server/src/outbound/PublicHttp.ts`.
  - Bypass of paid ads spend caps, daily/lifetime budget limits, or target campaign ownership checks.
  - Object key traversal or unauthorized presigned URL generation in `MediaStorage`.
  - Use of revoked or expired `ReviewBatch` or `ConnectLink` tokens to read data or submit decisions/connections.
- **Medium**:
  - Single-request denial of service against server HTTP endpoints (unbounded memory allocation, ReDoS, missing payload limits, or worker crash loops triggered by untrusted input).
  - Secret, OAuth token, or sensitive PII leakage into structured logs, metrics, traces, or error responses.
  - Non-constant-time comparison of HMAC signatures, webhook secrets, or bearer tokens.
  - Authorization or validation gaps that require non-default configuration or specific race conditions.
- **Low**:
  - Missing defense-in-depth HTTP headers, minor information disclosure (e.g., user/workspace ID existence without sensitive data), or issues requiring operator misconfiguration.

## Anything to leave alone

- `PEAL_ENABLE_DEV_SEED` is a local development and test flag that is explicitly blocked when `NODE_ENV=production`; do not report its dev-only behavior unless it can be bypassed in production.
- Missing TLS termination inside `packages/server`: Peal is designed to run behind a TLS-terminating reverse proxy in both cloud and self-hosted deployments.
- Do not report that in-memory test doubles (`MediaStorageMemory`, in-memory stores) lack production persistence or encryption unless they can be triggered in production mode.
- Example credentials, placeholder secrets, and test fixtures in test files or documentation are synthetic by design (see `SECURITY.md`).
