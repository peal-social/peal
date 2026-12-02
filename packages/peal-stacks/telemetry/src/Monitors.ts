import { stageField, type TelemetrySettings } from "./Settings.ts";

/** The stage the monitors watch: the free plan's three monitors all go to production. */
export const watchedStage = "production";

/**
 * A log record's attribute (an annotation of Effect's log), as APL names it
 * in an OpenTelemetry logs dataset. Read it from one `answered` line of the
 * sandbox before production's alerts are trusted (AGENTS.md).
 */
export const logAttribute = (name: string) => `['attributes.${name}']`;

/** One monitor, as Axiom's threshold monitor takes it. */
export interface MonitorSettings {
  /** The resource's logical id, and the end of its name at Axiom. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly aplQuery: string;
  readonly operator: "Below" | "AboveOrEqual" | "Above";
  readonly threshold: number;
  readonly intervalMinutes: number;
  readonly rangeMinutes: number;
  /** Runs out of the last `triggerFromNRuns` that must cross the threshold before it alerts. */
  readonly triggerAfterNPositiveResults: number;
  readonly triggerFromNRuns: number;
  readonly alertOnNoData: boolean;
  /**
   * Whether the alert also wakes the Claude Code routine, which reads the
   * datasets to investigate. Not on silence: there is nothing to read.
   */
  readonly wakesRoutine: boolean;
}

/** A dataset in APL, by its name. */
const dataset = (name: string) => `['${name}']`;

/** The records of the watched stage. */
const ofWatchedStage = `where ${stageField} == "${watchedStage}"`;

/**
 * The three monitors Axiom's free plan allows, out of the twelve rules
 * Grafana runs (`peal-server/grafana/alerting/rules.yaml`), all on
 * production, all in APL, which Axiom offers generally (its metrics
 * language is a preview):
 *
 * - `silent`, the dead man's switch: no span and no log line from
 *   production for 15 minutes. It stands for every rule this plan cannot
 *   hold that needs the stage to report at all, and for the collector, the
 *   path out and Axiom's ingest. The runners' crons run every minute, so a
 *   stage that runs always reports.
 * - `failing-requests` (Grafana's `peal-api-failing-requests`, critical):
 *   at least 5 answers of the Api with a 5xx in 5 minutes, 5 minutes in a
 *   row. What the uptime monitor cannot see from outside: a stage that
 *   answers its health check and fails its users.
 * - `error-logs` (Grafana's `peal-error-logs`): more than 5 errors logged
 *   by the Api and the runners in 10 minutes, the reports of the web app
 *   left out. It catches what fails inside: publishing, a cron, a defect.
 *
 * Lost against Grafana, for want of monitors: publishing late or failing,
 * a cron that stopped, the disk, the memory, the RAID and the disks'
 * health, and the backups (this stack's guide, "What is not watched").
 */
export const monitorsOf = (settings: TelemetrySettings): ReadonlyArray<MonitorSettings> => {
  const { traces, logs } = settings.datasets;
  return [
    {
      id: "silent",
      name: "Production sends no telemetry",
      description:
        "Critical. No span and no log line from production for 15 minutes: the stage, its collector or Axiom's ingest has stopped. Check the uptime monitor, then the collector's service.",
      aplQuery: [
        `union ${dataset(traces.name)}, ${dataset(logs.name)}`,
        `| ${ofWatchedStage}`,
        "| summarize count()",
      ].join("\n"),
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
      name: "Production's Api fails requests",
      description:
        "Critical. At least 5 answers of the Api with a 5xx in 5 minutes, for 5 minutes. Read its `answered` lines and their traces in the logs dataset.",
      aplQuery: [
        dataset(logs.name),
        `| ${ofWatchedStage}`,
        `| where ['service.name'] == "peal-api" and body == "answered"`,
        `| where toint(${logAttribute("http.status")}) >= 500`,
        "| summarize count()",
      ].join("\n"),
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
      name: "Production logs errors",
      description:
        "Warning. The Api and the runners logged more than 5 errors in 10 minutes, the web app's reports left out. Read them in the logs dataset.",
      aplQuery: [
        dataset(logs.name),
        `| ${ofWatchedStage}`,
        `| where ['service.name'] in ("peal-api", "peal-runner") and severity_number >= 17`,
        // The web app's reports (`peal-server/ClientErrors`), counted apart.
        `| where body != "The web app reported an error"`,
        "| summarize count()",
      ].join("\n"),
      operator: "Above",
      threshold: 5,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
  ];
};
