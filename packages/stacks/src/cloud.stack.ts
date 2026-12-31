import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Planetscale from "@alchemy.run/planetscale";
import { mediaUploadHeaders } from "@peal/shared/Platforms";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Stage } from "alchemy/Stage";
import type { PersistedState } from "alchemy/State/State";
import { State } from "alchemy/State/State";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AppContainerInstanceType } from "./cloud-constants.ts";
import {
  ALLOWED_APP_INSTANCE_TYPES,
  BACKUP_CRON_EXPRESSION,
  BACKUP_ENV_CHUNK_KEYS,
  BACKUP_ENV_CHUNK_SLOTS,
  CONTAINER_ENV_CHUNK_MAX_BYTES,
  DEFAULT_APP_INSTANCE_TYPE,
  isAllowedAppInstanceType,
  KEEPALIVE_CRON_EXPRESSION,
  PEAL_BACKUP_CONTAINER_KEY,
  PEAL_SERVER_CONTAINER_KEY,
  SERVER_ENV_CHUNK_KEYS,
  SERVER_ENV_CHUNK_SLOTS,
  splitUtf8IntoChunks,
} from "./cloud-constants.ts";
import {
  isHttpsUrlWithoutCredentials,
  optionalConfigRedacted,
  optionalConfigString,
  PEAL_EU_RESIDENCY,
  pealCloudState,
  resolveBackupImage,
  resolveServerImage,
  resolveStageProviderSecret,
  resolveStageSecret,
} from "./eu-config.ts";
import {
  BACKUP_LOCK_DAYS,
  BACKUP_RETENTION_DAYS,
  deriveR2S3Credentials,
  ensureDistinctBackupKey,
  makeR2BucketReadWritePolicy,
} from "./postgres-backup.ts";
import { TELEMETRY_STACK_NAME } from "./telemetry.stack.ts";

export const CLOUD_STACK_NAME = "PealCloud";
export const CLOUD_POSTGRES_MAX_CONNECTIONS = "16";
export const CLOUD_DATABASE_REGION_SLUG = "eu-central";
export const CLOUD_DATABASE_MAJOR_VERSION = "18";
export const CLOUD_STAGING_DB_CLUSTER_SIZE = "PS_5";
export const CLOUD_PROD_DB_CLUSTER_SIZE = "PS_20";

// Verified multi-arch (linux/amd64 + linux/arm64) OCI / Docker manifest list digest for backup image builds.
export const CLOUD_BACKUP_POSTGRES_IMAGE =
  "postgres:18@sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1";

const DAY_SECONDS = 86_400;
const PROD_DATASET_PREFIX_PATTERN = /^peal-prod(?:uction)?-/iu;

type ContainerEnvironmentValue =
  | string
  | Redacted.Redacted<string>
  | Output.Output<string>
  | Output.Output<Redacted.Redacted<string>>;

const CLOUD_WORKER_MAIN = decodeURIComponent(
  new URL("../worker/cloud-worker.ts", import.meta.url).pathname,
);

const BACKUP_DOCKER_DIR = decodeURIComponent(
  new URL("../docker/postgres-backup", import.meta.url).pathname,
);

const BACKUP_DOCKERFILE_PATH = decodeURIComponent(
  new URL("../docker/postgres-backup/Dockerfile", import.meta.url).pathname,
);

const PROD_BILLING_REQUIRED_STRING_VARS = [
  "STRIPE_BILLING_PORTAL_CONFIGURATION",
  "STRIPE_PORTAL_SWITCH_AGENCY",
  "STRIPE_PORTAL_SWITCH_PRO",
  "STRIPE_PORTAL_SWITCH_SCALE",
  "STRIPE_PRICE_AGENCY",
  "STRIPE_PRICE_PRO",
  "STRIPE_PRICE_SCALE",
] as const;

const PROD_BILLING_REQUIRED_SECRET_VARS = ["STRIPE_API_KEY", "STRIPE_WEBHOOK_SECRET"] as const;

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

const NonEmptyTrimmedStringSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      value.trim().length > 0 ? undefined : "Configuration value must not be empty",
    ),
  ),
);

const CloudInstanceTypeSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const trimmed = value.trim();

      if (trimmed === "basic" || trimmed === "lite" || trimmed === "dev") {
        return `PEAL_CLOUD_INSTANCE_TYPE="${trimmed}" is rejected for the Peal Cloud app server. Use one of: ${ALLOWED_APP_INSTANCE_TYPES.join(", ")}.`;
      }

      if (!isAllowedAppInstanceType(trimmed)) {
        return `PEAL_CLOUD_INSTANCE_TYPE must be one of: ${ALLOWED_APP_INSTANCE_TYPES.join(", ")}.`;
      }

      return undefined;
    }),
  ),
);

/**
 * Resolves `PEAL_CLOUD_INSTANCE_TYPE` for the Peal Cloud app container.
 * Defaults to `"standard-1"`, supports `"standard-2"` (and larger standard tiers),
 * and rejects `"basic"`, `"lite"`, and `"dev"` for the app server.
 */
export const resolveCloudInstanceType: Config.Config<AppContainerInstanceType> =
  optionalConfigString("PEAL_CLOUD_INSTANCE_TYPE").pipe(
    Config.flatMap((maybeRaw) => {
      if (Option.isNone(maybeRaw)) {
        return Config.succeed(DEFAULT_APP_INSTANCE_TYPE);
      }

      return Config.schema(CloudInstanceTypeSchema, "PEAL_CLOUD_INSTANCE_TYPE").pipe(
        Config.map((value) => {
          const trimmed = value.trim();

          return isAllowedAppInstanceType(trimmed) ? trimmed : DEFAULT_APP_INSTANCE_TYPE;
        }),
      );
    }),
  );

/**
 * Safety guard preventing accidental production cutover while Scaleway (`PealApp`) is live:
 * defaults to `true` in non-`prod` stages (`staging`) and `false` in `prod`.
 * When `false`, `PealCloudWorker` deploys with zero `routes` and zero `crons`.
 */
export const resolveCloudCutoverActive = (isProd: boolean): Config.Config<boolean> =>
  Config.Boolean("PEAL_CLOUD_CUTOVER_ACTIVE").pipe(Config.withDefault(!isProd));

const resolveCloudBillingEnvironment = (
  isProd: boolean,
): Effect.Effect<Record<string, ContainerEnvironmentValue>, Config.ConfigError> =>
  Effect.gen(function* () {
    if (isProd) {
      const billingEnabled = yield* Config.Boolean("PEAL_BILLING_ENABLED").pipe(
        Config.withDefault(false),
      );

      if (!billingEnabled) {
        return yield* Effect.fail(
          new Config.ConfigError(
            new ConfigProvider.SourceError({
              message:
                'PEAL_BILLING_ENABLED must be explicitly set to "true" in prod so billing cannot silently deploy disabled.',
            }),
          ),
        );
      }

      const billingEnvironment: Record<string, ContainerEnvironmentValue> = {};
      billingEnvironment["PEAL_BILLING_ENABLED"] = "true";

      for (const envName of PROD_BILLING_REQUIRED_STRING_VARS) {
        const value = yield* Config.schema(NonEmptyTrimmedStringSchema, envName);
        billingEnvironment[envName] = value.trim();
      }

      for (const envName of PROD_BILLING_REQUIRED_SECRET_VARS) {
        const maybeSecret = yield* resolveStageProviderSecret({ isProd: true, name: envName });

        if (Option.isSome(maybeSecret)) {
          billingEnvironment[envName] = maybeSecret.value;
        }
      }

      return billingEnvironment;
    }

    const billingEnvironment: Record<string, ContainerEnvironmentValue> = {};
    const maybeBillingEnabled = yield* optionalConfigString("PEAL_BILLING_ENABLED");

    if (Option.isSome(maybeBillingEnabled)) {
      billingEnvironment["PEAL_BILLING_ENABLED"] = maybeBillingEnabled.value;
    }

    for (const envName of PROD_BILLING_REQUIRED_STRING_VARS) {
      const maybeValue = yield* optionalConfigString(envName);

      if (Option.isSome(maybeValue)) {
        billingEnvironment[envName] = maybeValue.value;
      }
    }

    for (const envName of PROD_BILLING_REQUIRED_SECRET_VARS) {
      const maybeSecret = yield* optionalConfigRedacted(envName);

      if (Option.isSome(maybeSecret)) {
        billingEnvironment[envName] = maybeSecret.value;
      }
    }

    return billingEnvironment;
  });

const makeAxiomConfigError = (stage: string, reason: string): Config.ConfigError =>
  new Config.ConfigError(
    new ConfigProvider.SourceError({
      message: `Axiom telemetry configuration error (stage "${stage}"): ${reason}`,
    }),
  );

const DatasetStateAttrsSchema = Schema.Struct({
  name: Schema.NonEmptyString,
});

const TracesDatasetStateAttrsSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  otelEndpoint: Schema.NonEmptyString,
});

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

const resolveCloudAxiomEnvironment = (input: {
  readonly requireTelemetry: boolean;
  readonly stage: string;
}): Effect.Effect<Record<string, ContainerEnvironmentValue>, Config.ConfigError> =>
  Effect.gen(function* () {
    const maybeStateEffect = yield* Effect.serviceOption(State);

    if (Option.isSome(maybeStateEffect)) {
      const state = yield* maybeStateEffect.value;
      const [tokenState, tracesState, logsState, metricsState] = yield* Effect.all(
        [
          state.get({ fqn: "OtelIngestToken", stack: TELEMETRY_STACK_NAME, stage: input.stage }),
          state.get({ fqn: "TracesDataset", stack: TELEMETRY_STACK_NAME, stage: input.stage }),
          state.get({ fqn: "LogsDataset", stack: TELEMETRY_STACK_NAME, stage: input.stage }),
          state.get({ fqn: "MetricsDataset", stack: TELEMETRY_STACK_NAME, stage: input.stage }),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Effect.mapError((cause) =>
          makeAxiomConfigError(
            input.stage,
            `Failed to read ${TELEMETRY_STACK_NAME} state for stage "${input.stage}": ${String(cause.message)}`,
          ),
        ),
      );

      const stackTraces = decodeTracesDatasetState(tracesState);
      const stackLogsName = decodeDatasetStateName(logsState);
      const stackMetricsName = decodeDatasetStateName(metricsState);

      if (
        hasNonEmptyRedactedToken(tokenState) &&
        stackTraces !== undefined &&
        isHttpsUrlWithoutCredentials(stackTraces.otelEndpoint) &&
        stackLogsName !== undefined &&
        stackLogsName.length > 0 &&
        stackMetricsName !== undefined &&
        stackMetricsName.length > 0
      ) {
        yield* ensureNonProdDatasetIsolation({
          datasetName: stackTraces.name,
          environmentVariable: "AXIOM_TRACES_DATASET",
          stage: input.stage,
        });
        yield* ensureNonProdDatasetIsolation({
          datasetName: stackLogsName,
          environmentVariable: "AXIOM_LOGS_DATASET",
          stage: input.stage,
        });
        yield* ensureNonProdDatasetIsolation({
          datasetName: stackMetricsName,
          environmentVariable: "AXIOM_METRICS_DATASET",
          stage: input.stage,
        });

        const tokenRef = yield* Axiom.ApiToken.ref("OtelIngestToken", {
          stack: TELEMETRY_STACK_NAME,
          stage: input.stage,
        });
        const tracesRef = yield* Axiom.Dataset.ref("TracesDataset", {
          stack: TELEMETRY_STACK_NAME,
          stage: input.stage,
        });
        const logsRef = yield* Axiom.Dataset.ref("LogsDataset", {
          stack: TELEMETRY_STACK_NAME,
          stage: input.stage,
        });
        const metricsRef = yield* Axiom.Dataset.ref("MetricsDataset", {
          stack: TELEMETRY_STACK_NAME,
          stage: input.stage,
        });

        return {
          AXIOM_API_TOKEN: tokenRef.token,
          AXIOM_LOGS_DATASET: logsRef.name,
          AXIOM_METRICS_DATASET: metricsRef.name,
          AXIOM_OTLP_ENDPOINT: tracesRef.otelEndpoint,
          AXIOM_TRACES_DATASET: tracesRef.name,
        };
      }
    }

    const maybeApiToken = yield* optionalConfigRedacted("AXIOM_API_TOKEN");
    const maybeOtlpEndpoint = yield* optionalConfigString("AXIOM_OTLP_ENDPOINT");
    const maybeTracesDataset = yield* optionalConfigString("AXIOM_TRACES_DATASET");
    const maybeLogsDataset = yield* optionalConfigString("AXIOM_LOGS_DATASET");
    const maybeMetricsDataset = yield* optionalConfigString("AXIOM_METRICS_DATASET");

    const tracesDataset = yield* ensureNonProdDatasetIsolation({
      datasetName: Option.getOrElse(maybeTracesDataset, () => `peal-${input.stage}-traces`),
      environmentVariable: "AXIOM_TRACES_DATASET",
      stage: input.stage,
    });
    const logsDataset = yield* ensureNonProdDatasetIsolation({
      datasetName: Option.getOrElse(maybeLogsDataset, () => `peal-${input.stage}-logs`),
      environmentVariable: "AXIOM_LOGS_DATASET",
      stage: input.stage,
    });
    const metricsDataset = yield* ensureNonProdDatasetIsolation({
      datasetName: Option.getOrElse(maybeMetricsDataset, () => `peal-${input.stage}-metrics`),
      environmentVariable: "AXIOM_METRICS_DATASET",
      stage: input.stage,
    });

    const hasToken = Option.isSome(maybeApiToken);
    const hasEndpoint = Option.isSome(maybeOtlpEndpoint);

    if (hasToken && hasEndpoint) {
      if (!isHttpsUrlWithoutCredentials(maybeOtlpEndpoint.value)) {
        return yield* Effect.fail(
          makeAxiomConfigError(
            input.stage,
            "AXIOM_OTLP_ENDPOINT must be a valid https:// URL without embedded credentials.",
          ),
        );
      }

      return {
        AXIOM_API_TOKEN: maybeApiToken.value,
        AXIOM_LOGS_DATASET: logsDataset,
        AXIOM_METRICS_DATASET: metricsDataset,
        AXIOM_OTLP_ENDPOINT: maybeOtlpEndpoint.value,
        AXIOM_TRACES_DATASET: tracesDataset,
      };
    }

    if (hasToken !== hasEndpoint) {
      return yield* Effect.fail(
        makeAxiomConfigError(
          input.stage,
          "AXIOM_API_TOKEN and AXIOM_OTLP_ENDPOINT must either both be set or both be omitted when TelemetryStack state is unavailable.",
        ),
      );
    }

    if (input.requireTelemetry) {
      return yield* Effect.fail(
        makeAxiomConfigError(
          input.stage,
          `No usable ${TELEMETRY_STACK_NAME} state found for stage "${input.stage}" and AXIOM_API_TOKEN / AXIOM_OTLP_ENDPOINT are unset. Deploy ${TELEMETRY_STACK_NAME} for "${input.stage}" or supply both env vars.`,
        ),
      );
    }

    return {
      AXIOM_LOGS_DATASET: logsDataset,
      AXIOM_METRICS_DATASET: metricsDataset,
      AXIOM_TRACES_DATASET: tracesDataset,
    };
  });

const resolveCloudBackupKey = (input: {
  readonly authSecret: Redacted.Redacted<string>;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly maybeOpsToken: Option.Option<Redacted.Redacted<string>>;
  readonly stage: string;
}): Effect.Effect<Redacted.Redacted<string>, Config.ConfigError> =>
  Effect.gen(function* () {
    const backupKey = yield* resolveStageSecret({
      minLength: 32,
      name: "PEAL_BACKUP_ENCRYPTION_KEY",
    });

    const otherSecrets: Array<readonly [string, Redacted.Redacted<string>]> = [
      ["PEAL_ENCRYPTION_KEY", input.encryptionKey],
      ["BETTER_AUTH_SECRET", input.authSecret],
    ];

    if (Option.isSome(input.maybeOpsToken)) {
      otherSecrets.push(["PEAL_CLOUD_OPS_TOKEN", input.maybeOpsToken.value]);
    }

    yield* ensureDistinctBackupKey({
      backupKey,
      otherSecrets,
      stage: input.stage,
    }).pipe(
      Effect.mapError(
        ({ message }) => new Config.ConfigError(new ConfigProvider.SourceError({ message })),
      ),
    );

    return backupKey;
  });

const resolveOptionalOpsToken = (): Effect.Effect<
  Option.Option<Redacted.Redacted<string>>,
  Config.ConfigError
> =>
  Effect.gen(function* () {
    const maybeRaw = yield* optionalConfigRedacted("PEAL_CLOUD_OPS_TOKEN");

    if (Option.isNone(maybeRaw)) {
      return Option.none();
    }

    const validated = yield* resolveStageSecret({
      minLength: 32,
      name: "PEAL_CLOUD_OPS_TOKEN",
    });

    return Option.some(validated);
  });

const encodeChunkedContainerSecrets = <const Keys extends readonly string[]>(input: {
  readonly environment: Readonly<Record<string, ContainerEnvironmentValue>>;
  readonly keys: Keys;
  readonly slots: number;
}): Record<Keys[number], Output.Output<Redacted.Redacted<string>>> => {
  const entries = Object.entries(input.environment);
  const outputs = entries.map(([key, value]): Output.Output<readonly [string, string]> => {
    const valueOutput: Output.Output<string | Redacted.Redacted<string>> = Output.isOutput(value)
      ? value
      : Output.asOutput(value);

    return valueOutput.pipe(
      Output.map((resolved): readonly [string, string] => [
        key,
        Redacted.isRedacted(resolved) ? Redacted.value(resolved) : resolved,
      ]),
    );
  });

  const chunksOutput = Output.all(...outputs).pipe(
    Output.map((pairs) =>
      splitUtf8IntoChunks({
        maxBytesPerChunk: CONTAINER_ENV_CHUNK_MAX_BYTES,
        slots: input.slots,
        value: JSON.stringify(Object.fromEntries(pairs)),
      }),
    ),
  );

  const bindings: Record<string, Output.Output<Redacted.Redacted<string>>> = {};

  for (let index = 0; index < input.keys.length; index += 1) {
    const bindingKey = input.keys[index];

    if (bindingKey !== undefined) {
      bindings[bindingKey] = chunksOutput.pipe(
        Output.map((chunks) => Redacted.make(chunks[index] ?? "")),
      );
    }
  }

  return bindings;
};

/**
 * Standalone EU-resident Peal Cloud stack on Cloudflare Containers + PlanetScale Frankfurt:
 * - Managed PlanetScale PostgreSQL 18 (`Planetscale.PostgresDatabase` in `eu-central`, ARM,
 *   `PS_5` staging / `PS_20` + 2 replicas prod) and `Planetscale.PostgresRole` wiring its direct
 *   `:5432` `sslmode=verify-full` `connectionUrl` into both app and backup containers (no Hyperdrive)
 * - Thin Cloudflare Worker (`peal-cloud-${stage}`) proxying both `apiHostname` and
 *   `appHostname` via zone routes (gated by `PEAL_CLOUD_CUTOVER_ACTIVE`, defaulting `false` in `prod`)
 * - EU Durable Object (`PealCloudPrimary`, `jurisdiction("eu")`, `locationHint: "weur"`)
 *   running `PealServerContainer` (`schedulingPolicy: "durable_object"`, `standard-1` default)
 *   with 6-hour inactivity timeout, 180s boot grace, 3-strike `/healthz` liveness alarm,
 *   5-minute cron arming, and 45s graceful rollout on image/instance/env-hash changes
 * - Chunked `secret_text` container env bindings (4 KB max per var, staying below Cloudflare's 5 KB cap)
 *   with `PEAL_POSTGRES_MAX_CONNECTIONS="16"`
 * - Dedicated EU R2 media bucket (`peal-cloud-${stage}-media`) + bucket-scoped S3 token
 * - Dedicated EU R2 backup bucket (`peal-cloud-${stage}-postgres-backups`, 4d lock < 5d expiry)
 *   + scale-to-zero EU Backup Durable Object (`PealCloudBackup`, `instance: "basic"`) triggered
 *   every 6 hours and on-demand via authenticated `/__peal_ops/backup`
 * - Zero Cloudflare logpush or non-EU Worker/Container log storage (`observability.enabled: false`
 *   and `observability.logs.enabled: false`); all app/backup telemetry ships to EU Axiom OTLP.
 */
export const cloudStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;
  const digest = yield* Digest.Digest;
  const isProd = stage === "prod";

  const apiHostname = isProd ? "api.peal.social" : `${stage}-api.peal.social`;
  const appHostname = isProd ? "app.peal.social" : `${stage}-app.peal.social`;
  const apiUrl = `https://${apiHostname}`;
  const appUrl = `https://${appHostname}`;

  const cutoverActive = yield* resolveCloudCutoverActive(isProd);
  const instanceType = yield* resolveCloudInstanceType;
  const maybeDatabaseName = yield* optionalConfigString("PEAL_CLOUD_DB_NAME");
  const maybeClusterSize = yield* optionalConfigString("PEAL_CLOUD_DB_CLUSTER_SIZE");
  const databaseName = Option.getOrElse(maybeDatabaseName, () => `peal-${stage}`);
  const databaseClusterSize = Option.getOrElse(maybeClusterSize, () =>
    isProd ? CLOUD_PROD_DB_CLUSTER_SIZE : CLOUD_STAGING_DB_CLUSTER_SIZE,
  );
  const authSecret = yield* resolveStageSecret({
    minLength: 32,
    name: "BETTER_AUTH_SECRET",
  });
  const encryptionKey = yield* resolveStageSecret({
    minLength: 32,
    name: "PEAL_ENCRYPTION_KEY",
  });
  const maybeOpsToken = yield* resolveOptionalOpsToken();
  const backupKey = yield* resolveCloudBackupKey({
    authSecret,
    encryptionKey,
    maybeOpsToken,
    stage,
  });
  const billingEnvironment = yield* resolveCloudBillingEnvironment(isProd);
  const maybeResendApiKey = yield* resolveStageProviderSecret({
    isProd,
    name: "RESEND_API_KEY",
  });
  const maybeResendWebhookSecret = yield* resolveStageProviderSecret({
    isProd: false,
    name: "RESEND_WEBHOOK_SECRET",
  });
  const emailFrom = yield* Config.String("PEAL_EMAIL_FROM").pipe(
    Config.withDefault("Peal <no-reply@peal.social>"),
  );
  const maybeMediaHostname = yield* optionalConfigString("PEAL_CLOUD_MEDIA_HOSTNAME");
  const serverImage = yield* resolveServerImage(isProd);
  const maybeBackupImage = yield* resolveBackupImage;
  const axiomEnvironment = yield* resolveCloudAxiomEnvironment({
    requireTelemetry: isProd,
    stage,
  });

  const optionalEnvironment: Record<string, ContainerEnvironmentValue> = {};

  for (const envName of OPTIONAL_STRING_ENV_VARS) {
    const maybeValue = yield* optionalConfigString(envName);

    if (Option.isSome(maybeValue)) {
      optionalEnvironment[envName] = maybeValue.value;
    }
  }

  for (const envName of OPTIONAL_SECRET_ENV_VARS) {
    const maybeSecret = yield* optionalConfigRedacted(envName);

    if (Option.isSome(maybeSecret)) {
      optionalEnvironment[envName] = maybeSecret.value;
    }
  }

  // 1. Managed PlanetScale Frankfurt PostgreSQL 18 database + direct :5432 role
  const database = yield* Planetscale.PostgresDatabase("PealCloudDatabase", {
    arch: "arm",
    clusterSize: databaseClusterSize,
    deletionProtection: isProd,
    majorVersion: CLOUD_DATABASE_MAJOR_VERSION,
    name: databaseName,
    region: { slug: CLOUD_DATABASE_REGION_SLUG },
    replicas: isProd ? 2 : 0,
  }).pipe(adopt(true), RemovalPolicy.protect(isProd));

  const serverRole = yield* Planetscale.PostgresRole("PealCloudServerRole", {
    branch: database.defaultBranch,
    database,
    inheritedRoles: ["postgres"],
    successor: "postgres",
  });

  // 2. Dedicated EU R2 media bucket + bucket-scoped S3 credentials
  const mediaBucket = yield* Cloudflare.R2.Bucket("PealCloudMediaBucket", {
    cors: [
      {
        allowedHeaders: [...mediaUploadHeaders, "x-amz-*"],
        allowedMethods: ["GET", "PUT", "HEAD"],
        allowedOrigins: [appUrl, apiUrl],
        exposeHeaders: ["etag"],
        id: "peal-direct-media-uploads",
        maxAgeSeconds: 3600,
      },
    ],
    ...(Option.isSome(maybeMediaHostname)
      ? { domains: [{ minTLS: "1.2" as const, name: maybeMediaHostname.value }] }
      : {}),
    jurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
    locationHint: PEAL_EU_RESIDENCY.cloudflareLocationHint,
    name: `peal-cloud-${stage}-media`,
  }).pipe(RemovalPolicy.protect(isProd));

  const mediaS3Token = yield* Cloudflare.ApiToken.AccountApiToken("PealCloudMediaS3Token", {
    name: `peal-cloud-${stage}-r2-s3`,
    policies: [makeR2BucketReadWritePolicy(mediaBucket)],
  });

  const mediaS3 = deriveR2S3Credentials({
    bucket: mediaBucket,
    digest,
    token: mediaS3Token,
  });

  // 3. Dedicated EU R2 backup bucket (4d object lock < 5d expiry, 1d multipart abort) + S3 token
  const backupBucket = yield* Cloudflare.R2.Bucket("PealCloudBackupBucket", {
    jurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
    lifecycleRules: [
      {
        abortMultipartUploadsTransition: { condition: { maxAge: DAY_SECONDS, type: "Age" } },
        enabled: true,
        id: "abort-incomplete-uploads",
        prefix: "",
      },
      {
        deleteObjectsTransition: {
          condition: { maxAge: BACKUP_RETENTION_DAYS * DAY_SECONDS, type: "Age" },
        },
        enabled: true,
        id: "expire-backups",
        prefix: "",
      },
    ],
    locationHint: PEAL_EU_RESIDENCY.cloudflareLocationHint,
    locks: [
      {
        condition: { maxAgeSeconds: BACKUP_LOCK_DAYS * DAY_SECONDS, type: "Age" },
        enabled: true,
        id: "lock-recent-backups",
        prefix: "",
      },
    ],
    name: `peal-cloud-${stage}-postgres-backups`,
  }).pipe(RemovalPolicy.protect(isProd));

  const backupS3Token = yield* Cloudflare.ApiToken.AccountApiToken("PealCloudBackupS3Token", {
    name: `peal-cloud-${stage}-r2-backups`,
    policies: [makeR2BucketReadWritePolicy(backupBucket)],
  });

  const backupS3 = deriveR2S3Credentials({
    bucket: backupBucket,
    digest,
    token: backupS3Token,
  });

  // 4. Container environment payloads (chunked into <=4 KB secret_text bindings)
  const serverEnvironment = {
    BETTER_AUTH_SECRET: authSecret,
    DATABASE_URL: serverRole.connectionUrl,
    HOST: "0.0.0.0",
    NODE_ENV: "production",
    PEAL_API_URL: apiUrl,
    PEAL_APP_DIST_DIR: "/app/packages/app/dist",
    PEAL_APP_URL: appUrl,
    PEAL_EMAIL_FROM: emailFrom,
    PEAL_ENCRYPTION_KEY: encryptionKey,
    PEAL_POSTGRES_MAX_CONNECTIONS: CLOUD_POSTGRES_MAX_CONNECTIONS,
    PEAL_SERVER_IMAGE: serverImage,
    PORT: "3001",
    POSTHOG_API_HOST: PEAL_EU_RESIDENCY.posthogApiHost,
    POSTHOG_HOST: PEAL_EU_RESIDENCY.posthogHost,
    S3_ACCESS_KEY_ID: mediaS3.s3AccessKeyId,
    S3_BUCKET: mediaBucket.bucketName,
    S3_ENDPOINT: mediaS3.s3Endpoint,
    S3_REGION: "auto",
    S3_SECRET_ACCESS_KEY: mediaS3.s3SecretAccessKey,
    ...(Option.isSome(maybeMediaHostname)
      ? { S3_PUBLIC_BASE_URL: `https://${maybeMediaHostname.value}` }
      : {}),
    ...(isProd ? { TIKTOK_REDIRECT_URI: `${appUrl}/connect/tiktok/callback` } : {}),
    ...(Option.isSome(maybeResendApiKey) ? { RESEND_API_KEY: maybeResendApiKey.value } : {}),
    ...(Option.isSome(maybeResendWebhookSecret)
      ? { RESEND_WEBHOOK_SECRET: maybeResendWebhookSecret.value }
      : {}),
    ...billingEnvironment,
    ...axiomEnvironment,
    ...optionalEnvironment,
  } satisfies Record<string, ContainerEnvironmentValue>;

  const backupAxiomLogsEnvironment: Record<string, ContainerEnvironmentValue> = {};

  for (const key of ["AXIOM_API_TOKEN", "AXIOM_LOGS_DATASET", "AXIOM_OTLP_ENDPOINT"] as const) {
    const value = axiomEnvironment[key];

    if (value !== undefined) {
      backupAxiomLogsEnvironment[key] = value;
    }
  }

  const backupEnvironment = {
    DATABASE_URL: serverRole.connectionUrl,
    NODE_ENV: "production",
    PEAL_BACKUP_ENCRYPTION_KEY: backupKey,
    PEAL_SERVER_IMAGE: serverImage,
    PGSSLROOTCERT: "system",
    S3_ACCESS_KEY_ID: backupS3.s3AccessKeyId,
    S3_BUCKET: backupBucket.bucketName,
    S3_ENDPOINT: backupS3.s3Endpoint,
    S3_REGION: "auto",
    S3_SECRET_ACCESS_KEY: backupS3.s3SecretAccessKey,
    ...backupAxiomLogsEnvironment,
  } satisfies Record<string, ContainerEnvironmentValue>;

  const serverEnvChunkBindings = encodeChunkedContainerSecrets({
    environment: serverEnvironment,
    keys: SERVER_ENV_CHUNK_KEYS,
    slots: SERVER_ENV_CHUNK_SLOTS,
  });

  const backupEnvChunkBindings = encodeChunkedContainerSecrets({
    environment: backupEnvironment,
    keys: BACKUP_ENV_CHUNK_KEYS,
    slots: BACKUP_ENV_CHUNK_SLOTS,
  });

  // 5. Durable Object-managed EU Containers (zero Cloudflare log storage outside EU)
  const serverContainer = Cloudflare.Container(PEAL_SERVER_CONTAINER_KEY, {
    image: serverImage,
    observability: { logs: { enabled: false } },
    schedulingPolicy: "durable_object",
  });

  const backupContainer = Option.match(maybeBackupImage, {
    onNone: () =>
      Cloudflare.Container(PEAL_BACKUP_CONTAINER_KEY, {
        build: {
          args: {
            PEAL_SERVER_IMAGE: serverImage,
            POSTGRES_IMAGE: CLOUD_BACKUP_POSTGRES_IMAGE,
          },
        },
        context: BACKUP_DOCKER_DIR,
        dockerfile: BACKUP_DOCKERFILE_PATH,
        observability: { logs: { enabled: false } },
        schedulingPolicy: "durable_object",
      }),
    onSome: (publishedBackupImage) =>
      Cloudflare.Container(PEAL_BACKUP_CONTAINER_KEY, {
        image: publishedBackupImage,
        observability: { logs: { enabled: false } },
        schedulingPolicy: "durable_object",
      }),
  });

  // 6. Thin Cloudflare Worker + EU Durable Objects (routes/crons gated by PEAL_CLOUD_CUTOVER_ACTIVE)
  const worker = yield* Cloudflare.Worker("PealCloudWorker", {
    crons: cutoverActive ? [KEEPALIVE_CRON_EXPRESSION, BACKUP_CRON_EXPRESSION] : [],
    env: {
      ...backupEnvChunkBindings,
      PEAL_CLOUD_BACKUP: Cloudflare.DurableObject("PealCloudBackup", {
        containers: [backupContainer],
      }),
      PEAL_CLOUD_INSTANCE_TYPE: instanceType,
      ...(Option.isSome(maybeOpsToken) ? { PEAL_CLOUD_OPS_TOKEN: maybeOpsToken.value } : {}),
      PEAL_CLOUD_PRIMARY: Cloudflare.DurableObject("PealCloudPrimary", {
        containers: [serverContainer],
      }),
      ...serverEnvChunkBindings,
      PEAL_SERVER_IMAGE: serverImage,
    },
    logpush: false,
    main: CLOUD_WORKER_MAIN,
    name: `peal-cloud-${stage}`,
    observability: {
      enabled: false,
      logs: { enabled: false, invocationLogs: false },
      traces: { enabled: false },
    },
    routes: cutoverActive
      ? [
          { pattern: `${apiHostname}/*`, zoneName: "peal.social" },
          { pattern: `${appHostname}/*`, zoneName: "peal.social" },
        ]
      : [],
    workersDev: false,
  });

  return {
    apiUrl,
    appUrl,
    backupBucketName: backupBucket.bucketName,
    backupS3Endpoint: backupS3.s3Endpoint,
    cutoverActive,
    databaseClusterSize,
    databaseName: database.name,
    databaseRegion: CLOUD_DATABASE_REGION_SLUG,
    euJurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
    instanceType,
    mediaBucketName: mediaBucket.bucketName,
    mediaS3Endpoint: mediaS3.s3Endpoint,
    opsEndpointsEnabled: Option.isSome(maybeOpsToken),
    serverImage,
    stage,
    workerName: worker.workerName,
  };
});

export const CloudStack = Alchemy.Stack(
  CLOUD_STACK_NAME,
  {
    providers: Cloudflare.providers().pipe(Layer.provideMerge(Planetscale.providers())),
    state: pealCloudState(),
  },
  cloudStackProgram,
);

export default CloudStack;
