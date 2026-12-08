import { retentionPeriods } from "peal-contract/data-processing";
import type { PealPostHogBlueprintConfig } from "peal-stacks-providers/PostHog/PealAnalytics";

/**
 * The Telemetry stack's stages, one per stage of the App stack that sends
 * to Axiom: each has its own datasets, its own ingest token, its own
 * notifiers and its own monitors, as Alchemy keeps one stage's resources
 * apart from another's.
 */
export const telemetryStages = ["sandbox", "production"] as const;

export type TelemetryStage = (typeof telemetryStages)[number];

export const isTelemetryStage = (stage: string): stage is TelemetryStage =>
  (telemetryStages as ReadonlyArray<string>).includes(stage);

/** The three OpenTelemetry signals, one dataset each (Axiom wants a dataset per signal). */
export const signals = ["traces", "logs", "metrics"] as const;

export type Signal = (typeof signals)[number];

/** Each signal's dataset: its name, its kind, and how long Axiom keeps it. */
export interface DatasetSettings {
  readonly name: string;
  readonly kind: "otel:traces:v1" | "otel:logs:v1" | "otel:metrics:v1";
  readonly retentionDays: number;
}

/** Everything a stage declares, all of it public: no secret belongs here. */
export interface TelemetrySettings {
  readonly stage: TelemetryStage;
  /**
   * Where the datasets must be: the organisation's default edge, which a
   * deploy checks (Axiom answers each dataset's `edgeDeploymentUrl`). The
   * sub-processors page says Frankfurt; a deploy that finds another edge
   * fails before the stage is given a token.
   */
  readonly edgeUrl: string;
  readonly datasets: Readonly<Record<Signal, DatasetSettings>>;
  /**
   * Whether the stage's alerts may wake the Claude Code routine, when the
   * deploy is given its trigger: production's alone.
   */
  readonly wakesRoutine: boolean;
  /**
   * PostHog EU project managed as code by this stage (privacy settings,
   * internal traffic cohort, dashboards, HogQL insights, and optional Stripe
   * Data Warehouse views). Omitted when the stage has no PostHog project.
   */
  readonly posthog?: Omit<PealPostHogBlueprintConfig, "stage">;
}

/** A stage's three datasets, named after it, kept as long as the privacy policy says (the registry). */
const datasetsOf = (stage: TelemetryStage): Readonly<Record<Signal, DatasetSettings>> => ({
  traces: {
    name: `peal-${stage}-traces`,
    kind: "otel:traces:v1",
    retentionDays: retentionPeriods.traces.days,
  },
  logs: {
    name: `peal-${stage}-logs`,
    kind: "otel:logs:v1",
    retentionDays: retentionPeriods.serverLogs.days,
  },
  metrics: {
    name: `peal-${stage}-metrics`,
    kind: "otel:metrics:v1",
    retentionDays: retentionPeriods.metrics.days,
  },
});

/** Frankfurt, where the privacy policy says the datasets are. */
const euCentral = "https://eu-central-1.aws.edge.axiom.co";

/**
 * Peal's own stages. Each alerts to its own Slack channel and Telegram
 * chat; production's failures also wake the Claude Code routine. No
 * email: the owner reads Slack and Telegram.
 */
export const telemetrySettings: Readonly<Record<TelemetryStage, TelemetrySettings>> = {
  sandbox: {
    stage: "sandbox",
    edgeUrl: euCentral,
    datasets: datasetsOf("sandbox"),
    wakesRoutine: false,
  },
  production: {
    stage: "production",
    edgeUrl: euCentral,
    datasets: datasetsOf("production"),
    wakesRoutine: true,
    posthog: {
      organizationId: "01a1eec5-f8d2-0000-6967-d35718ce6887",
      projectId: 356475,
      // Enable once live Stripe customers/invoices materialize stripe_* tables in PostHog EU.
      includeStripeWarehouseViews: false,
    },
  },
};
