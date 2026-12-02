import type { TelemetrySettings } from "./Settings.ts";

/**
 * A log record's attribute (an annotation of Effect's log), as APL names it
 * in an OpenTelemetry logs dataset. Read it from one `answered` line of the
 * sandbox before production's alerts are trusted (AGENTS.md).
 */
export const logAttribute = (name: string) => `['attributes.${name}']`;

/** What a monitor reads: an APL query on events (logs, traces), or an MPL query on metrics. */
export type MonitorQuery = { readonly apl: string } | { readonly mpl: string };

/** One monitor, as Axiom's threshold monitor takes it. */
export interface MonitorSettings {
  /** The resource's logical id, kebab-case. */
  readonly id: string;
  /** The Grafana rule it ports (`peal-server/grafana/alerting/rules.yaml`), if any. */
  readonly ports: string | undefined;
  readonly title: string;
  readonly severity: "critical" | "warning";
  /** What to do, the severity first: the monitor's description at Axiom. */
  readonly description: string;
  readonly query: MonitorQuery;
  readonly operator: "Below" | "BelowOrEqual" | "AboveOrEqual" | "Above";
  readonly threshold: number;
  readonly intervalMinutes: number;
  readonly rangeMinutes: number;
  /** Runs out of the last `triggerFromNRuns` that must cross the threshold before it alerts. */
  readonly triggerAfterNPositiveResults: number;
  readonly triggerFromNRuns: number;
  readonly alertOnNoData: boolean;
  /**
   * Whether the alert also wakes the Claude Code routine, which reads the
   * datasets to investigate: a failure that leaves logs, spans or metrics
   * to read. Not silence, not capacity or hardware, and not the backups,
   * whose reasons are in the scheduler's own output, which Axiom never gets.
   */
  readonly wakesRoutine: boolean;
}

/** A dataset in APL, by its name. */
const apl = (name: string) => `['${name}']`;

/** A metric of a dataset in MPL. */
const mpl = (dataset: string, metric: string) => `\`${dataset}\`:\`${metric}\``;

/** Publishing's steps (`peal-domain-publishing`): the `Dispatch` policy and the `SendTarget` saga. */
export const publishingConsumers = ["Dispatch", "SendTarget"] as const;

/**
 * The crons that run once a day (`peal-server/Jobs`); every other cron
 * runs at least every hour. A new cron is watched hourly unless it joins
 * this list.
 */
export const dailyCrons = ["analyticsPurge", "adsPurge", "webhooksSettle"] as const;

const list = (values: ReadonlyArray<string>) => `[${values.map((value) => `"${value}"`).join(", ")}]`;

/**
 * Whether a gauge that holds a time in seconds moved forward in the last
 * `hours`: its newest value now, minus its newest value `hours` ago, by
 * the tags kept. Zero or less means nothing finished in between. Both
 * sides are reported constantly (an Effect gauge on every export, the
 * backups' scheduler every 10 minutes), so a short range reads the last.
 */
const advancedWithin = (source: string, filter: string, by: string, hours: number) =>
  [
    "(",
    `  ${source}`,
    ...(filter === "" ? [] : [`  | ${filter}`]),
    "  | align using max",
    `  | group ${by}using max,`,
    `  ${source}`,
    `  | offset -${hours}h`,
    ...(filter === "" ? [] : [`  | ${filter}`]),
    "  | align using max",
    `  | group ${by}using max`,
    ")",
    "| compute advanced using -",
  ].join("\n");

/** A host's gauge as a share: the states named over every state, at `/` for the filesystem. */
const share = (source: string, part: string, whole: string) =>
  [
    "(",
    `  ${source}`,
    `  | where ${part}`,
    "  | align to 5m using avg",
    "  | group using sum,",
    `  ${source}`,
    ...(whole === "" ? [] : [`  | where ${whole}`]),
    "  | align to 5m using avg",
    "  | group using sum",
    ")",
    "| compute share using /",
  ].join("\n");

/**
 * A stage's monitors: the twelve rules Grafana runs
 * (`peal-server/grafana/alerting/rules.yaml`), each on the signal it reads
 * there, plus the dead man's switch (`silent`) and the backups' silence
 * (`backups-unreported`, Grafana's "no data" on its stale-backup rule).
 * Logs in APL; metrics in MPL, which Axiom offers as a public preview:
 * each MPL query is checked on the sandbox's records before production's
 * are trusted (AGENTS.md, "After the first deploy").
 *
 * The datasets are the stage's own, so no query filters on the stage.
 */
export const monitorsOf = (settings: TelemetrySettings): ReadonlyArray<MonitorSettings> => {
  const { traces, logs, metrics } = settings.datasets;
  const metric = (name: string) => mpl(metrics.name, name);
  const consumers = `\`domain.consumer\` in ${list(publishingConsumers)}`;
  return [
    {
      id: "silent",
      ports: undefined,
      title: "The stage sends no telemetry",
      severity: "critical",
      description:
        "Critical. No span and no log line for 15 minutes: the stage, its collector or Axiom's ingest has stopped. Check the uptime monitor, then the collector's service.",
      query: {
        apl: [`union ${apl(traces.name)}, ${apl(logs.name)}`, "| summarize count()"].join("\n"),
      },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: true,
      wakesRoutine: false,
    },
    {
      id: "failing-requests",
      ports: "peal-api-failing-requests",
      title: "The Api fails requests",
      severity: "critical",
      description:
        "Critical. At least 5 requests, and more than 5% of them, failed with a 5xx in 5 minutes, for 5 minutes. Read the Api's `answered` lines and their traces in the logs dataset.",
      // At least 5 failed and more than 5% failed: the smaller of the count
      // and the share in percent is at least 5.
      query: {
        apl: [
          apl(logs.name),
          `| where ['service.name'] == "peal-api" and body == "answered"`,
          `| summarize failed = countif(toint(${logAttribute("http.status")}) >= 500), total = count()`,
          "| project failing = min_of(todouble(failed), 100.0 * failed / total)",
        ].join("\n"),
      },
      operator: "AboveOrEqual",
      threshold: 5,
      intervalMinutes: 1,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 5,
      triggerFromNRuns: 5,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "error-logs",
      ports: "peal-error-logs",
      title: "The server logs errors",
      severity: "warning",
      description:
        "Warning. The Api and the runners logged more than 5 errors in 10 minutes, the web app's reports left out. Read them in the logs dataset.",
      query: {
        apl: [
          apl(logs.name),
          // OTLP severity numbers 17 to 24 are errors and fatal errors.
          `| where ['service.name'] in ("peal-api", "peal-runner") and severity_number >= 17`,
          // The web app's reports (`peal-server/ClientErrors`), counted apart.
          `| where body != "The web app reported an error"`,
          "| summarize count()",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 5,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "publishing-stalled",
      ports: "peal-publishing-stalled",
      title: "Publishing is late",
      severity: "critical",
      description:
        "Critical. Posts take more than 5 minutes, at the 95th percentile, from their event to the publishing step that handles it (domain.lag of Dispatch and SendTarget), for 10 minutes. Check the runners (`docker service ps`) and the cluster's health on staff's console.",
      // Milliseconds from an event's commit to its handling (Alchemy Domain's histogram).
      query: {
        mpl: [
          metric("domain.lag"),
          `| where ${consumers}`,
          "| bucket to 15m using interpolate_cumulative_histogram(rate, 0.95)",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 300_000,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "publishing-runs-failing",
      ports: "peal-publishing-runs-failing",
      title: "Publishing steps keep failing",
      severity: "warning",
      description:
        "Warning. More than 5 runs of publishing's steps (Dispatch, SendTarget) failed in 30 minutes; the cluster retries them. Read the runners' errors in the logs dataset.",
      query: {
        mpl: [
          metric("domain.runs"),
          `| where ${consumers} and \`domain.outcome\` != "ok"`,
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 5,
      intervalMinutes: 5,
      rangeMinutes: 30,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "crons-stopped",
      ports: "peal-crons-stopped",
      title: "A cron stopped running",
      severity: "critical",
      description:
        "Critical. A cron that runs at least hourly has not finished a run for 2 hours (peal.cron.last_success), for 10 minutes. Read `The job … failed` in the runners' logs, and the crons on staff's health page.",
      // After a deploy, the gauge's last value before it is still read: a
      // stage whose crons never ran has no data, which does not alert.
      query: { mpl: advancedWithin(metric("peal.cron.last_success"), `where not (cron in ${list(dailyCrons)})`, "by cron ", 2) },
      operator: "BelowOrEqual",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "daily-crons-stopped",
      ports: "peal-daily-crons-stopped",
      title: "A daily cron stopped running",
      severity: "warning",
      description:
        "Warning. A daily cron (the analytics' or the ads' retention, the webhooks' vault) has not finished a run for 26 hours (peal.cron.last_success), for 10 minutes. Read `The job … failed` in the runners' logs.",
      query: { mpl: advancedWithin(metric("peal.cron.last_success"), `where cron in ${list(dailyCrons)}`, "by cron ", 26) },
      operator: "BelowOrEqual",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "disk-almost-full",
      ports: "peal-disk-almost-full",
      title: "The server's disk is almost full",
      severity: "critical",
      description:
        "Critical. Less than 10% of the server's root filesystem has been free for 10 minutes (the collector's host metrics). Postgres and the backups' write-ahead log grow there.",
      query: { mpl: share(metric("system.filesystem.usage"), `mountpoint == "/" and state == "free"`, `mountpoint == "/"`) },
      operator: "Below",
      threshold: 0.1,
      intervalMinutes: 5,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "memory-low",
      ports: "peal-memory-low",
      title: "The server runs out of memory",
      severity: "critical",
      description:
        "Critical. Less than 10% of the server's memory has been free or reclaimable for 15 minutes (the collector's host metrics). Each process's share is in peal-server/src/Docker/Memory.ts.",
      query: {
        mpl: share(metric("system.memory.usage"), `state in ${list(["free", "cached", "buffered", "slab_reclaimable"])}`, ""),
      },
      operator: "Below",
      threshold: 0.1,
      intervalMinutes: 5,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 3,
      triggerFromNRuns: 3,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "raid-degraded",
      ports: "peal-raid-degraded",
      title: "A RAID array is degraded",
      severity: "critical",
      description:
        "Critical. An md array of the server is missing a disk, and runs on the other alone (peal_host_raid_degraded, posted every 15 minutes by a dedicated server's peal-disk-health). Read `cat /proc/mdstat` and `sudo mdadm --detail` of the array, then follow the Servers stack's failed-disk runbook.",
      // The last report, over three of its posts: it clears at the first one that says the array is whole.
      query: { mpl: [metric("peal_host_raid_degraded"), "| align using last", "| group using max"].join("\n") },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 45,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "disk-failing",
      ports: "peal-disk-failing",
      title: "A disk reports that it is failing",
      severity: "critical",
      description:
        "Critical. A disk's SMART says it is failing, or a prefail attribute is at its threshold (peal_host_disks_failing). Read `sudo smartctl -a /dev/<disk>` for each disk of `lsblk`, then follow the Servers stack's failed-disk runbook.",
      query: { mpl: [metric("peal_host_disks_failing"), "| align using last", "| group using max"].join("\n") },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 45,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "backup-stale",
      ports: "peal-backup-stale",
      title: "The database has no recent backup",
      severity: "critical",
      description:
        "Critical. No database backup has finished for 25 hours (peal_backup_last_success_timestamp). Read the backups scheduler's logs (`docker service logs` of PostgresBackups).",
      query: { mpl: advancedWithin(metric("peal_backup_last_success_timestamp"), "", "", 25) },
      operator: "BelowOrEqual",
      threshold: 0,
      intervalMinutes: 10,
      rangeMinutes: 20,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      // A stage younger than 25 hours has nothing to compare with: its
      // silence is `backups-unreported`'s.
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "backups-unreported",
      ports: "peal-backup-stale",
      title: "The backups' scheduler reports no backup",
      severity: "critical",
      description:
        "Critical. For an hour the backups' scheduler has reported no finished backup (peal_backup_last_success_timestamp, every 10 minutes): it has stopped, or the stage never had a backup. Read its logs (`docker service logs` of PostgresBackups).",
      query: { mpl: [metric("peal_backup_last_success_timestamp"), "| align using count", "| group using sum"].join("\n") },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 10,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      // A count over no data point is no data, on a metrics dataset.
      alertOnNoData: true,
      wakesRoutine: false,
    },
    {
      id: "backup-failed",
      ports: "peal-backup-failed",
      title: "The last database backup failed",
      severity: "critical",
      description:
        "Critical. The last database backup failed: its failure is newer than its last success (peal_backup_last_failure_timestamp). Read the backups scheduler's logs; a stanza that no longer matches means the database was made again.",
      query: {
        mpl: [
          "(",
          `  ${metric("peal_backup_last_failure_timestamp")}`,
          "  | align using max",
          "  | group using max,",
          `  ${metric("peal_backup_last_success_timestamp")}`,
          "  | align using max",
          "  | group using max",
          ")",
          "| compute newer using -",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 10,
      rangeMinutes: 20,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
  ];
};
