# peal-contract

The public HTTP API over the domain models, plus the plain value modules read by `peal-site`, `peal-docs` and `peal-ui` (see [README](README.md) and [`packages/peal-domain/README.md`](../peal-domain/README.md)).

- **Dependencies & shared constants:** depends only on `peal-domain-shared` and `effect`, never on a model. When the API shares a constant with a model (page size, day range, retention period), declare it here and pair it in `packages/peal-server/test/Contract.test.ts`.
- **Loose platform options & time zones:** keep platform options (open record) and time zones (string) loose in the contract; the server decodes them with each model's schema and returns `InvalidRequest` with the failing path.
- **Errors & undeclared rejections:** use model vocabulary prefixed where ambiguous (`SocialAccountNotFound`, `MediaNotFound`, `ConnectLinkNotFound`), styled like `Errors.ts` with HTTP statuses. Every endpoint **must declare every rejection it can return** — the server turns any undeclared rejection into a `500`.
- **OpenAPI rules:** every endpoint lives under `/api/v1`, takes `Peal-Workspace`, and mutating endpoints take `Idempotency-Key`. `test/OpenApi.test.ts` enforces these and fails if `out/openapi.json` is stale.
- **Regeneration & versioning:** contract changes must regenerate the OpenAPI doc and SDK in the same change via `bun nx run peal-sdk:generate` (which runs `peal-contract:generate` first). Mark retired endpoints with `Deprecation.ts` before removal; breaking changes for live users require a new version day in `Version.ts`.
- **Plain value modules:** keep kebab-case plain TypeScript files (`rate-card`, `data-processing`, `platform`, etc.) imported by path from site, docs and `peal-ui`. Changes to `rate-card` or `data-processing` must also update the site/docs pages that render them.
