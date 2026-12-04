# Live Verification, Deploy Order & Cost/Privacy Checks

## Deploy sequence

1. Always run `plan` before `deploy`, and ship to `sandbox` before `production`.
2. Order across stacks: `packages/peal-stacks/telemetry` -> `packages/peal-stacks/servers` -> `packages/peal-stacks/app` -> `packages/peal-stacks/uptime`.
3. Never set `AXIOM_URL` or `AXIOM_ORG_ID` when calling Axiom management APIs from the telemetry stack (the stack pins the EU edge directly).
4. Use `sh scripts/sandbox.sh plan|deploy` and `sh scripts/production.sh plan|deploy|smoke` (only `production.sh` has a `smoke` subcommand).
5. Deploy `packages/peal-stacks/uptime` via Varlock (`.env.peal`) so optional Slack/Telegram alert env vars are preserved.
6. Never print tokens or pass `--reveal` in logs/terminals; treat Telegram Bot API webhook URLs in Axiom/Alchemy state as secrets.

## Post-deploy live verification

1. **Swarm & collector health (read-only SSH):** Confirm services are running and the OTel collector logs zero exporter errors or dropped batches.
2. **Axiom EU APL checks:** Query `peal-<stage>-traces` and `peal-<stage>-logs` at `https://eu-central-1.aws.edge.axiom.co` to confirm fresh spans/logs carry `service.name` and `service.version`, and that dark paths (`/api/health`, `/api/ready`, `/l/*`, `/api/notifications/weekly-digest/unsubscribe/*`) emit nothing.
3. **Axiom EU MPL checks:** Query `https://eu-central-1.aws.edge.axiom.co/v1/query/_mpl` against `peal-<stage>-metrics` to confirm fresh `peal.http.requests`, `peal.cron.runs`, host, Postgres, and collector metrics.
4. **PostHog EU source maps:** Confirm symbol sets uploaded for the release and that requesting `*.js.map` from the live web origin returns `404`.
5. **Audit live data before changing thresholds or sampling:** Check actual 7-day ingest MB/h and p95 distributions in Axiom before altering monitor thresholds or `PEAL_TELEMETRY_TRACE_SAMPLE_PCT`.
