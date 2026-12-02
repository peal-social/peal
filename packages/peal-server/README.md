# peal-server

The server that hosts every domain model: the Drizzle stores and their migrations, the adapters of the models' ports, what each model tells the others, the public API's handlers, the redirect, the staff routes, MCP, a local entry, and the runtime classes the App stack deploys (`src/Docker/`). It exports its telemetry over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. On the App stack it sends to the stack's collector, where the stage runs one.

The layout, the dependency rule and how to run and test it are in [`packages/peal-domain/README.md`](../peal-domain/README.md); the rules for changing it in [`AGENTS.md`](AGENTS.md).

## What the models reach outside the server

`src/Outside.ts` gives the models what they reach outside: in memory with fakes for the tests and the local entry (`outsideInMemory`), or from the settings on a stage (`OutsideFromConfig`).

| Port | Model | Implemented by |
| --- | --- | --- |
| `Pricing` | billing | `Billing/PricingLive.ts`: `peal-contract`'s rate card; billing off without `STRIPE_SECRET_KEY` |
| `Payments` | billing | `Billing/StripePayments.ts` with `STRIPE_SECRET_KEY`, else `Billing/MemoryPayments.ts` |
| `Tokens` | social accounts | `SocialAccounts/TokensLive.ts` over `TokenVault` (AES-256-GCM, `PEAL_TOKEN_KEYS`, `social_accounts.tokens`) |
| `Gate` | social accounts | the `SocialAccountGate` cluster entity on a stage, `MemoryGate` in one process |
| `Bucket`, `Signer` | media | `Media/S3Bucket.ts` when `PEAL_S3_ENDPOINT` is set (deletes guarded by the folder's owner marker), else in memory |
| `Probe` | media | `Media/FileProbe.ts`: sharp for images, the PDF reader, ffprobe for video and audio |
| `Platform` | publishing | `Publishing/PlatformLive.ts`: the gate, social accounts' `Access`, the vault and the platform adapters (Bluesky and Mastodon, `src/Platforms/`; the fake with `PEAL_FAKE_PLATFORM=on`) |
| `FeedReader` | publishing | `Publishing/FeedReaderLive.ts`, over the guarded client |
| `InboxPlatforms`, `Reader`, `SiteAdapters`, `NetworkAdapters` | inbox, analytics, blogs, ads | the fakes only, with `PEAL_FAKE_PLATFORM=on`; none on a server |
| `Mailer` | notifications, access | `Mail/MailerLive.ts`: Resend with `RESEND_API_KEY`, SMTP with `SMTP_URL`, else in memory |
| `Announcements` | every model that announces | `src/<Model>/Announcements.ts`: webhook events, notices, the inbox's and analytics' commands |
| `Erasure` | access | `Access/ErasureLive.ts`: each model's erasure, in order, and Better Auth |

With `PEAL_TEST_ROUTES=on`, `src/TestRoutes.ts` and `src/TestFakes.ts` stand in for a platform's sign-in and drive the fakes (the platform, the inbox, the site, the receivers, the ad network, a job run now). `bun scripts/flow.ts <url>` drives one person's whole flow against such a server (`test/Flow.test.ts` proves it in process, in memory and on Postgres).

## Deploy

The server runs on Docker swarm through the App stack, `packages/peal-stacks/app` ([its guide](../peal-stacks/app/AGENTS.md)): `bun nx run peal-stacks-app:deploy` deploys this checkout's own stage, and prints the Api's address as `url`. What the stack runs lives here, in `src/Docker/`:

- `Settings.ts`, `RunnerSettings.ts`: what each kind of stage does, and the settings bound onto the runners.
- `Engine.ts`: the swarm every resource lands on, and where a server's stage names its engine.
- `Postgres.ts`: Postgres (production's image, with pgBackRest), its volume, network and password, given to the cluster as its database.
- `Peal.ts`: the cluster's pool of runners, and the models as the runners and the Api host them.
- `PealApi.ts`: every route, as a swarm service in front of the pool.
- `Crons.ts` and `Crons/`: one cluster cron per scheduled job.
- `packages/peal-docker/runtime.Dockerfile`: the image the Api and the runners run on, with sharp and ffprobe.

`bun scripts/drive.ts <url>` checks a deployed stack end to end, and `bun scripts/key.ts <url> <file>` makes a synthetic owner and an API key for trying `peal` or `/mcp` against it.
