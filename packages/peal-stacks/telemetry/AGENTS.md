# peal-stacks-telemetry

Axiom EU datasets, ingest tokens, notifiers, monitors, and dashboards. EU residency, retention cap alignment, monitor/dashboard signal contracts, no sandbox Claude routine, and zero-PII notifier templates are enforced by `test/Telemetry.test.ts` and `peal-server/test/{MonitoredSignals,ServerInvariants}.test.ts`.

## Operational judgment

- Deploy `telemetry` before `app`. Rotating `ingestToken` requires redeploying `app`.
- Never set `AXIOM_URL` or `AXIOM_ORG_ID` when running this stack (it pins EU Central 1 directly).
- Treat Axiom console / Alchemy state attributes containing Telegram Bot API webhook URLs as secrets (never `--reveal`; rotate via BotFather if leaked).
- Follow [`.agents/skills/peal-obs/SKILL.md`](../../../.agents/skills/peal-obs/SKILL.md) for live verification and ingest budget checks.
