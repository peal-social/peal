# The Telemetry stack

`peal-stacks-telemetry`: Axiom datasets, scoped ingest tokens, notifiers, and 14 threshold monitors (`@alchemy.run/axiom`, Axiom Cloud paid plan with $25/mo cap) for stages `sandbox` and `production`. Self-hosters do not deploy this stack.

- **Stage guard & deploy order:** Refuses any stage except `sandbox` and `production`. Deploy **before** `app` of the same stage (`app` reads `ingestToken` from outputs).
- **Per-stage resources:** 3 OTel datasets (`peal-<stage>-{traces,logs,metrics}`), 1 scoped ingest token (`peal-<stage>-ingest`), notifiers (Slack, Telegram custom webhook, and Claude Code routine on production only), and monitors (`src/Monitors.ts`).
- **Privacy & retention invariants:**
  - Retention must not exceed `peal-contract/data-processing` (traces 14 days, logs/metrics 30 days; enforced by tests).
  - **EU Central 1 guard:** Deploy fails before minting tokens if Axiom places any dataset outside `edgeUrl` (Frankfurt).
  - Never annotate logs with unbounded field names (every log annotation becomes a dataset field).
  - Never send charts or PII to Slack or Telegram (both store data outside the EU). `sandbox` never creates or wakes the Claude Code routine, even if routine env vars are set.
- **Secret handling:**
  - Telegram's Bot API puts the bot token in the webhook URL path. The program passes `Redacted`, but Axiom's read-back stores the URL in clear in Axiom's console and in stage state attributes — treat both as secret, never run `alchemy state read … --reveal` in a terminal, and rotate via BotFather if leaked.
  - **Never set `AXIOM_URL` or `AXIOM_ORG_ID`:** The management API is always `https://api.axiom.co`, and setting an org ID turns the token into a personal token.
  - Rotating `ingestToken` (changing props, renaming, or losing state) requires redeploying the matching `app` stage.
- **Signal coupling & monitoring limits:**
  - `peal-server/test/MonitoredSignals.test.ts` pins every metric, cron, and log field read by `src/Monitors.ts` — rename together.
  - Known gaps: Postgres outages are caught by `uptime` (`/api/ready`) and `silent`, not `failing-requests`; publishing monitors have no series until a post publishes; `offset`-based cron/backup monitors don't alert on fresh datasets for their first 2–26h (`backups-unreported` covers backups after 1h).
- **Config codegen:** `src/Env.generated.ts` (uncommitted) is generated from `.env.schema` entries tagged `program` via `bun nx run peal-stacks-telemetry:typegen` (runs before typecheck).
- **Tests:** `test/Recording.ts` + `test/Telemetry.test.ts` pin every resource without calling Axiom.

## Deploying

```sh
cd packages/peal-stacks/telemetry
ALCHEMY_STAGE=sandbox bunx varlock run --inject vars -- alchemy plan --profile peal
ALCHEMY_STAGE=sandbox bunx varlock run --inject vars -- alchemy deploy --profile peal
```
