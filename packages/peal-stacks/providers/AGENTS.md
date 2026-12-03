# Providers

`peal-stacks-providers`: private deploy-time Alchemy providers for services with a `@distilled.cloud` SDK and no `@alchemy.run/*` package.

| Service | Resources | SDK |
| --- | --- | --- |
| `PostHog` | `ProjectSettings` | `@distilled.cloud/posthog` |
| `Resend` | `Domain`, `ApiKey` | `@distilled.cloud/resend` |

Each service folder mirrors a standalone Alchemy provider package (`src/<Service>/<Resource>.ts`, `Providers.ts`, `AuthProvider.ts`, `Credentials.ts`, `Contributions.ts`) so it can be extracted unchanged.

## Rules

- **SDK only:** Every API call goes through the `@distilled.cloud/*` SDK with typed `catchTag` error handling — never raw HTTP. If the SDK lacks an operation, omit it and document why in JSDoc.
- **Reconcilers:** Observe, ensure, and sync only drifted fields. Must handle adoption (no state), existing state, and interrupted/partial runs; `delete` must be idempotent. Use ownership markers where needed, or `Unowned` for pre-existing named resources (e.g., Resend domains).
- **Auth:** Reads keys from the Alchemy profile (`alchemy profile edit --add PostHog` / `--add Resend`) or `POSTHOG_API_KEY` / `RESEND_API_KEY` in CI.
- **Tests:** Never hit live accounts. `test/Engine.ts` runs Alchemy plan/apply with in-memory state against local HTTP fakes in `test/FakeApi.ts`.
