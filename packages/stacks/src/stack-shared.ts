import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { mediaUploadHeaders } from "@peal/shared/Platforms";
import type * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import type { PersistedState } from "alchemy/State/State";
import { State } from "alchemy/State/State";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  isHttpsUrlWithoutCredentials,
  optionalConfigRedacted,
  optionalConfigString,
  PEAL_EU_RESIDENCY,
} from "./eu-config.ts";
import { TELEMETRY_STACK_NAME } from "./telemetry.stack.ts";

export type StackEnvironmentValue =
  | string
  | Redacted.Redacted<string>
  | Output.Output<string>
  | Output.Output<Redacted.Redacted<string>>;

const OPTIONAL_STRING_ENV_VARS = [
  "POSTHOG_PROJECT_ID",
  "POSTHOG_PUBLIC_KEY",
  "GITHUB_CLIENT_ID",
  "GOOGLE_CLIENT_ID",
  "LINKEDIN_API_VERSION",
  "LINKEDIN_CLIENT_ID",
  "LINKEDIN_PAGES_CLIENT_ID",
  "X_CLIENT_ID",
  "META_APP_ID",
  "THREADS_APP_ID",
  "THREADS_LOCATION_TAGGING_ENABLED",
  "TIKTOK_CLIENT_KEY",
  "TIKTOK_ADS_APP_ID",
  "YOUTUBE_CLIENT_ID",
  "YOUTUBE_FIRST_COMMENT_ENABLED",
  "BLUESKY_OAUTH_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_GCP_TIER",
  "X_ADS_ENABLED",
  "X_ADS_CONSUMER_KEY",
] as const;

const OPTIONAL_SECRET_ENV_VARS = [
  "POSTHOG_API_KEY",
  "GITHUB_CLIENT_SECRET",
  "GOOGLE_CLIENT_SECRET",
  "LINKEDIN_CLIENT_SECRET",
  "LINKEDIN_PAGES_CLIENT_SECRET",
  "X_CLIENT_SECRET",
  "META_APP_SECRET",
  "THREADS_APP_SECRET",
  "TIKTOK_CLIENT_SECRET",
  "TIKTOK_ADS_APP_SECRET",
  "YOUTUBE_CLIENT_SECRET",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "X_ADS_CONSUMER_SECRET",
] as const;

const PROD_DATASET_PREFIX_PATTERN = /^peal-prod(?:uction)?-/iu;

const DatasetStateAttrsSchema = Schema.Struct({
  name: Schema.NonEmptyString,
});

const TracesDatasetStateAttrsSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  otelEndpoint: Schema.NonEmptyString,
});

export const resolveStageEndpoints = (stage: string) => {
  const isProd = stage === "prod";
  const apiHostname = isProd ? "api.peal.social" : `${stage}-api.peal.social`;
  const appHostname = isProd ? "app.peal.social" : `${stage}-app.peal.social`;
  const mediaHostname = isProd ? "media.peal.social" : `${stage}-media.peal.social`;

  return {
    apiHostname,
    apiUrl: `https://${apiHostname}`,
    appHostname,
    appUrl: `https://${appHostname}`,
    isProd,
    mediaHostname,
  };
};

export const collectOptionalConfigEnvironment = (input: {
  readonly secretVars: readonly string[];
  readonly stringVars: readonly string[];
}): Effect.Effect<Record<string, StackEnvironmentValue>, Config.ConfigError> =>
  Effect.gen(function* () {
    const environment: Record<string, StackEnvironmentValue> = {};

    for (const envName of input.stringVars) {
      const maybeValue = yield* optionalConfigString(envName);

      if (Option.isSome(maybeValue)) {
        environment[envName] = maybeValue.value;
      }
    }

    for (const envName of input.secretVars) {
      const maybeSecret = yield* optionalConfigRedacted(envName);

      if (Option.isSome(maybeSecret)) {
        environment[envName] = maybeSecret.value;
      }
    }

    return environment;
  });

export const resolveOptionalStageEnvironment = (): Effect.Effect<
  Record<string, StackEnvironmentValue>,
  Config.ConfigError
> =>
  collectOptionalConfigEnvironment({
    secretVars: OPTIONAL_SECRET_ENV_VARS,
    stringVars: OPTIONAL_STRING_ENV_VARS,
  });

export const createStageMediaBucket = (input: {
  readonly apiUrl: string;
  readonly appUrl: string;
  readonly bucketName: string;
  readonly isProd: boolean;
  readonly logicalId: string;
  readonly maybeMediaHostname: Option.Option<string>;
}) =>
  Cloudflare.R2.Bucket(input.logicalId, {
    cors: [
      {
        allowedHeaders: [...mediaUploadHeaders, "x-amz-*"],
        allowedMethods: ["GET", "PUT", "HEAD"],
        allowedOrigins: [input.appUrl, input.apiUrl],
        exposeHeaders: ["etag"],
        id: "peal-direct-media-uploads",
        maxAgeSeconds: 3600,
      },
    ],
    // Social networks download a post's files from here. TikTok reads photos only from a domain
    // verified for its app, and `peal.social` is. A file's address holds an id nobody can guess,
    // and the bucket can't be listed through a custom domain.
    ...(Option.isSome(input.maybeMediaHostname)
      ? { domains: [{ minTLS: "1.2" as const, name: input.maybeMediaHostname.value }] }
      : {}),
    jurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
    locationHint: PEAL_EU_RESIDENCY.cloudflareLocationHint,
    name: input.bucketName,
  }).pipe(RemovalPolicy.protect(input.isProd));

const makeAxiomConfigError = (stage: string, reason: string): Config.ConfigError =>
  new Config.ConfigError(
    new ConfigProvider.SourceError({
      message: `Axiom telemetry configuration error (stage "${stage}"): ${reason}`,
    }),
  );

const decodeDatasetStateName = (entry: PersistedState | undefined): string | undefined => {
  if (entry === undefined || !("attr" in entry) || entry.attr === undefined) {
    return undefined;
  }

  return Option.getOrUndefined(
    Schema.decodeUnknownOption(DatasetStateAttrsSchema)(entry.attr),
  )?.name.trim();
};

const decodeTracesDatasetState = (
  entry: PersistedState | undefined,
): { readonly name: string; readonly otelEndpoint: string } | undefined => {
  if (entry === undefined || !("attr" in entry) || entry.attr === undefined) {
    return undefined;
  }

  const parsed = Option.getOrUndefined(
    Schema.decodeUnknownOption(TracesDatasetStateAttrsSchema)(entry.attr),
  );

  if (parsed === undefined) {
    return undefined;
  }

  const name = parsed.name.trim();
  const otelEndpoint = parsed.otelEndpoint.trim();

  return name.length > 0 && otelEndpoint.length > 0 ? { name, otelEndpoint } : undefined;
};

const hasNonEmptyRedactedToken = (entry: PersistedState | undefined): boolean => {
  if (entry === undefined || !("attr" in entry) || !Predicate.isObject(entry.attr)) {
    return false;
  }

  const value = entry.attr["token"];

  if (!Redacted.isRedacted(value)) {
    return false;
  }

  const raw: unknown = Redacted.value(value);

  return Predicate.isString(raw) && raw.trim().length > 0;
};

const ensureNonProdDatasetIsolation = (input: {
  readonly datasetName: string;
  readonly environmentVariable: string;
  readonly stage: string;
}): Effect.Effect<string, Config.ConfigError> => {
  const trimmed = input.datasetName.trim();

  return input.stage !== "prod" && PROD_DATASET_PREFIX_PATTERN.test(trimmed)
    ? Effect.fail(
        makeAxiomConfigError(
          input.stage,
          `${input.environmentVariable}="${input.datasetName}" targets a production dataset from non-prod stage "${input.stage}".`,
        ),
      )
    : Effect.succeed(trimmed);
};

const ensureStageDatasetsIsolated = (input: {
  readonly logsDataset: string;
  readonly metricsDataset: string;
  readonly stage: string;
  readonly tracesDataset: string;
}): Effect.Effect<
  {
    readonly logsDataset: string;
    readonly metricsDataset: string;
    readonly tracesDataset: string;
  },
  Config.ConfigError
> =>
  Effect.gen(function* () {
    const tracesDataset = yield* ensureNonProdDatasetIsolation({
      datasetName: input.tracesDataset,
      environmentVariable: "AXIOM_TRACES_DATASET",
      stage: input.stage,
    });
    const logsDataset = yield* ensureNonProdDatasetIsolation({
      datasetName: input.logsDataset,
      environmentVariable: "AXIOM_LOGS_DATASET",
      stage: input.stage,
    });
    const metricsDataset = yield* ensureNonProdDatasetIsolation({
      datasetName: input.metricsDataset,
      environmentVariable: "AXIOM_METRICS_DATASET",
      stage: input.stage,
    });

    return { logsDataset, metricsDataset, tracesDataset };
  });

const decodeTelemetryStackState = (entries: {
  readonly logsState: PersistedState | undefined;
  readonly metricsState: PersistedState | undefined;
  readonly tokenState: PersistedState | undefined;
  readonly tracesState: PersistedState | undefined;
}):
  | {
      readonly logsName: string;
      readonly metricsName: string;
      readonly tracesName: string;
    }
  | undefined => {
  if (!hasNonEmptyRedactedToken(entries.tokenState)) {
    return undefined;
  }

  const stackTraces = decodeTracesDatasetState(entries.tracesState);

  if (stackTraces === undefined || !isHttpsUrlWithoutCredentials(stackTraces.otelEndpoint)) {
    return undefined;
  }

  const stackLogsName = decodeDatasetStateName(entries.logsState);
  const stackMetricsName = decodeDatasetStateName(entries.metricsState);

  if (
    stackLogsName === undefined ||
    stackLogsName.length === 0 ||
    stackMetricsName === undefined ||
    stackMetricsName.length === 0
  ) {
    return undefined;
  }

  return {
    logsName: stackLogsName,
    metricsName: stackMetricsName,
    tracesName: stackTraces.name,
  };
};

const resolveTelemetryStackAxiomEnvironment = (
  stage: string,
): Effect.Effect<Option.Option<Record<string, StackEnvironmentValue>>, Config.ConfigError> =>
  Effect.gen(function* () {
    const maybeStateEffect = yield* Effect.serviceOption(State);

    if (Option.isNone(maybeStateEffect)) {
      return Option.none();
    }

    const state = yield* maybeStateEffect.value;
    const [tokenState, tracesState, logsState, metricsState] = yield* Effect.all(
      [
        state.get({ fqn: "OtelIngestToken", stack: TELEMETRY_STACK_NAME, stage }),
        state.get({ fqn: "TracesDataset", stack: TELEMETRY_STACK_NAME, stage }),
        state.get({ fqn: "LogsDataset", stack: TELEMETRY_STACK_NAME, stage }),
        state.get({ fqn: "MetricsDataset", stack: TELEMETRY_STACK_NAME, stage }),
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Effect.mapError((cause) =>
        makeAxiomConfigError(
          stage,
          `Failed to read ${TELEMETRY_STACK_NAME} state for stage "${stage}": ${String(cause.message)}`,
        ),
      ),
    );

    const decoded = decodeTelemetryStackState({
      logsState,
      metricsState,
      tokenState,
      tracesState,
    });

    if (decoded === undefined) {
      return Option.none();
    }

    yield* ensureStageDatasetsIsolated({
      logsDataset: decoded.logsName,
      metricsDataset: decoded.metricsName,
      stage,
      tracesDataset: decoded.tracesName,
    });

    const tokenRef = yield* Axiom.ApiToken.ref("OtelIngestToken", {
      stack: TELEMETRY_STACK_NAME,
      stage,
    });
    const tracesRef = yield* Axiom.Dataset.ref("TracesDataset", {
      stack: TELEMETRY_STACK_NAME,
      stage,
    });
    const logsRef = yield* Axiom.Dataset.ref("LogsDataset", {
      stack: TELEMETRY_STACK_NAME,
      stage,
    });
    const metricsRef = yield* Axiom.Dataset.ref("MetricsDataset", {
      stack: TELEMETRY_STACK_NAME,
      stage,
    });

    return Option.some({
      AXIOM_API_TOKEN: tokenRef.token,
      AXIOM_LOGS_DATASET: logsRef.name,
      AXIOM_METRICS_DATASET: metricsRef.name,
      AXIOM_OTLP_ENDPOINT: tracesRef.otelEndpoint,
      AXIOM_TRACES_DATASET: tracesRef.name,
    });
  });

const resolveAxiomFallbackCredentials = (input: {
  readonly maybeApiToken: Option.Option<Redacted.Redacted<string>>;
  readonly maybeOtlpEndpoint: Option.Option<string>;
  readonly requireTelemetry: boolean;
  readonly stage: string;
}): Effect.Effect<
  Option.Option<{
    readonly apiToken: Redacted.Redacted<string>;
    readonly otlpEndpoint: string;
  }>,
  Config.ConfigError
> => {
  const hasToken = Option.isSome(input.maybeApiToken);
  const hasEndpoint = Option.isSome(input.maybeOtlpEndpoint);

  if (hasToken && hasEndpoint) {
    if (!isHttpsUrlWithoutCredentials(input.maybeOtlpEndpoint.value)) {
      return Effect.fail(
        makeAxiomConfigError(
          input.stage,
          "AXIOM_OTLP_ENDPOINT must be a valid https:// URL without embedded credentials.",
        ),
      );
    }

    return Effect.succeedSome({
      apiToken: input.maybeApiToken.value,
      otlpEndpoint: input.maybeOtlpEndpoint.value,
    });
  }

  if (hasToken !== hasEndpoint) {
    return Effect.fail(
      makeAxiomConfigError(
        input.stage,
        "AXIOM_API_TOKEN and AXIOM_OTLP_ENDPOINT must either both be set or both be omitted when TelemetryStack state is unavailable.",
      ),
    );
  }

  if (input.requireTelemetry) {
    return Effect.fail(
      makeAxiomConfigError(
        input.stage,
        `No usable ${TELEMETRY_STACK_NAME} state found for stage "${input.stage}" and AXIOM_API_TOKEN / AXIOM_OTLP_ENDPOINT are unset. Deploy ${TELEMETRY_STACK_NAME} for "${input.stage}" or supply both env vars.`,
      ),
    );
  }

  return Effect.succeedNone;
};

const resolveEnvFallbackAxiomEnvironment = (input: {
  readonly requireTelemetry: boolean;
  readonly stage: string;
}): Effect.Effect<Record<string, StackEnvironmentValue>, Config.ConfigError> =>
  Effect.gen(function* () {
    const maybeApiToken = yield* optionalConfigRedacted("AXIOM_API_TOKEN");
    const maybeOtlpEndpoint = yield* optionalConfigString("AXIOM_OTLP_ENDPOINT");
    const maybeTracesDataset = yield* optionalConfigString("AXIOM_TRACES_DATASET");
    const maybeLogsDataset = yield* optionalConfigString("AXIOM_LOGS_DATASET");
    const maybeMetricsDataset = yield* optionalConfigString("AXIOM_METRICS_DATASET");

    const datasets = yield* ensureStageDatasetsIsolated({
      logsDataset: Option.getOrElse(maybeLogsDataset, () => `peal-${input.stage}-logs`),
      metricsDataset: Option.getOrElse(maybeMetricsDataset, () => `peal-${input.stage}-metrics`),
      stage: input.stage,
      tracesDataset: Option.getOrElse(maybeTracesDataset, () => `peal-${input.stage}-traces`),
    });

    const maybeCredentials = yield* resolveAxiomFallbackCredentials({
      maybeApiToken,
      maybeOtlpEndpoint,
      requireTelemetry: input.requireTelemetry,
      stage: input.stage,
    });

    return {
      AXIOM_LOGS_DATASET: datasets.logsDataset,
      AXIOM_METRICS_DATASET: datasets.metricsDataset,
      AXIOM_TRACES_DATASET: datasets.tracesDataset,
      ...(Option.isSome(maybeCredentials)
        ? {
            AXIOM_API_TOKEN: maybeCredentials.value.apiToken,
            AXIOM_OTLP_ENDPOINT: maybeCredentials.value.otlpEndpoint,
          }
        : {}),
    };
  });

/**
 * Wires stage containers to EU Axiom OTLP telemetry.
 *
 * Prefers persisted `PealTelemetry` stack resources for the current stage (`OtelIngestToken`,
 * `TracesDataset`, `LogsDataset`, `MetricsDataset`). Falls back to explicit deploy env vars
 * (`AXIOM_API_TOKEN`, `AXIOM_OTLP_ENDPOINT`, optional `AXIOM_{TRACES,LOGS,METRICS}_DATASET`)
 * when the telemetry stack has not yet been deployed or its ingest token secret is unavailable.
 *
 * Always passes explicit per-stage `AXIOM_{TRACES,LOGS,METRICS}_DATASET` values because
 * `PealServer` runs with `NODE_ENV=production` in every stage and must never default staging
 * telemetry into `peal-prod-*`.
 */
export const resolveStageAxiomEnvironment = (input: {
  readonly requireTelemetry: boolean;
  readonly stage: string;
}): Effect.Effect<Record<string, StackEnvironmentValue>, Config.ConfigError> =>
  Effect.gen(function* () {
    const maybeFromStack = yield* resolveTelemetryStackAxiomEnvironment(input.stage);

    if (Option.isSome(maybeFromStack)) {
      return maybeFromStack.value;
    }

    return yield* resolveEnvFallbackAxiomEnvironment(input);
  });
