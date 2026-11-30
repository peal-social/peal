# peal-server

The server that hosts every domain model: the Drizzle stores and their migrations, the public API's handlers, the redirect, the staff routes, MCP, a local entry, and the runtime classes the App stack deploys (`src/Docker/`). It exports its telemetry over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and `grafana/domain-models.json` is the models' dashboard.

The layout, the dependency rule and how to run and test it are in [`packages/peal-domain/README.md`](../peal-domain/README.md).

## What one model asks of another

Billing, social accounts, media and publishing are hosted beside short links, audit logs and access (`src/PealLive.ts`), each over the one platform and kept apart, and each member Api at `/rpc/<api>`. What one model declares it needs is implemented here with the other model's in-process internal client:

| Port | Model | Implemented by | Today |
| --- | --- | --- | --- |
| `Pricing` | billing | `Billing/PricingLive.ts`: `peal-contract`'s rate card; billing off without `STRIPE_SECRET_KEY` | real |
| `Payments` | billing | `Billing/MemoryPayments.ts` | memory |
| `Allowance` | social accounts | `SocialAccounts/AllowanceLive.ts`: billing's `ReservePlace`, `ReleasePlace`, `TransferPlace` | real |
| `Tokens` | social accounts | `SocialAccounts/TokensLive.ts` over `TokenVault` (AES-256-GCM, `PEAL_TOKEN_KEYS`, `social_accounts.tokens`) | real; renewals only through an adapter |
| `Gate` | social accounts | `MemoryGate`, one process | simple |
| `Allowance` (middleware) | media | `Media/AllowanceLive.ts`: billing's `Limits` and the media index | real |
| `Bucket`, `Signer` | media | `Media/S3Bucket.ts` (`@distilled.cloud/s3`) when `PEAL_S3_ENDPOINT` is set, else `MemoryBucket` and `LocalSigner` | real or memory |
| `Probe` | media | `Media/MemoryProbe.ts`: PNG sizes only | simple |
| `Attachments` | media | `Media/AttachmentsLive.ts`: logs only | simple |
| `MonthlyAllowance`, `Allowance` | publishing | `Publishing/AllowanceLive.ts`: billing's `posts` meter and `publishing.claims` | real |
| `Platform` | publishing | `Publishing/PlatformLive.ts`: the gate, social accounts' `Access`, the vault and the platform adapters (only the fake one exists) | real, no platform |
| `Files` | publishing | `Publishing/FilesLive.ts`: media's `HoldAsset` and `ReleaseAsset` | real |
| `LookUp`, `Directory` | publishing | `Publishing/DirectoryLive.ts`: social accounts' `Access` and media's `Delivery` | real |

With `PEAL_TEST_ROUTES=on`, `/test/connect`, `/test/platform` and `PUT /test/bucket/<key>` stand in for a platform's sign-in, the fake platform's controls and the in-memory bucket (`src/TestRoutes.ts`). `bun scripts/flow.ts <url>` drives one person's whole flow against such a server (`test/Flow.test.ts` proves it in process, in memory and on Postgres).

## Deploy

The server runs on Docker swarm through the App stack, `packages/peal-stacks/app` ([its guide](../peal-stacks/app/AGENTS.md)): `bun nx run peal-stacks-app:deploy` deploys this checkout's own stage, and prints the Api's address as `url`. What the stack runs lives here, in `src/Docker/`:

- `Engine.ts`: the swarm every resource lands on, and where a server's stage names its engine.
- `Postgres.ts`: Postgres (production's image, with pgBackRest), its volume, network and password, given to the cluster as its database.
- `Peal.ts`: the cluster's pool of runners, and the models as the runners and the Api host them.
- `PealApi.ts`: every route, as a swarm service in front of the pool.

`bun scripts/drive.ts <url>` checks a deployed stack end to end, and `bun scripts/key.ts <url> <file>` makes a synthetic owner and an API key for trying `peal` or `/mcp` against it.
