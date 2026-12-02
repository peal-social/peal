import { retentionPeriods } from "peal-contract/data-processing";

/** The Telemetry stack's one stage: Axiom's organisation holds one set of datasets, which every stage shares. */
export const telemetryStage = "peal";

/** The stages that send to Axiom, each with an ingest token of its own. */
export const sendingStages = ["sandbox", "production"] as const;

export type SendingStage = (typeof sendingStages)[number];

/** The three OpenTelemetry signals, one dataset each (Axiom wants a dataset per signal). */
export const signals = ["traces", "logs", "metrics"] as const;

export type Signal = (typeof signals)[number];

/** Each signal's dataset: its name, its kind, and how long Axiom keeps it. */
export interface DatasetSettings {
  readonly name: string;
  readonly kind: "otel:traces:v1" | "otel:logs:v1" | "otel:metrics:v1";
  readonly retentionDays: number;
}

/**
 * The resource attribute that names the stage a record comes from, which the
 * stack's collector adds to every record (`peal-server/Docker/CollectorConfig`):
 * the stages share the datasets, so a query that means one stage filters on
 * it. OpenTelemetry's current name (`deployment.environment` before 1.27).
 */
export const stageAttribute = "deployment.environment.name";

/**
 * Where Axiom puts that attribute in a log or a span, as APL names it: the
 * attributes of the semantic conventions it knows nest under `resource`.
 * Read it from one record of the sandbox before production's alerts are
 * trusted (AGENTS.md, "After the first deploy").
 */
export const stageField = `['resource.${stageAttribute}']`;

/** The most days Axiom's free plan keeps a dataset. */
export const freePlanRetentionDays = 30;

/**
 * How long a dataset keeps its records: what the registry says (the privacy
 * policy's figure, which the stores keep too), within the plan's most.
 */
const kept = (days: number) => Math.min(days, freePlanRetentionDays);

/** Everything the stack declares, all of it public: no secret belongs here. */
export interface TelemetrySettings {
  /**
   * Where the datasets must be: the organisation's default edge, which a
   * deploy checks (Axiom answers each dataset's `edgeDeploymentUrl`). The
   * sub-processors page says Frankfurt; a deploy that finds another edge
   * fails before any stage is given a token.
   */
  readonly edgeUrl: string;
  readonly datasets: Readonly<Record<Signal, DatasetSettings>>;
  /** Who Axiom emails an alert to. */
  readonly alertEmails: ReadonlyArray<string>;
}

/**
 * Peal's own. Axiom's free plan allows three datasets, three monitors, email,
 * Discord and Slack notifiers, and 30 days of retention at most: the datasets
 * keep what the privacy policy says (the registry), within those 30 days.
 */
export const telemetrySettings: TelemetrySettings = {
  edgeUrl: "https://eu-central-1.aws.edge.axiom.co",
  datasets: {
    traces: { name: "peal-traces", kind: "otel:traces:v1", retentionDays: kept(retentionPeriods.traces.days) },
    logs: { name: "peal-logs", kind: "otel:logs:v1", retentionDays: kept(retentionPeriods.serverLogs.days) },
    metrics: { name: "peal-metrics", kind: "otel:metrics:v1", retentionDays: kept(retentionPeriods.metrics.days) },
  },
  alertEmails: ["hello@peal.social"],
};

