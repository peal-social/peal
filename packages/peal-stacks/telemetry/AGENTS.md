# The Telemetry stack

What Peal holds at Axiom, as an Alchemy stack on `@alchemy.run/axiom`
with one stage per stage that sends, `sandbox` and `production`, its
state in Cloudflare's encrypted store. Each stage declares its own:

- three datasets, one per OpenTelemetry signal (`peal-<stage>-traces`,
  `peal-<stage>-logs`, `peal-<stage>-metrics`). Each record still names
  its stage in the resource attribute `deployment.environment.name`,
  which the App stack's collector adds
  (`peal-server/Docker/CollectorConfig`), but no query needs it;
- one ingest token (`peal-<stage>-ingest`), which may write to the
  stage's three datasets and do nothing else. The App stack's stage of
  the same kind reads it from this stage's outputs (`ingestToken`), as it
  reads the Environment stack's, and gives it to its collector in its
  service's environment;
- its notifiers: its own Slack channel and Telegram chat, and on
  production the Claude Code routine. No email;
- its monitors, `src/Monitors.ts`, the same on both stages.

`src/Settings.ts` holds each stage's names, edge, retention and
destinations, all public; `src/Telemetry.ts` is a stage's program;
`alchemy.run.ts` the stack, which refuses any stage but `sandbox` and
`production`. Tests never reach Axiom: `test/Recording.ts` plans and
applies the program against recording providers, and
`test/Telemetry.test.ts` pins what each stage makes.

A self-hoster does not deploy this stack: their App stage reads none of
it, and its collector sends to their own OTLP endpoint
(`PEAL_TELEMETRY_OTLP_ENDPOINT` and `PEAL_TELEMETRY_OTLP_HEADERS`, which
may name an Axiom dataset of their own and its token).

## Axiom's plan

Peal is on Axiom Cloud's paid plan, with a spending limit of 25 US
dollars a month, past which Axiom pauses rather than bills: 100
datasets, 500 monitors, every notifier. So:

- **Datasets per stage.** Six in all.
- **Retention** is the privacy policy's (`peal-contract/data-processing`:
  traces 14 days, server logs and metrics 30): the test fails if a
  dataset keeps anything longer than the policy says.
- **Fields.** A log annotation becomes a field of the logs dataset: never
  annotate a log with a name that grows without bound.
- **Notifiers.** Slack, Telegram and the Claude Code routine ("Peal ·
  Axiom alert", on the owner's claude.ai account), which production's
  failures wake through its API trigger (`wakesRoutine`) to read the
  datasets and investigate. No email: the owner reads Slack and Telegram.
  Axiom sends the routine a fixed text of its own, which Peal does not
  template. Slack and Telegram are sent the monitor's name, its state and
  (Telegram) the time only, and no monitor sends a chart: both keep what
  they are sent outside the European Union.
- **Telegram** has no notifier at Axiom: a custom webhook posts to the
  Bot API's `sendMessage` (`telegramWebhook` in `src/Telemetry.ts`), its
  body Axiom's Go template (`{{.Name}}`, `{{.Action}}`, `{{.Timestamp}}`,
  from Axiom's custom webhook page). The Bot API takes the bot's token in
  the URL's path, and Axiom's schema types the URL and the body as plain
  strings; the program passes both `Redacted` all the same (the client
  unwraps them when it sends), so the plan, `--detailed` included, shows
  `(redacted)` and the state keeps them as its other secrets. What Axiom
  answers is another matter: its notifier, read back after a deploy, holds
  the URL in clear, in Axiom's console and in the stage's state's
  attributes. Treat both as secret, and rotate the bot's token
  (BotFather) if either leaks.

## The monitors

Each stage runs fourteen threshold monitors: the twelve rules the App
stack's Grafana ran until 2026-12-02, each on the signal it read, with
its threshold and its wait, and two more. `peal-server`'s
`test/MonitoredSignals.test.ts` ties each name a monitor reads to what
reports it: rename a metric, a cron or a log line there and here
together. Logs are queried in APL; metrics in MPL, which Axiom offers as
a public preview.
Every monitor alerts its stage's Slack channel and Telegram chat; the
routine column is production's, as the sandbox never wakes the routine.

| Monitor | Reads | Fires | Routine |
| --- | --- | --- | --- |
| `silent` | spans and log lines | none for 15 minutes (no data alerts) | no |
| `failing-requests` | the Api's `answered` lines, `http.status` | at least 5 and more than 5% with a 5xx in 5 minutes, 5 runs in a row | yes |
| `error-logs` | the Api's and the runners' logs at error level, the web app's reports left out | more than 5 in 10 minutes | yes |
| `publishing-stalled` | `domain.lag` of `Dispatch` and `SendTarget`, 95th percentile | above 5 minutes, twice in 10 minutes | yes |
| `publishing-runs-failing` | `domain.runs` of the same, outcome not `ok` | more than 5 in 30 minutes | yes |
| `crons-stopped` | `peal.cron.last_success` of every cron but the daily ones | no run for 2 hours, twice in 10 minutes | yes |
| `daily-crons-stopped` | the same, `analyticsPurge`, `adsPurge` and `webhooksSettle` (`dailyCrons`) | no run for 26 hours | yes |
| `disk-almost-full` | the collector's `system.filesystem.usage` at `/` | under 10% free for 10 minutes | no |
| `memory-low` | the collector's `system.memory.usage` | under 10% free or reclaimable for 15 minutes | no |
| `raid-degraded` | `peal_host_raid_degraded` (production's dedicated server) | above 0 in the last report | no |
| `disk-failing` | `peal_host_disks_failing` (the same) | above 0 in the last report | no |
| `backup-stale` | `peal_backup_last_success_timestamp` | no backup finished for 25 hours | no |
| `backups-unreported` | the same | no report for an hour (no data alerts) | no |
| `backup-failed` | `peal_backup_last_failure_timestamp` against the last success | the failure is newer | no |

The routine is woken by failures that leave it logs, spans or metrics to
read; never by silence (nothing to read), by the disk, the memory, the
RAID or SMART (capacity and hardware, which the owner handles on the
server), or by the backups, whose reasons are in the scheduler's own
output, which Axiom never gets.

How the metrics rules read without Prometheus's `time()`:

- **A gauge that holds a time** (the crons', the backups') is compared with
  itself some hours before (`offset`): its newest value now minus its
  newest value then is zero when nothing finished in between. MPL's
  `map timestamp`, which would give the age, works in API queries only.
- **A new stage** has nothing to compare with for its first hours, which
  does not alert, as Grafana's rules did after a deploy. Its backups'
  silence is `backups-unreported`'s, which alerts when the scheduler
  reports nothing for an hour.
- **A gauge that stops** after a restart (a cron that never runs again
  in a new runner) leaves no series to compare, and is not caught once
  its last value leaves the window: Grafana kept a day of it.

These monitors are the stages' only alerting from inside: the App stack
keeps no telemetry store of its own since 2026-12-02. The Uptime stack's
Gatus watches both stages from outside, through Cloudflare as people
reach them; no stage sends it a heartbeat any more, as Axiom's dead man's
switch (`silent`) watches the records instead.

No rule was left out: every signal the twelve read reaches Axiom through
the collector. The disk, memory and RAID monitors have no data on a
stage that does not report them (the RAID and the disks on the sandbox's
cloud server), which does not alert.

## Known gaps

Found while the monitors were checked on real records (2026-12-02):

- **A database outage is the uptime monitor's.** When Postgres is down,
  the Api does not answer 5xx: it fails its start-up and the swarm
  restarts it, again and again, so it logs no `answered` line and
  `failing-requests` sees nothing. The uptime monitor's `api` check
  (`/api/ready`, from outside) alerts instead, and `silent` once the
  runners stop exporting too.
- **Publishing's monitors have data only once posts publish.**
  `publishing-stalled` and `publishing-runs-failing` read `domain.lag` and
  `domain.runs` of `Dispatch` and `SendTarget`, which exist only after a
  post has gone through them on the stage: a stage that publishes nothing
  has no series, which does not alert.
- **A new stage is silent on its crons and backups for hours.**
  `crons-stopped`, `daily-crons-stopped` and `backup-stale` compare a
  gauge with itself 2, 26 and 25 hours earlier (above): until a stage
  (or a Telemetry dataset made again) is that old, they have nothing to
  compare with and do not alert. `backups-unreported` covers the backups
  after an hour; nothing covers the crons in that time.

## Deploying

- **Credentials, per stage.** Each stage has its own deploy token in
  `AXIOM_TOKEN` (an advanced API token: datasets, API tokens, monitors and
  notifiers, and ingest and query on every dataset), its Slack webhook in
  `SLACK_ALERTS_WEBHOOK_URL`, its Telegram bot and chat in
  `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, and production the Claude Code routine's
  trigger in `CLAUDE_ROUTINE_ID` (`trig_…`) and `CLAUDE_ROUTINE_TOKEN`,
  all resolved from Proton Pass (vault Peal) by Varlock (varlock.dev)
  and its Proton Pass plugin, through the operator's `pass-cli` (`pass-cli
  login` first), into the run's environment alone. `.env.schema` declares
  them; `ALCHEMY_STAGE`, which Alchemy reads too, picks the stage's file
  of references:
  - `.env.sandbox`: items `Axiom deploy · sandbox`, `Slack alerts
    · sandbox` and `Telegram bot · sandbox` (folder Sandbox);
  - `.env.production`: items `Axiom · production`, `Slack alerts ·
    production`, `Telegram bot · production` (folder Production) and
    `Claude routine · Axiom alert`.
  Slack, Telegram and the routine are optional in the program: a deploy
  without their settings makes none. `varlock run` refuses to start when
  a reference does not resolve. The sandbox makes no routine notifier,
  even when its environment has the routine's settings.
- **The program's `Config`** is generated from the schema by Varlock's
  Effect plugin (`@generateEffectConfig`): `src/Env.generated.ts`, from
  the items tagged `program`, each sensitive one `Redacted`. It is not
  committed: `nx run peal-stacks-telemetry:typegen` (`varlock codegen`,
  which reads no secret) writes it, typecheck runs it first, and
  `varlock run` writes it again. A new setting the program reads: a line
  in `.env.schema` tagged `program`, its reference in each `.env.<stage>`,
  then `typegen`.
- Never set `AXIOM_URL` or `AXIOM_ORG_ID`: the management API is
  `https://api.axiom.co` for every edge, and an org id makes the token a
  personal one. The state is reached through the profile `peal`'s
  Cloudflare sign-in.
- **Secrets in the state.** The ingest token (Axiom shows it only once),
  Slack's webhook, Telegram's URL and body and the routine's token are kept, `Redacted`, in the
  stage's encrypted state: never `alchemy state read … --reveal` them into
  a terminal. A lost state means a new token: deploy the stage, then the
  App stage of the same kind. Changing a token's props replaces it, which
  rotates it; so does renaming it.
- **Commands**, from this folder, each with `--profile peal`:
  `ALCHEMY_STAGE=sandbox bunx varlock run --inject vars -- alchemy plan
  --profile peal`, then `… alchemy deploy --profile peal` once the plan
  holds what you meant; the same with `ALCHEMY_STAGE=production`.
  `--inject vars` keeps Varlock's blob of every value out of the
  processes alchemy starts. `ALCHEMY_STAGE=<stage> bunx varlock load
  --agent` shows what a stage resolves, redacted.
- **Order.** A Telemetry stage first, then the App stage of the same kind:
  it reads its token from here. The sandbox before production, so its
  records check the monitors (below).
- **The edge.** The privacy policy says the datasets are in Frankfurt.
  The deploy fails, before any token is minted, when Axiom put a dataset
  on another edge than `edgeUrl`: the organisation's default edge, chosen
  when it was made, must be EU Central 1.

## After the first deploy

Read these on the sandbox's records, in Axiom's console, before
production's alerts are trusted, and correct `Monitors.ts` where they
differ:

- where a log's annotation lands: `attributes.http.status` on an
  `answered` line (`logAttribute`);
- that `body`, `service.name` and `severity_number` are the log's fields;
- the metrics' names and tags as Axiom keeps them: `domain.lag` and
  `domain.runs` with `domain.consumer` and `domain.outcome`,
  `peal.cron.last_success` with `cron`, the backups' gauges, the
  collector's `system.filesystem.usage` (`mountpoint`, `state`) and
  `system.memory.usage` (`state`);
- each MPL monitor's query in the console's editor, over a day of the
  sandbox's metrics: each parsed against Axiom's demo datasets when it was
  written, none has run on Peal's own records yet;
- that an idle sandbox still reports a span or a log every few minutes,
  or the dead man's switch would alert on a quiet night.
