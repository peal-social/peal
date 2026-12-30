import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import { DockerEnvironment } from "@alchemy.run/docker/Docker";
import * as Stripe from "@alchemy.run/stripe";
import { mediaUploadHeaders } from "@peal/shared/Platforms";
import { planRateCard, scaleAccountPricing } from "@peal/shared/Pricing";
import * as Alchemy from "alchemy";
import type { Input } from "alchemy/Input";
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
import {
  buildPostgresUrl,
  isHttpsUrlWithoutCredentials,
  optionalConfigRedacted,
  optionalConfigString,
  PEAL_EU_RESIDENCY,
  pealCloudState,
  resolveDockerSshEndpoint,
  resolveBackupImage,
  resolveServerImage,
  resolveStageProviderSecret,
  resolveStageSecret,
} from "./eu-config.ts";
import {
  deriveR2S3Credentials,
  ensureDistinctBackupKey,
  DAY_SECONDS,
  makeR2BucketReadWritePolicy,
  postgresBackup,
} from "./postgres-backup.ts";
import { TELEMETRY_STACK_NAME } from "./telemetry.stack.ts";

// Verified multi-arch (linux/amd64 + linux/arm64) OCI / Docker manifest list digests.
const POSTGRES_IMAGE =
  "postgres:18@sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1";
const CLOUDFLARED_IMAGE =
  "cloudflare/cloudflared:2026.2.0@sha256:404528c1cd63c3eb882c257ae524919e4376115e6fe57befca8d603656a91a4c";

// Official `postgres:18` starts as root to chown/chmod PGDATA and drop privileges via `gosu`.
const POSTGRES_CAP_ADD = ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"];

const CONTAINER_LOG_OPTIONS = {
  "max-file": "5",
  "max-size": "25m",
} satisfies Record<string, string>;

const STEADY_BUILD_ENV = { BUILDX_NO_DEFAULT_ATTESTATIONS: "1" } as const;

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

class MissingStripeWebhookSecretError extends Schema.TaggedError<
  MissingStripeWebhookSecretError,
  { readonly brand: unique symbol }
>()("MissingStripeWebhookSecretError", {
  stage: Schema.String,
}) {}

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

const PROD_DATASET_PREFIX_PATTERN = /^peal-prod(?:uction)?-/iu;

const ensureNonProdDatasetIsolation = (
  stage: string,
  {
    datasetName,
    environmentVariable,
  }: { readonly datasetName: string; readonly environmentVariable: string },
): Effect.Effect<string, Config.ConfigError> => {
  const trimmed = datasetName.trim();

  return stage !== "prod" && PROD_DATASET_PREFIX_PATTERN.test(trimmed)
    ? Effect.fail(
        makeAxiomConfigError(
          stage,
          `${environmentVariable}="${datasetName}" targets a production dataset from non-prod stage "${stage}".`,
        ),
      )
    : Effect.succeed(trimmed);
};

/**
 * Wires `PealServer` to EU Axiom OTLP telemetry.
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
const resolveAxiomServerEnvironment = (
  stage: string,
  requireTelemetry: boolean,
): Effect.Effect<Record<string, Input<string | Redacted.Redacted<string>>>, Config.ConfigError> =>
  Effect.gen(function* () {
    const maybeStateEffect = yield* Effect.serviceOption(State);

    if (Option.isSome(maybeStateEffect)) {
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
        yield* ensureNonProdDatasetIsolation(stage, {
          datasetName: stackTraces.name,
          environmentVariable: "AXIOM_TRACES_DATASET",
        });
        yield* ensureNonProdDatasetIsolation(stage, {
          datasetName: stackLogsName,
          environmentVariable: "AXIOM_LOGS_DATASET",
        });
        yield* ensureNonProdDatasetIsolation(stage, {
          datasetName: stackMetricsName,
          environmentVariable: "AXIOM_METRICS_DATASET",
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

        return {
          AXIOM_API_TOKEN: tokenRef.token,
          AXIOM_LOGS_DATASET: logsRef.name,
          AXIOM_METRICS_DATASET: metricsRef.name,
          AXIOM_OTLP_ENDPOINT: tracesRef.otelEndpoint,
          AXIOM_TRACES_DATASET: tracesRef.name,
        };
      }
    }

    const envApiToken = yield* optionalConfigRedacted("AXIOM_API_TOKEN");
    const envOtlpEndpoint = yield* optionalConfigString("AXIOM_OTLP_ENDPOINT");
    const envTracesDataset = yield* optionalConfigString("AXIOM_TRACES_DATASET");
    const envLogsDataset = yield* optionalConfigString("AXIOM_LOGS_DATASET");
    const envMetricsDataset = yield* optionalConfigString("AXIOM_METRICS_DATASET");

    const tracesDataset = yield* ensureNonProdDatasetIsolation(stage, {
      datasetName: Option.getOrElse(envTracesDataset, () => `peal-${stage}-traces`),
      environmentVariable: "AXIOM_TRACES_DATASET",
    });
    const logsDataset = yield* ensureNonProdDatasetIsolation(stage, {
      datasetName: Option.getOrElse(envLogsDataset, () => `peal-${stage}-logs`),
      environmentVariable: "AXIOM_LOGS_DATASET",
    });
    const metricsDataset = yield* ensureNonProdDatasetIsolation(stage, {
      datasetName: Option.getOrElse(envMetricsDataset, () => `peal-${stage}-metrics`),
      environmentVariable: "AXIOM_METRICS_DATASET",
    });

    const hasToken = Option.isSome(envApiToken);
    const hasEndpoint = Option.isSome(envOtlpEndpoint);

    if (hasToken && hasEndpoint) {
      if (!isHttpsUrlWithoutCredentials(envOtlpEndpoint.value)) {
        return yield* Effect.fail(
          makeAxiomConfigError(
            stage,
            "AXIOM_OTLP_ENDPOINT must be a valid https:// URL without embedded credentials.",
          ),
        );
      }

      return {
        AXIOM_API_TOKEN: envApiToken.value,
        AXIOM_LOGS_DATASET: logsDataset,
        AXIOM_METRICS_DATASET: metricsDataset,
        AXIOM_OTLP_ENDPOINT: envOtlpEndpoint.value,
        AXIOM_TRACES_DATASET: tracesDataset,
      };
    }

    if (hasToken !== hasEndpoint) {
      return yield* Effect.fail(
        makeAxiomConfigError(
          stage,
          "AXIOM_API_TOKEN and AXIOM_OTLP_ENDPOINT must either both be set or both be omitted when TelemetryStack state is unavailable.",
        ),
      );
    }

    if (requireTelemetry) {
      return yield* Effect.fail(
        makeAxiomConfigError(
          stage,
          `No usable ${TELEMETRY_STACK_NAME} state found for stage "${stage}" and AXIOM_API_TOKEN / AXIOM_OTLP_ENDPOINT are unset. Deploy ${TELEMETRY_STACK_NAME} for "${stage}" or supply both env vars.`,
        ),
      );
    }

    return {
      AXIOM_LOGS_DATASET: logsDataset,
      AXIOM_METRICS_DATASET: metricsDataset,
      AXIOM_TRACES_DATASET: tracesDataset,
    };
  });

const resolveOptionalBackupKey = (input: {
  readonly authSecret: Redacted.Redacted<string>;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly postgresPassword: Redacted.Redacted<string>;
  readonly stage: string;
}): Effect.Effect<Option.Option<Redacted.Redacted<string>>, Config.ConfigError> =>
  Effect.gen(function* () {
    // Off until the owner sets the key for a stage. Once set, it must be a real secret in every stage.
    const maybeBackupKey = yield* optionalConfigRedacted("PEAL_BACKUP_ENCRYPTION_KEY");

    if (Option.isNone(maybeBackupKey)) {
      return Option.none();
    }

    const validated = yield* resolveStageSecret({
      minLength: 32,
      name: "PEAL_BACKUP_ENCRYPTION_KEY",
    });

    yield* ensureDistinctBackupKey({
      backupKey: validated,
      otherSecrets: [
        ["PEAL_ENCRYPTION_KEY", input.encryptionKey],
        ["PEAL_POSTGRES_PASSWORD", input.postgresPassword],
        ["BETTER_AUTH_SECRET", input.authSecret],
      ],
      stage: input.stage,
    }).pipe(
      Effect.mapError(
        ({ message }) => new Config.ConfigError(new ConfigProvider.SourceError({ message })),
      ),
    );

    return Option.some(validated);
  });

const formatBackupOutputs = (backup: { readonly bucket: Cloudflare.R2.Bucket } | undefined) =>
  backup !== undefined
    ? {
        backupBucketName: backup.bucket.bucketName,
        postgresBackups: "enabled" as const,
      }
    : {
        postgresBackups: "disabled" as const,
      };

/**
 * EU-first Peal Cloud application stack on a remote Scaleway Start-2-L Docker host:
 * - `Docker.Context` over SSH (`PEAL_DOCKER_SSH_HOST`, fail-closed in `prod`)
 * - Cloudflare Tunnel + proxied split-origin DNS (`api.peal.social` + `app.peal.social` with explicit CORS)
 * - Cloudflare R2 EU media bucket (`jurisdiction: "eu"`, `locationHint: "weur"`, browser upload CORS)
 *   + bucket-scoped R2 S3 credentials (`AccountApiToken`, identical to `Cloudflare.R2.S3Credentials`)
 * - Running Docker containers (`start: true`, healthchecks, DAG ordering) for `postgres:18`, `PealServer`, and `cloudflared`
 * - Stripe EU flat USD catalog (`$29 Pro / $49 Agency / $99 Scale`), `/webhooks/stripe` signing secret wired into `PealServer`,
 *   and `prod`-only account-global `Stripe.TaxSettings` (`headOffice.country: "FR"`)
 * - Resend EU (`RESEND_API_KEY` + `PEAL_EMAIL_FROM`) and PostHog EU (`https://eu.i.posthog.com`)
 * - Remote Cloudflare state backend (`Cloudflare.state()`).
 *
 * Self-hosters remain completely unaffected: root `docker-compose.yaml` stays 2 containers with zero cloud lock-in.
 */
export const appStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;
  const digest = yield* Digest.Digest;
  const isProd = stage === "prod";

  const apiHostname = isProd ? "api.peal.social" : `${stage}-api.peal.social`;
  const appHostname = isProd ? "app.peal.social" : `${stage}-app.peal.social`;
  const mediaHostname = isProd ? "media.peal.social" : `${stage}-media.peal.social`;
  const apiUrl = `https://${apiHostname}`;
  const appUrl = `https://${appHostname}`;

  const dockerSshEndpoint = yield* resolveDockerSshEndpoint(isProd);
  // Every stage gets a public Cloudflare Tunnel, so none may run on built-in secrets.
  const postgresPassword = yield* resolveStageSecret({
    minLength: 16,
    name: "PEAL_POSTGRES_PASSWORD",
  });
  const authSecret = yield* resolveStageSecret({
    minLength: 32,
    name: "BETTER_AUTH_SECRET",
  });
  const encryptionKey = yield* resolveStageSecret({
    minLength: 32,
    name: "PEAL_ENCRYPTION_KEY",
  });
  const backupKey = yield* resolveOptionalBackupKey({
    authSecret,
    encryptionKey,
    postgresPassword,
    stage,
  });
  const stripeApiKey = yield* resolveStageProviderSecret({
    isProd,
    name: "STRIPE_API_KEY",
  });
  const resendApiKey = yield* resolveStageProviderSecret({
    isProd,
    name: "RESEND_API_KEY",
  });
  // Optional in all stages so deploys without a Resend webhook endpoint keep working;
  // POST /api/webhooks/resend fails closed with 503 whenever unset.
  const resendWebhookSecret = yield* resolveStageProviderSecret({
    isProd: false,
    name: "RESEND_WEBHOOK_SECRET",
  });
  const emailFrom = yield* Config.String("PEAL_EMAIL_FROM").pipe(
    Config.withDefault("Peal <no-reply@peal.social>"),
  );
  const serverImage = yield* resolveServerImage(isProd);
  const backupImage = yield* resolveBackupImage;
  const axiomEnvironment = yield* resolveAxiomServerEnvironment(
    stage,
    isProd || Option.isSome(dockerSshEndpoint),
  );

  const optionalEnvironment: Record<string, Input<string | Redacted.Redacted<string>>> = {};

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

  // 1. Cloudflare R2 EU media bucket (zero-recompression originals, EU jurisdiction + browser upload CORS)
  const mediaBucket = yield* Cloudflare.R2.Bucket("PealMediaBucket", {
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
    // Social networks download a post's files from here. TikTok reads photos only from a domain
    // verified for its app, and `peal.social` is. A file's address holds an id nobody can guess,
    // and the bucket can't be listed through a custom domain.
    domains: [{ minTLS: "1.2", name: mediaHostname }],
    jurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
    lifecycleRules: [
      {
        // Upload addresses work for 15 minutes, so nobody is still sending parts a day later.
        abortMultipartUploadsTransition: { condition: { maxAge: DAY_SECONDS, type: "Age" } },
        enabled: true,
        id: "abort-incomplete-uploads",
        prefix: "",
      },
    ],
    locationHint: PEAL_EU_RESIDENCY.cloudflareLocationHint,
    name: `peal-${stage}-media`,
  }).pipe(RemovalPolicy.protect(isProd));

  // Bucket-scoped R2 S3 API token for Docker container SigV4 signing (same derivation as Cloudflare.R2.S3Credentials)
  const mediaS3Token = yield* Cloudflare.ApiToken.AccountApiToken("PealMediaS3Token", {
    name: `peal-${stage}-r2-s3`,
    policies: [makeR2BucketReadWritePolicy(mediaBucket)],
  });

  const { s3AccessKeyId, s3Endpoint, s3SecretAccessKey } = deriveR2S3Credentials({
    bucket: mediaBucket,
    digest,
    token: mediaS3Token,
  });

  // 2. Stripe EU USD catalog ($29 Pro, $49 Agency, $99 Scale + $1 per account past 100) + /webhooks/stripe
  // Account-global Stripe.TaxSettings is reconciled exclusively in `prod` to avoid cross-stage contention.
  const taxSettings = isProd
    ? yield* Stripe.TaxSettings("PealStripeTaxSettings", {
        defaults: {
          taxBehavior: "exclusive",
        },
        headOffice: {
          address: {
            country: PEAL_EU_RESIDENCY.stripeHeadOfficeCountry,
          },
        },
      })
    : undefined;

  // Buyers read the name and description at checkout. Stripe keeps the description on the product,
  // so each plan needs its own product to say which plan it is.
  const planProduct = (logicalId: string, planName: string) =>
    Stripe.Product(logicalId, {
      description: `${planName} plan`,
      name: isProd ? "Peal Cloud" : `Peal Cloud (${stage})`,
      statementDescriptor: "PEAL SOCIAL",
      // Software as a service, business use. Managed Payments only sells products with an eligible code.
      taxCode: "txcd_10103001",
    });
  const proProduct = yield* planProduct("PealProProduct", "Pro");
  const agencyProduct = yield* planProduct("PealAgencyProduct", "Agency");
  const scaleProduct = yield* planProduct("PealScaleProduct", "Scale");

  // A Stripe price can't move to another product, and Alchemy fails when asked to: to change a
  // price's product, give the price a new logical ID.
  const proPrice = yield* Stripe.Price("PealProPlanPrice", {
    currency: "usd",
    lookupKey: `peal_${stage}_pro_monthly`,
    nickname: "Pro ($29/mo · 10 connections)",
    product: proProduct,
    recurring: { interval: "month" },
    taxBehavior: "exclusive",
    unitAmount: planRateCard.pro.monthlyPriceUsdCents,
  });

  const agencyPrice = yield* Stripe.Price("PealAgencyPlanPrice", {
    currency: "usd",
    lookupKey: `peal_${stage}_agency_monthly`,
    nickname: "Agency ($49/mo · 30 connections + client links)",
    product: agencyProduct,
    recurring: { interval: "month" },
    taxBehavior: "exclusive",
    unitAmount: planRateCard.agency.monthlyPriceUsdCents,
  });

  const scalePrice = yield* Stripe.Price("PealScalePlanPrice", {
    currency: "usd",
    lookupKey: `peal_${stage}_scale_monthly`,
    nickname: "Scale ($99/mo · 100 connections, then $1 each)",
    product: scaleProduct,
    recurring: { interval: "month" },
    taxBehavior: "exclusive",
    // The server sets the subscription quantity to the connected account count.
    tiers: [
      {
        flatAmount: planRateCard.scale.monthlyPriceUsdCents,
        unitAmount: 0,
        upTo: scaleAccountPricing.includedSocialAccounts,
      },
      { unitAmount: scaleAccountPricing.extraSocialAccountUsdCents, upTo: "inf" },
    ],
    tiersMode: "graduated",
  });

  // Stripe rejects two prices with the same product, currency and interval in one portal
  // configuration, so each paid plan gets its own switch configuration offering only that price.
  const editableCustomerDetails: Stripe.CustomerUpdateAllowedUpdate[] = [
    "address",
    "name",
    "tax_id",
  ];
  const portalDefaults = {
    defaultReturnUrl: `${appUrl}/settings/billing`,
    features: {
      customerUpdate: { allowedUpdates: editableCustomerDetails, enabled: true },
      invoiceHistory: { enabled: true },
      paymentMethodUpdate: { enabled: true },
      subscriptionCancel: { enabled: true, mode: "at_period_end" as const },
    },
  };
  const portalName = isProd ? "Peal Cloud Billing Portal" : `Peal Cloud Billing Portal (${stage})`;

  const customerPortal = yield* Stripe.BillingPortalConfiguration("PealCustomerPortal", {
    ...portalDefaults,
    features: { ...portalDefaults.features, subscriptionUpdate: { enabled: false } },
    name: portalName,
  });

  // The server picks the quantity in each switch link: the account count for Scale, 1 otherwise.
  // Links may change it because "quantity" is allowed below. Don't make it adjustable: customers
  // could then edit it, and Stripe refuses a maximum of 1.
  const planSwitchPortal = (
    logicalId: string,
    {
      planName,
      price,
      product,
    }: {
      readonly planName: string;
      readonly price: Stripe.Price;
      readonly product: Stripe.Product;
    },
  ) =>
    Stripe.BillingPortalConfiguration(logicalId, {
      ...portalDefaults,
      features: {
        ...portalDefaults.features,
        subscriptionUpdate: {
          defaultAllowedUpdates: ["price", "quantity"],
          enabled: true,
          products: [{ prices: [price.id], product: product.id }],
          // The new plan applies at once, so its price difference is charged at once too.
          prorationBehavior: "always_invoice",
        },
      },
      name: `${portalName}: switch to ${planName}`,
    });

  const proSwitchPortal = yield* planSwitchPortal("PealSwitchToProPortal", {
    planName: "Pro",
    price: proPrice,
    product: proProduct,
  });
  const agencySwitchPortal = yield* planSwitchPortal("PealSwitchToAgencyPortal", {
    planName: "Agency",
    price: agencyPrice,
    product: agencyProduct,
  });
  const scaleSwitchPortal = yield* planSwitchPortal("PealSwitchToScalePortal", {
    planName: "Scale",
    price: scalePrice,
    product: scaleProduct,
  });

  const webhook = yield* Stripe.WebhookEndpoint("PealStripeWebhook", {
    description: `Peal ${stage} billing lifecycle webhook`,
    enabledEvents: [
      "checkout.session.completed",
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "invoice.finalization_failed",
      "invoice.paid",
      "invoice.payment_failed",
      "invoice.payment_action_required",
      "charge.dispute.created",
      "charge.refunded",
      "payment_method.detached",
    ],
    url: `${apiUrl}/webhooks/stripe`,
  });

  const stripeWebhookSecret = webhook.secret.pipe(
    Output.mapEffect((secret) =>
      secret !== undefined
        ? Effect.succeed(secret)
        : Effect.die(new MissingStripeWebhookSecretError({ stage })),
    ),
  );

  // 3. Remote Scaleway Start-2-L Docker host context + private bridge network + durable Postgres volume
  const dockerHost = yield* Docker.Context("PealDockerHost", {
    description: Option.isSome(dockerSshEndpoint)
      ? `Peal ${stage} Scaleway ${PEAL_EU_RESIDENCY.scalewayServerModel} remote Docker host`
      : `Peal ${stage} local Docker host`,
    ...(Option.isSome(dockerSshEndpoint) ? { docker: dockerSshEndpoint.value } : {}),
    name: `peal-${stage}-host`,
  });

  const network = yield* Docker.Network("PealNetwork", {
    context: dockerHost,
    driver: "bridge",
    name: `peal-${stage}-net`,
  });

  const pgVolume = yield* Docker.Volume("PealPostgresData", {
    context: dockerHost,
    name: `peal-${stage}-postgres-data`,
  }).pipe(RemovalPolicy.protect(isProd));

  // 4. Running PostgreSQL 18 + unified Peal server containers with healthchecks and DAG ordering
  const postgres = yield* Docker.Container("PealPostgres", {
    capAdd: POSTGRES_CAP_ADD,
    capDrop: ["ALL"],
    context: dockerHost,
    environment: {
      POSTGRES_DB: "peal",
      POSTGRES_PASSWORD: postgresPassword,
      POSTGRES_USER: "peal",
    },
    healthcheck: {
      cmd: ["CMD-SHELL", "pg_isready -U peal -d peal"],
      interval: "5 seconds",
      retries: 10,
      startPeriod: "10 seconds",
      timeout: "5 seconds",
    },
    image: POSTGRES_IMAGE,
    init: true,
    logDriver: "json-file",
    logOptions: CONTAINER_LOG_OPTIONS,
    memory: "8g",
    name: `peal-${stage}-postgres`,
    networks: [{ aliases: ["postgres"], name: network.name }],
    noNewPrivileges: true,
    pidsLimit: 512,
    restart: "unless-stopped",
    start: true,
    stopTimeout: "60 seconds",
    volumes: [
      {
        containerPath: "/var/lib/postgresql",
        hostPath: pgVolume.name,
      },
    ],
  });

  const backup = yield* Option.match(backupKey, {
    onNone: () => Effect.undefined,
    onSome: (resolvedKey) =>
      postgresBackup({
        axiomEnvironment,
        backupKey: resolvedKey,
        containerLogOptions: CONTAINER_LOG_OPTIONS,
        dockerHost,
        isProd,
        network,
        postgres,
        postgresImage: POSTGRES_IMAGE,
        postgresPassword,
        publishedImage: backupImage,
        serverImage,
        stage,
      }),
  });

  const serverEnvironment = {
    BETTER_AUTH_SECRET: authSecret,
    DATABASE_URL: buildPostgresUrl({
      database: "peal",
      host: "postgres",
      password: postgresPassword,
      user: "peal",
    }),
    HOST: "0.0.0.0",
    NODE_ENV: "production",
    PEAL_API_URL: apiUrl,
    PEAL_APP_DIST_DIR: "/app/packages/app/dist",
    PEAL_APP_URL: appUrl,
    PEAL_BILLING_ENABLED: "true",
    PEAL_EMAIL_FROM: emailFrom,
    PEAL_ENCRYPTION_KEY: encryptionKey,
    PEAL_SERVER_IMAGE: serverImage,
    // Only the Cloudflare Tunnel below reaches this container, and it always sets the header.
    PEAL_TRUST_PROXY_HEADER: "cf-connecting-ip",
    PORT: "3001",
    POSTHOG_API_HOST: PEAL_EU_RESIDENCY.posthogApiHost,
    POSTHOG_HOST: PEAL_EU_RESIDENCY.posthogHost,
    S3_ACCESS_KEY_ID: s3AccessKeyId,
    S3_BUCKET: mediaBucket.bucketName,
    S3_ENDPOINT: s3Endpoint,
    S3_PUBLIC_BASE_URL: `https://${mediaHostname}`,
    S3_REGION: "auto",
    S3_SECRET_ACCESS_KEY: s3SecretAccessKey,
    STRIPE_BILLING_PORTAL_CONFIGURATION: customerPortal.id,
    STRIPE_PORTAL_SWITCH_AGENCY: agencySwitchPortal.id,
    STRIPE_PORTAL_SWITCH_PRO: proSwitchPortal.id,
    STRIPE_PORTAL_SWITCH_SCALE: scaleSwitchPortal.id,
    STRIPE_PRICE_AGENCY: agencyPrice.id,
    STRIPE_PRICE_PRO: proPrice.id,
    STRIPE_PRICE_SCALE: scalePrice.id,
    STRIPE_WEBHOOK_SECRET: stripeWebhookSecret,
    // The address TikTok approved Peal's app with. Another one needs a new review.
    ...(isProd ? { TIKTOK_REDIRECT_URI: `${appUrl}/connect/tiktok/callback` } : {}),
    ...(Option.isSome(stripeApiKey) ? { STRIPE_API_KEY: stripeApiKey.value } : {}),
    ...(Option.isSome(resendApiKey) ? { RESEND_API_KEY: resendApiKey.value } : {}),
    ...(Option.isSome(resendWebhookSecret)
      ? { RESEND_WEBHOOK_SECRET: resendWebhookSecret.value }
      : {}),
    ...axiomEnvironment,
    ...optionalEnvironment,
  } satisfies Record<string, Input<string | Redacted.Redacted<string>>>;

  const server = yield* Docker.Container("PealServer", {
    capDrop: ["ALL"],
    context: dockerHost,
    environment: serverEnvironment,
    healthcheck: {
      cmd: [
        "CMD",
        "bun",
        "-e",
        "const r = await fetch('http://127.0.0.1:3001/readyz'); if (!r.ok) process.exit(1);",
      ],
      interval: "15 seconds",
      retries: 5,
      startPeriod: "15 seconds",
      timeout: "5 seconds",
    },
    image: serverImage,
    init: true,
    labels: {
      "peal.postgres-container-id": postgres.id,
      "peal.stage": stage,
    },
    logDriver: "json-file",
    logOptions: CONTAINER_LOG_OPTIONS,
    memory: "4g",
    name: `peal-${stage}-server`,
    networks: [{ aliases: ["peal"], name: network.name }],
    noNewPrivileges: true,
    pidsLimit: 512,
    ...(!isProd && Option.isNone(dockerSshEndpoint)
      ? { ports: [{ external: 3101, internal: 3001, protocol: "tcp" as const }] }
      : {}),
    restart: "unless-stopped",
    start: true,
    stopTimeout: "30 seconds",
  });

  // 5. Cloudflare Tunnel + split-origin proxied DNS (api.peal.social + app.peal.social)
  const zone = Cloudflare.Zone.Zone.lookup({ name: "peal.social" });

  const tunnel = yield* Cloudflare.Tunnel.Tunnel("PealTunnel", {
    name: `peal-${stage}-tunnel`,
  });

  const tunnelConfig = yield* Cloudflare.Tunnel.Configuration("PealTunnelConfig", {
    ingress: [
      {
        hostname: apiHostname,
        service: "http://peal:3001",
      },
      {
        hostname: appHostname,
        service: "http://peal:3001",
      },
    ],
    tunnelId: tunnel.tunnelId,
  });

  const tunnelCnameTarget = Output.interpolate`${tunnel.tunnelId}.cfargotunnel.com`;

  const apiDns = yield* Cloudflare.DNS.Record("PealApiDns", {
    content: tunnelCnameTarget,
    name: apiHostname,
    proxied: true,
    type: "CNAME",
    zoneId: zone.zoneId,
  });

  const appDns = yield* Cloudflare.DNS.Record("PealAppDns", {
    content: tunnelCnameTarget,
    name: appHostname,
    proxied: true,
    type: "CNAME",
    zoneId: zone.zoneId,
  });

  const cloudflared = yield* Docker.Container("PealCloudflared", {
    capDrop: ["ALL"],
    command: ["tunnel", "--no-autoupdate", "run"],
    context: dockerHost,
    environment: {
      TUNNEL_TOKEN: tunnel.token,
    },
    image: CLOUDFLARED_IMAGE,
    init: true,
    // Route via the stable Docker bridge DNS alias (`http://peal:3001`) instead of
    // labeling `server.id`, so routine app releases never replace the tunnel container.
    labels: {
      "peal.stage": stage,
      "peal.tunnel-id": tunnelConfig.tunnelId,
    },
    logDriver: "json-file",
    logOptions: CONTAINER_LOG_OPTIONS,
    memory: "512m",
    name: `peal-${stage}-cloudflared`,
    networks: [{ aliases: ["cloudflared"], name: network.name }],
    noNewPrivileges: true,
    pidsLimit: 128,
    restart: "unless-stopped",
    start: true,
    stopTimeout: "30 seconds",
  });

  return {
    agencyPriceId: agencyPrice.id,
    apiDnsRecordId: apiDns.recordId,
    apiUrl,
    appDnsRecordId: appDns.recordId,
    appUrl,
    ...formatBackupOutputs(backup),
    cloudflaredContainerId: cloudflared.id,
    dockerContextName: dockerHost.name,
    euJurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
    mediaBucketName: mediaBucket.bucketName,
    mediaS3Endpoint: s3Endpoint,
    postgresContainerId: postgres.id,
    proPriceId: proPrice.id,
    resendRegion: PEAL_EU_RESIDENCY.resendRegion,
    scalePriceId: scalePrice.id,
    serverContainerId: server.id,
    stage,
    ...(taxSettings !== undefined ? { stripeTaxStatus: taxSettings.status } : {}),
    stripeBillingPortalConfigurationId: customerPortal.id,
    stripeWebhookId: webhook.id,
    tunnelId: tunnel.tunnelId,
  };
});

export const AppStack = Alchemy.Stack(
  "PealApp",
  {
    providers: Layer.mergeAll(
      Cloudflare.providers(),
      Docker.providers(),
      Layer.succeed(DockerEnvironment, STEADY_BUILD_ENV),
    ).pipe(Layer.provideMerge(Stripe.providers())),
    state: pealCloudState(),
  },
  appStackProgram,
);

export default AppStack;
