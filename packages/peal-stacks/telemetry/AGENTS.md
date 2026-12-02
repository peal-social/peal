# The Telemetry stack

What Peal holds at Axiom, as an Alchemy stack on `@alchemy.run/axiom`
with one stage, `peal`, its state in Cloudflare's encrypted store:

- three datasets, one per OpenTelemetry signal (`peal-traces`,
  `peal-logs`, `peal-metrics`), which the sandbox and production share:
  each record names its stage in the resource attribute
  `deployment.environment.name`, which the App stack's collector adds
  (`peal-server/Docker/CollectorConfig`);
- one ingest token per stage that sends (`peal-sandbox-ingest`,
  `peal-production-ingest`), which may write to those three datasets and
  do nothing else. The App stack's server stages read theirs from this
  stack's outputs (`ingestTokens`), as they read the Environment stack's,
  and give it to their collector in its service's environment;
- production's alerts: an email notifier to hello@peal.social, a Slack
  notifier when the deploy is given `SLACK_ALERTS_WEBHOOK_URL`, a Claude
  Code routine notifier when it is given `CLAUDE_ROUTINE_ID` and
  `CLAUDE_ROUTINE_TOKEN`, and the three monitors of `src/Monitors.ts`.

`src/Settings.ts` holds the names, the edge and the retention, all
public; `src/Telemetry.ts` is the program; `alchemy.run.ts` the stack,
which refuses any stage but `peal`. Tests never reach Axiom:
`test/Recording.ts` plans and applies the program against recording
providers, and `test/Telemetry.test.ts` pins what it makes.

## Axiom's free plan

Peal is on Axiom's free (Personal) plan, whose limits
(https://axiom.co/docs/reference/limits, read 2026-12-02) shape the
stack: 3 datasets, 3 monitors, notifiers by email, Discord or Slack, 30
days of retention at most, 500 GB loaded and 25 GB stored a month, 256
fields per dataset. So:

- **One set of datasets for every stage**, not one per stage.
- **Retention** is the privacy policy's (`peal-contract/data-processing`:
  traces 14 days, server logs and metrics 30), never more than 30 days:
  the test fails if a dataset would keep longer than the policy says.
- **Fields.** A log annotation becomes a field of the logs dataset: never
  annotate a log with a name that grows without bound.
- **Notifiers**: email, Slack, and the Claude Code routine ("Peal · Axiom
  alert", on the owner's claude.ai account), which `FailingRequests` and
  `ErrorLogs` wake through its API trigger (`wakesRoutine`) to read the
  datasets and investigate; never `Silent`, which leaves it nothing to
  read. Axiom sends the routine a fixed text of its own, which Peal does
  not template.
- **Monitors, production only**, the three that matter most of the twelve
  rules Grafana runs, all in APL (Axiom's metrics language is a preview):
  - `Silent`, the dead man's switch: no span and no log line from
    production for 15 minutes (`alertOnNoData`). The runners' crons run
    every minute, so a running stage always reports.
  - `FailingRequests`: at least 5 of the Api's answers with a 5xx in 5
    minutes, 5 minutes in a row (Grafana's `peal-api-failing-requests`).
  - `ErrorLogs`: more than 5 errors logged by the Api and the runners in
    10 minutes, the web app's reports left out (Grafana's
    `peal-error-logs`).

### What is not watched

While Grafana runs beside Axiom, it keeps alerting on all twelve rules,
to Telegram and Slack, and the Uptime stack's Gatus keeps watching both
stages from outside, alerting Telegram and Slack, with Grafana's
heartbeat. Once Grafana goes, these have no monitor at Axiom: publishing
late or failing (`domain.lag`, `domain.runs`), a cron that stopped, the
disk and the memory, a degraded RAID array or a failing disk, and the
backups (stale or failing); the sandbox has none at all, and nothing
reaches Telegram from Axiom (it has no Telegram notifier). The dead man's
switch and the error logs catch part of it: a stage that stops reporting,
and whatever fails loudly enough to log an error.

## Deploying

- **Credentials.** Axiom from `AXIOM_TOKEN`, production's deploy token (an
  advanced API token: datasets, API tokens, monitors and notifiers, and
  ingest and query on every dataset), Slack's webhook from
  `SLACK_ALERTS_WEBHOOK_URL`, and the Claude Code routine's trigger from
  `CLAUDE_ROUTINE_ID` (`trig_…`) and `CLAUDE_ROUTINE_TOKEN` (Proton Pass
  item `Claude routine · Axiom alert`, folder Production), all resolved
  from Proton Pass by `pass-cli run --env-file telemetry.pass.env` into
  the run's environment alone. Each notifier but email is optional: a
  deploy without its settings makes none.
  Never set `AXIOM_URL` or `AXIOM_ORG_ID`: the management API is
  `https://api.axiom.co` for every edge, and an org id makes the token a
  personal one. The state is reached through the profile `peal`'s
  Cloudflare sign-in.
- **Secrets in the state.** The ingest tokens (Axiom shows each only once),
  Slack's webhook and the routine's token are kept, `Redacted`, in the stack's encrypted
  state: never `alchemy state read … --reveal` them into a terminal. A
  lost state means new tokens: deploy this stack, then each App stage.
  Changing a token's props replaces it, which rotates it; so does renaming
  it.
- **Commands**, from this folder, each with `--profile peal`: `pass-cli run
  --env-file telemetry.pass.env -- bunx alchemy plan --stage peal`, then
  `… deploy --stage peal` once the plan holds what you meant.
- **Order.** This stack first, then the sandbox's App stage, then
  production's: a server stage reads its token from here.
- **The edge.** The privacy policy says the datasets are in Frankfurt.
  The deploy fails, before any token is minted, when Axiom put a dataset
  on another edge than `edgeUrl`: the organisation's default edge, chosen
  when it was made, must be EU Central 1.

## After the first deploy

Read these on the sandbox's records, in Axiom's console, before
production's alerts are trusted, and correct `stageField` (`Settings.ts`)
or `logAttribute` (`Monitors.ts`) if they differ:

- where the stage lands: `resource.deployment.environment.name`;
- where a log's annotation lands: `attributes.http.status` on an
  `answered` line;
- that `body`, `service.name` and `severity_number` are the log's fields;
- that an idle sandbox still reports a span or a log every few minutes,
  or the dead man's switch would alert on a quiet night.
