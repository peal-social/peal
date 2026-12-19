# Custom SDK Wrappers (`.fernignore` Blueprints)

Peal generates its external Apache-2.0 TypeScript (`peal-social/peal-typescript-sdk`) and Python (`peal-social/peal-python-sdk`) SDKs with Fern from `packages/sdk/fern/sdk-config.yml` and `packages/sdk/fern/openapi/openapi.json`.

To match best-in-class Fern SDK ergonomics (clean resource namespaces, `PEAL_API_KEY` and `PEAL_BASE_URL` environment fallbacks, `maxRetries`, `timeoutInSeconds`, `abortSignal`, `.withRawResponse()`, SSE `Stream`/`AsyncStream` iterators, sync `Peal` + async `AsyncPeal` Python clients, and zero-dependency Standard Webhooks HMAC-SHA256 verification), each external SDK repository layers a tiny `.fernignore`d wrapper over Fern's generated client:

## TypeScript (`@peal-social/sdk`)

- `typescript/.fernignore` — protects `src/wrapper/`, `src/index.ts`, `tests/custom/`, `LICENSE`, `NOTICE`.
- `typescript/webhooks.ts` — pure Web Crypto API Standard Webhooks HMAC-SHA256 verification (`verifyStandardWebhookSignature`, `constructStandardWebhookEvent`) compatible with Node 18+, Bun, Deno, and Cloudflare Workers.
- `typescript/PealClient.ts.template` — extends Fern's generated `PealClient` with `PEAL_API_KEY` + `PEAL_BASE_URL` fallbacks and `client.webhooks.constructEvent(...)`.

## Python (`peal-social`)

- `python/.fernignore` — protects `src/peal_social/client.py`, `src/peal_social/webhooks_custom.py`, `tests/custom/`, `LICENSE`, `NOTICE`.
- `python/webhooks_custom.py` — stdlib-only (`hmac`, `hashlib`, `base64`) Standard Webhooks verification using `hmac.compare_digest`.
- `python/client.py` — `Peal(BasePeal)` and `AsyncPeal(AsyncBasePeal)` with `PEAL_API_KEY` + `PEAL_BASE_URL` fallbacks and `client.webhooks.construct_event(...)`.

Both verifiers are cryptographically tested against `@peal/server`'s `signStandardWebhook` implementation in `packages/sdk/test/fern-sdk-contract.test.ts`.
