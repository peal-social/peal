# peal-contract

Public HTTP API (`HttpApi` -> `out/openapi.json`) and plain kebab-case value modules (`rate-card`, `data-processing`, `platform`). Dependency boundary (`peal-domain-shared` + `effect` only), OpenAPI rules (`test/OpenApi.test.ts`), domain constant sync (`peal-server/test/Contract.test.ts`), and SDK regeneration (`peal-sdk/test/generated.test.ts`) are enforced by tests.

## Judgment

- Keep platform options (open record) and time zones (`string`) intentionally loose in the contract so the server decodes them with domain schemas and returns `InvalidRequest` with the failing path.
- Prefix ambiguous error names (`SocialAccountNotFound`, `MediaNotFound`, `ConnectLinkNotFound`).
- Mark retired endpoints in `Deprecation.ts` before removal; breaking changes for live users require a new version day in `Version.ts`.
- Changes to `rate-card` or `data-processing` must update the site/docs pages that render them.
