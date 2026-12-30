import * as Axiom from "@alchemy.run/axiom";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import { Stage } from "alchemy/Stage";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { optionalConfigRedacted, PEAL_EU_RESIDENCY, pealCloudState } from "./eu-config.ts";

const HttpsAlertWebhookUrlSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const trimmed = value.trim();

      try {
        const parsed = new URL(trimmed);

        if (
          parsed.protocol !== "https:" ||
          parsed.username.length > 0 ||
          parsed.password.length > 0
        ) {
          return "AXIOM_ALERT_WEBHOOK_URL must use https:// without embedded credentials.";
        }

        return undefined;
      } catch {
        return "AXIOM_ALERT_WEBHOOK_URL must be a valid https:// URL.";
      }
    }),
  ),
);

const resolveAlertWebhookUrl = (): Config.Config<Option.Option<string>> =>
  Config.option(Config.Redacted("AXIOM_ALERT_WEBHOOK_URL")).pipe(
    Config.flatMap((maybeRaw) => {
      const maybeWebhookUrl = Option.map(maybeRaw, (raw) => Redacted.value(raw).trim()).pipe(
        Option.filter((value) => value.length > 0),
      );

      if (Option.isNone(maybeWebhookUrl)) {
        return Config.succeed(Option.none<string>());
      }

      return Config.schema(HttpsAlertWebhookUrlSchema, "AXIOM_ALERT_WEBHOOK_URL").pipe(
        Config.map((value) => Option.some(new URL(value.trim()).toString())),
      );
    }),
  );

const TelegramBotTokenSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const trimmed = value.trim();

      if (trimmed.length === 0 || /[\s/?#]/u.test(trimmed)) {
        return "AXIOM_TELEGRAM_BOT_TOKEN must be non-empty without whitespace, slashes, query, or fragment characters.";
      }

      return undefined;
    }),
  ),
);

const TelegramChatIdSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      /^(?:-?\d+|@[A-Za-z0-9_]{5,})$/u.test(value.trim())
        ? undefined
        : "AXIOM_TELEGRAM_CHAT_ID must be a numeric Telegram chat ID or @channel username.",
    ),
  ),
);

const resolveTelegramAlertConfig = (): Config.Config<
  Option.Option<{
    readonly botToken: Redacted.Redacted<string>;
    readonly chatId: Redacted.Redacted<string>;
  }>
> =>
  Config.all({
    botToken: Config.option(Config.Redacted("AXIOM_TELEGRAM_BOT_TOKEN")),
    chatId: Config.option(Config.Redacted("AXIOM_TELEGRAM_CHAT_ID")),
  }).pipe(
    Config.flatMap(({ botToken, chatId }) => {
      const hasToken = Option.isSome(
        Option.map(botToken, (raw) => Redacted.value(raw).trim()).pipe(
          Option.filter((value) => value.length > 0),
        ),
      );
      const hasChatId = Option.isSome(
        Option.map(chatId, (raw) => Redacted.value(raw).trim()).pipe(
          Option.filter((value) => value.length > 0),
        ),
      );

      if (!hasToken && !hasChatId) {
        return Config.succeed(Option.none());
      }

      return Config.all({
        botToken: Config.schema(TelegramBotTokenSchema, "AXIOM_TELEGRAM_BOT_TOKEN").pipe(
          Config.map((value) => Redacted.make(value.trim())),
        ),
        chatId: Config.schema(TelegramChatIdSchema, "AXIOM_TELEGRAM_CHAT_ID").pipe(
          Config.map((value) => Redacted.make(value.trim())),
        ),
      }).pipe(Config.map((pair) => Option.some(pair)));
    }),
  );

/** Alchemy stack name of {@link TelemetryStack}; `AppStack` reads its resources by this name. */
export const TELEMETRY_STACK_NAME = "PealTelemetry";

/**
 * Axiom maps OTLP span status code 2 to the uppercase string `"ERROR"` in `otel:traces:v1`
 * (`status.code` is a string column; comparing it to an integer is an APL type error). Wrapping
 * with `column_ifexists` keeps monitor validation passing on fresh/zero-error datasets before
 * Axiom materializes `status.code`.
 */
const AXIOM_ERROR_SPAN_PREDICATE = `tostring(column_ifexists("status.code", "")) == "ERROR"`;

/**
 * Axiom keeps semantic-convention span attributes as `attributes.*` columns and moves every
 * other attribute (Alchemy Domain's `domain.*`) into the `attributes.custom` map. Bind via
 * `column_ifexists` so monitor validation passes before any custom-attribute span arrives.
 */
const AXIOM_DOMAIN_HANDLER_CUSTOM_BIND = `extend _custom = column_ifexists("attributes.custom", dynamic({}))`;

const AXIOM_DOMAIN_HANDLER_SPAN_PREDICATE = ["policy", "saga", "projection", "view"]
  .map((handler) => `isnotnull(_custom['domain.${handler}'])`)
  .join(" or ");

/**
 * Effect's OTLP logger sends `severityNumber` 17 for `Error` and 21 for `Fatal`; Axiom stores it
 * as `severity_number` in `otel:logs:v1` (`severity_text` keeps Effect's mixed-case level).
 * Wrap with `column_ifexists` so monitor validation passes on empty log datasets too.
 */
const AXIOM_ERROR_LOG_PREDICATE = `column_ifexists("severity_number", 0) >= 17`;

/**
 * Expected 401/403 client domain rejections and duplicate client-side Effect RPC wrapper spans
 * should not page operators as server error spikes while real upstream/server failures still alert.
 */
const AXIOM_CLIENT_RPC_DUPLICATE_PREDICATE = `not(tostring(column_ifexists("kind", "")) == "client" and strlen(tostring(column_ifexists("attributes.rpc.method", ""))) > 0)`;

const AXIOM_EXPECTED_CLIENT_REJECTION_PREDICATE = `not(tostring(column_ifexists("events", dynamic([]))) has_any ("NotSignedIn", "HumanSessionRequired", "InsufficientScope", "PlanRequired", "PlanLimitExceeded", "WorkspaceForbidden", "OwnerRoleRequired", "FeatureRequiresHigherPlan"))`;

const serverErrorSpansAplQuery = (tracesDataset: string): string =>
  `['${tracesDataset}']\n| where ${AXIOM_ERROR_SPAN_PREDICATE}\n| where ${AXIOM_CLIENT_RPC_DUPLICATE_PREDICATE}\n| where ${AXIOM_EXPECTED_CLIENT_REJECTION_PREDICATE}\n| summarize count() by bin_auto(_time)`;

const domainHandlerErrorsAplQuery = (tracesDataset: string): string =>
  `['${tracesDataset}']\n| ${AXIOM_DOMAIN_HANDLER_CUSTOM_BIND}\n| where ${AXIOM_DOMAIN_HANDLER_SPAN_PREDICATE}\n| where ${AXIOM_ERROR_SPAN_PREDICATE}\n| summarize count() by bin_auto(_time)`;

const errorLogsSpikeAplQuery = (logsDataset: string): string =>
  `['${logsDataset}']\n| where ${AXIOM_ERROR_LOG_PREDICATE}\n| summarize count() by bin_auto(_time)`;

const AXIOM_BACKUP_SERVICE_PREDICATE = `tostring(column_ifexists("service.name", "")) == "peal-backup"`;

/** Matches `BACKUP_HEALTH_MAX_AGE_HOURS` (13h, two missed 6h cycles) in `packages/server/src/backup/BackupScope.ts`. */
export const BACKUP_MISSING_RANGE_MINUTES = 13 * 60;

const backupFailedLogsAplQuery = (logsDataset: string): string =>
  `['${logsDataset}']\n| where ${AXIOM_BACKUP_SERVICE_PREDICATE}\n| where ${AXIOM_ERROR_LOG_PREDICATE}\n| summarize count() by bin_auto(_time)`;

const backupCompletedLogsAplQuery = (logsDataset: string): string =>
  `['${logsDataset}']\n| where ${AXIOM_BACKUP_SERVICE_PREDICATE}\n| where tostring(column_ifexists("body", "")) == "peal-backup: backup completed"\n| summarize count()`;

/** `peal-server` logs this body at Warning every 5 minutes while a post is more than 10 minutes late. */
export const OVERDUE_POSTS_LOG_BODY = "Scheduled posts are overdue";

const overduePostsLogsAplQuery = (logsDataset: string): string =>
  `['${logsDataset}']\n| where tostring(column_ifexists("service.name", "")) == "peal-server"\n| where tostring(column_ifexists("body", "")) == "${OVERDUE_POSTS_LOG_BODY}"\n| summarize count() by bin_auto(_time)`;

interface LogAlert {
  readonly description: string;
  /** The log messages to count, word for word as `packages/server` writes them. */
  readonly messages: readonly string[];
  readonly name: string;
  /** Alerts above this many lines in 15 minutes. */
  readonly threshold: number;
}

/**
 * Alerts on single log lines that cost money or break a promise, which the error spike monitor would
 * miss. They read logs because Axiom's APL can't query the metrics dataset, where
 * `peal.billing.webhook_errors` and `peal.billing.webhook_alerts` count the same events.
 */
export const LOG_ALERTS = {
  BillingWebhookFailedMonitor: {
    description: "Peal failed to process a Stripe webhook, and Stripe will send it again",
    messages: ["Stripe webhook processing failed"],
    name: "Billing Webhook Failed",
    threshold: 0,
  },
  // Anyone can post a badly signed request to the endpoint, so a few of them mean nothing.
  BillingWebhookRejectedMonitor: {
    description: "Peal keeps rejecting Stripe webhooks: check STRIPE_WEBHOOK_SECRET",
    messages: ["Stripe webhook rejected"],
    name: "Billing Webhooks Rejected",
    threshold: 5,
  },
  StripeDisputeMonitor: {
    description: "A customer disputed a charge, or Stripe couldn't finalize an invoice",
    messages: [
      "Stripe billing alert webhook received: charge.dispute.created",
      "Stripe billing alert webhook received: invoice.finalization_failed",
    ],
    name: "Stripe Dispute or Invoice Failure",
    threshold: 0,
  },
  FlatScalePriceMonitor: {
    description: "The Scale price in Stripe isn't tiered, so extra accounts are not billed",
    messages: [
      "Scale is on a flat Stripe price, so accounts past the included ones are not billed",
    ],
    name: "Flat Scale Price",
    threshold: 0,
  },
  WorkspaceErasureFailedMonitor: {
    description: "Erasing the data of a deleted workspace or account failed",
    messages: [
      "Workspace GDPR erasure attempt failed",
      "Unexpected defect while processing erasure job",
      "User cleanup job attempt failed",
    ],
    name: "Erasure Failed",
    threshold: 0,
  },
} as const satisfies Record<string, LogAlert>;

const logAlertAplQuery =
  ({ messages }: LogAlert) =>
  (logsDataset: string): string =>
    `['${logsDataset}']\n| where tostring(column_ifexists("body", "")) in (${messages.map((message) => `"${message}"`).join(", ")})\n| summarize count() by bin_auto(_time)`;

/**
 * EU-resident Axiom OpenTelemetry datasets (`edgeDeployment: "cloud.eu-central-1.aws"`, Frankfurt),
 * scoped ingest token, baseline alert monitors, and optional webhook notifier for Peal server
 * observability.
 *
 * Notice on trace attributes: Alchemy Domain emits `domain.consumer` only on metrics, never on
 * traces — trace monitors match `domain.policy`, `domain.saga`, `domain.projection`, or
 * `domain.view`.
 */
export const telemetryStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;
  const alertWebhookUrl = yield* resolveAlertWebhookUrl();
  const alertWebhookSecret = yield* optionalConfigRedacted("AXIOM_ALERT_WEBHOOK_SECRET");
  const telegramAlertConfig = yield* resolveTelegramAlertConfig();

  const traces = yield* Axiom.Dataset("TracesDataset", {
    description: `Peal ${stage} Effect OpenTelemetry spans (EU Frankfurt)`,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    kind: "otel:traces:v1",
    name: `peal-${stage}-traces`,
    retentionDays: 30,
    useRetentionPeriod: true,
  });

  const logs = yield* Axiom.Dataset("LogsDataset", {
    description: `Peal ${stage} structured Effect logs (EU Frankfurt)`,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    kind: "otel:logs:v1",
    name: `peal-${stage}-logs`,
    retentionDays: 30,
    useRetentionPeriod: true,
  });

  const metrics = yield* Axiom.Dataset("MetricsDataset", {
    description: `Peal ${stage} runtime & queue metrics (EU Frankfurt)`,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    kind: "otel:metrics:v1",
    name: `peal-${stage}-metrics`,
    retentionDays: 30,
    useRetentionPeriod: true,
  });

  // Reference dataset Outputs so Alchemy enforces dataset -> ApiToken DAG ordering.
  const datasetCapabilities = Output.all(logs.name, metrics.name, traces.name).pipe(
    Output.map(([logsName, metricsName, tracesName]) => ({
      [logsName]: { ingest: ["create"] },
      [metricsName]: { ingest: ["create"] },
      [tracesName]: { ingest: ["create"] },
    })),
  );

  const ingestToken = yield* Axiom.ApiToken("OtelIngestToken", {
    datasetCapabilities,
    description: `Scoped OTEL ingest token for Peal ${stage}`,
    name: `peal-${stage}-otel-ingest`,
  });

  const opsNotifier = Option.isSome(alertWebhookUrl)
    ? yield* Axiom.Notifier("OpsAlertWebhookNotifier", {
        name: `peal-${stage}-ops-webhook`,
        properties: Option.isSome(alertWebhookSecret)
          ? {
              customWebhook: {
                body: '{"title": "{{.Monitor.Name}}", "status": "{{.Action}}"}',
                headers: { "Content-Type": "application/json" },
                secretHeaders: {
                  Authorization: Redacted.make(
                    `Bearer ${Redacted.value(alertWebhookSecret.value)}`,
                  ),
                },
                url: alertWebhookUrl.value,
              },
            }
          : {
              webhook: {
                url: alertWebhookUrl.value,
              },
            },
      })
    : undefined;

  const telegramNotifier = Option.isSome(telegramAlertConfig)
    ? yield* Axiom.Notifier("TelegramAlertNotifier", {
        name: `peal-${stage}-telegram`,
        properties: {
          customWebhook: {
            body: `{"chat_id": "${Redacted.value(telegramAlertConfig.value.chatId)}", "text": "Peal: {{.Name}}, {{.Action}} at {{.Timestamp}}. Read it in Axiom."}`,
            headers: { "Content-Type": "application/json" },
            url: `https://api.telegram.org/bot${Redacted.value(telegramAlertConfig.value.botToken)}/sendMessage`,
          },
        },
      })
    : undefined;

  const attachedNotifierIds = [
    ...(opsNotifier !== undefined ? [opsNotifier.id] : []),
    ...(telegramNotifier !== undefined ? [telegramNotifier.id] : []),
  ];
  const notifierIds = Array.isReadonlyArrayNonEmpty(attachedNotifierIds)
    ? attachedNotifierIds
    : undefined;

  const serverErrorSpansMonitor = yield* Axiom.Monitor("ServerErrorSpansMonitor", {
    alertOnNoData: false,
    aplQuery: traces.name.pipe(Output.map(serverErrorSpansAplQuery)),
    description: `Peal ${stage} error spans exceeded 5 in 5m`,
    intervalMinutes: 5,
    name: `Peal ${stage} — High Error Span Rate`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 5,
    resolvable: true,
    threshold: 5,
    type: "Threshold",
  });

  const domainHandlerErrorsMonitor = yield* Axiom.Monitor("DomainHandlerErrorsMonitor", {
    alertOnNoData: false,
    aplQuery: traces.name.pipe(Output.map(domainHandlerErrorsAplQuery)),
    description: `Peal ${stage} domain policy/saga/projection/view handler errors detected`,
    intervalMinutes: 5,
    name: `Peal ${stage} — Domain Handler Errors`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 5,
    resolvable: true,
    threshold: 0,
    type: "Threshold",
  });

  const errorLogsSpikeMonitor = yield* Axiom.Monitor("ErrorLogsSpikeMonitor", {
    alertOnNoData: false,
    aplQuery: logs.name.pipe(Output.map(errorLogsSpikeAplQuery)),
    description: `Peal ${stage} error/fatal log count exceeded 10 in 5m`,
    intervalMinutes: 5,
    name: `Peal ${stage} — Error Log Spike`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 5,
    resolvable: true,
    threshold: 10,
    type: "Threshold",
  });

  const backupFailedMonitor = yield* Axiom.Monitor("BackupFailedMonitor", {
    alertOnNoData: false,
    aplQuery: logs.name.pipe(Output.map(backupFailedLogsAplQuery)),
    description: `Peal ${stage} PostgreSQL backup logged an error or fatal event`,
    intervalMinutes: 5,
    name: `Peal ${stage} — Backup Failed`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 15,
    resolvable: true,
    threshold: 0,
    type: "Threshold",
  });

  const backupMissingMonitor = yield* Axiom.Monitor("BackupMissingMonitor", {
    alertOnNoData: true,
    aplQuery: logs.name.pipe(Output.map(backupCompletedLogsAplQuery)),
    description: `Peal ${stage} PostgreSQL backup has not completed in the last 13h`,
    intervalMinutes: 60,
    name: `Peal ${stage} — Backup Missing`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Below",
    rangeMinutes: BACKUP_MISSING_RANGE_MINUTES,
    resolvable: true,
    threshold: 1,
    type: "Threshold",
  });

  const overduePostsMonitor = yield* Axiom.Monitor("OverduePostsMonitor", {
    alertOnNoData: false,
    aplQuery: logs.name.pipe(Output.map(overduePostsLogsAplQuery)),
    description: `Peal ${stage} has scheduled posts more than 10 minutes late`,
    intervalMinutes: 5,
    name: `Peal ${stage} — Scheduled Posts Overdue`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 15,
    resolvable: true,
    threshold: 0,
    type: "Threshold",
  });

  const logAlertMonitors = yield* Effect.forEach(
    Object.entries<LogAlert>(LOG_ALERTS),
    ([logicalId, alert]) =>
      Axiom.Monitor(logicalId, {
        alertOnNoData: false,
        aplQuery: logs.name.pipe(Output.map(logAlertAplQuery(alert))),
        description: `Peal ${stage}: ${alert.description}`,
        intervalMinutes: 5,
        name: `Peal ${stage} — ${alert.name}`,
        ...(notifierIds !== undefined ? { notifierIds } : {}),
        operator: "Above",
        rangeMinutes: 15,
        resolvable: true,
        threshold: alert.threshold,
        type: "Threshold",
      }),
    { concurrency: 1 },
  );

  return {
    backupFailedMonitorId: backupFailedMonitor.id,
    backupMissingMonitorId: backupMissingMonitor.id,
    domainHandlerErrorsMonitorId: domainHandlerErrorsMonitor.id,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    errorLogsSpikeMonitorId: errorLogsSpikeMonitor.id,
    ingestTokenId: ingestToken.id,
    logAlertMonitorIds: logAlertMonitors.map((monitor) => monitor.id),
    logsDataset: logs.name,
    metricsDataset: metrics.name,
    ...(opsNotifier !== undefined ? { opsNotifierId: opsNotifier.id } : {}),
    otelEndpoint: traces.otelEndpoint,
    otelLogsEndpoint: logs.otelLogsEndpoint,
    otelMetricsEndpoint: metrics.otelMetricsEndpoint,
    otelTracesEndpoint: traces.otelTracesEndpoint,
    overduePostsMonitorId: overduePostsMonitor.id,
    serverErrorSpansMonitorId: serverErrorSpansMonitor.id,
    stage,
    ...(telegramNotifier !== undefined ? { telegramNotifierId: telegramNotifier.id } : {}),
    tracesDataset: traces.name,
  };
});

/**
 * Work around an upstream `@alchemy.run/axiom` drift false positive on `Axiom.ApiToken`:
 * Axiom's `GET /v2/tokens/{id}` updates `ingestLastUsed` and `apiLastUsed` whenever the token
 * is used (such as continuous OTLP ingest from `PealServer`), while `alchemy drift` deep-compares
 * the entire `read` result against persisted state. Keep the persisted usage timestamps on `read`
 * so only real token configuration changes or deletions surface as drift.
 */
export const wrapAxiomApiTokenProvider = (
  provider: Provider.ProviderService<Axiom.ApiToken>,
): Provider.ProviderService<Axiom.ApiToken> => {
  if (provider.read === undefined) {
    return provider;
  }

  return {
    ...provider,
    read: (input) =>
      provider.read !== undefined
        ? provider.read(input).pipe(
            Effect.map((observed) => {
              if (observed === undefined || input.output === undefined) {
                return observed;
              }

              return {
                ...observed,
                apiLastUsed: input.output.apiLastUsed,
                ingestLastUsed: input.output.ingestLastUsed,
              };
            }),
          )
        : Effect.undefined,
  };
};

export const telemetryAxiomProviders = () =>
  Provider.effect(
    Axiom.ApiToken,
    Effect.gen(function* () {
      const upstream = yield* Axiom.ApiToken.Provider;

      return wrapAxiomApiTokenProvider(upstream);
    }),
  ).pipe(Layer.provide(Axiom.ApiTokenProvider()), Layer.provideMerge(Axiom.providers()));

export const TelemetryStack = Alchemy.Stack(
  TELEMETRY_STACK_NAME,
  {
    providers: telemetryAxiomProviders(),
    state: pealCloudState(),
  },
  telemetryStackProgram,
);

export default TelemetryStack;
