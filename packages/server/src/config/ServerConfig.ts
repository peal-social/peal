import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";

export const DEV_AUTH_SECRET_PLACEHOLDER = "dev-only-better-auth-secret-replace-in-production";
export const DEV_ENCRYPTION_KEY_PLACEHOLDER = "dev-only-encryption-key-replace-in-production";

export class ServerConfigValidationError extends Schema.TaggedError<
  ServerConfigValidationError,
  { readonly brand: unique symbol }
>()("ServerConfigValidationError", {
  reason: Schema.String,
}) {}

/**
 * Where a visitor's address is read. A header is only worth reading when a proxy in front of Peal
 * always sets it: anyone else can write it too, and pick an address of their own.
 */
export const TrustedProxyHeader = Schema.Literals(["cf-connecting-ip", "x-forwarded-for", "none"]);
export type TrustedProxyHeader = typeof TrustedProxyHeader.Type;

export interface AxiomOtlpConfig {
  readonly apiToken: Redacted.Redacted<string>;
  readonly baseUrl: string;
  readonly logsDataset: string;
  readonly metricsDataset: string;
  readonly tracesDataset: string;
}

export interface ServerConfigValues {
  readonly apiUrl: string;
  readonly appDistDir: Option.Option<string>;
  readonly appUrl: string;
  readonly authSecret: Redacted.Redacted<string>;
  readonly axiomApiToken: Option.Option<Redacted.Redacted<string>>;
  readonly axiomLogsDataset: Option.Option<string>;
  readonly axiomMetricsDataset: Option.Option<string>;
  readonly axiomOtlpEndpoint: Option.Option<string>;
  readonly axiomTracesDataset: Option.Option<string>;
  readonly billingEnabled: boolean;
  readonly blueskyOAuthClientId: Option.Option<string>;
  readonly databaseUrl: Option.Option<Redacted.Redacted<string>>;
  readonly emailFrom: string;
  readonly enableLocalDevSeed: boolean;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly githubClientId: Option.Option<string>;
  readonly githubClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly googleAdsClientId: Option.Option<string>;
  readonly googleAdsClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly googleAdsDeveloperToken: Option.Option<Redacted.Redacted<string>>;
  readonly googleAdsGcpTier: Option.Option<string>;
  readonly googleClientId: Option.Option<string>;
  readonly googleClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly host: string;
  readonly linkedinApiVersion: string;
  readonly linkedinClientId: Option.Option<string>;
  readonly linkedinClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly linkedinPagesClientId: Option.Option<string>;
  readonly linkedinPagesClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly metaAppId: Option.Option<string>;
  readonly metaAppSecret: Option.Option<Redacted.Redacted<string>>;
  readonly nodeEnv: string;
  readonly port: number;
  readonly posthogApiHost: Option.Option<string>;
  readonly posthogApiKey: Option.Option<Redacted.Redacted<string>>;
  readonly posthogHost: string;
  readonly posthogProjectId: Option.Option<string>;
  readonly posthogPublicKey: Option.Option<string>;
  readonly resendApiKey: Option.Option<Redacted.Redacted<string>>;
  readonly resendWebhookSecret: Option.Option<Redacted.Redacted<string>>;
  readonly s3AccessKeyId: Option.Option<Redacted.Redacted<string>>;
  readonly s3Bucket: string;
  readonly s3Endpoint: Option.Option<string>;
  readonly s3PublicBaseUrl: Option.Option<string>;
  readonly s3Region: string;
  readonly s3SecretAccessKey: Option.Option<Redacted.Redacted<string>>;
  readonly serverImage: Option.Option<string>;
  readonly strictDomainSync: boolean;
  readonly stripeApiKey: Option.Option<Redacted.Redacted<string>>;
  readonly stripeBillingPortalConfiguration: Option.Option<string>;
  readonly stripePortalSwitchAgency: Option.Option<string>;
  readonly stripePortalSwitchPro: Option.Option<string>;
  readonly stripePortalSwitchScale: Option.Option<string>;
  readonly stripePriceAgency: Option.Option<string>;
  readonly stripePricePro: Option.Option<string>;
  readonly stripePriceScale: Option.Option<string>;
  readonly stripeWebhookSecret: Option.Option<Redacted.Redacted<string>>;
  readonly threadsAppId: Option.Option<string>;
  readonly threadsAppSecret: Option.Option<Redacted.Redacted<string>>;
  readonly threadsLocationTaggingEnabled: boolean;
  readonly tiktokAdsAppId: Option.Option<string>;
  readonly tiktokAdsAppSecret: Option.Option<Redacted.Redacted<string>>;
  readonly tiktokClientKey: Option.Option<string>;
  readonly tiktokClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly tiktokRedirectUri: Option.Option<string>;
  readonly trustProxyHeader: TrustedProxyHeader;
  readonly xAdsConsumerKey: Option.Option<string>;
  readonly xAdsConsumerSecret: Option.Option<Redacted.Redacted<string>>;
  readonly xAdsEnabled: boolean;
  readonly xClientId: Option.Option<string>;
  readonly xClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly youtubeClientId: Option.Option<string>;
  readonly youtubeClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly youtubeFirstCommentEnabled: boolean;
}

/**
 * Resolves the PostHog REST API base URL (used for GDPR person bulk deletion) separately from
 * the ingestion host (`POSTHOG_HOST`, e.g. `https://eu.i.posthog.com` -> `https://eu.posthog.com`).
 */
export const resolvePostHogApiHost = (
  config: Pick<ServerConfigValues, "posthogApiHost" | "posthogHost">,
): string => {
  if (Option.isSome(config.posthogApiHost)) {
    return stripTrailingSlashes(config.posthogApiHost.value);
  }

  const trimmed = stripTrailingSlashes(config.posthogHost);

  return trimmed
    .replace("://eu.i.posthog.com", "://eu.posthog.com")
    .replace("://us.i.posthog.com", "://us.posthog.com");
};

const defaultAxiomStage = (nodeEnv: string): string => {
  const normalized = nodeEnv.trim().toLowerCase();

  if (normalized === "production") {
    return "prod";
  }

  if (normalized === "staging") {
    return "staging";
  }

  return "dev";
};

/**
 * Resolves optional EU Axiom OTLP export settings when both `AXIOM_OTLP_ENDPOINT` and
 * `AXIOM_API_TOKEN` are set. Returns `Option.none()` when either is unset (zero-telemetry
 * self-host default) or when the endpoint is not a valid `https:` URL.
 *
 * Accepts either a root OTLP base URL (`https://eu-central-1.aws.edge.axiom.co`) or a
 * signal-suffixed endpoint (`.../v1/traces`, `.../v1/logs`, `.../v1/metrics`).
 */
const stripOtlpSignalSuffix = (value: string): string => {
  const lower = value.toLowerCase();
  for (const suffix of ["/v1/traces", "/v1/logs", "/v1/metrics"]) {
    if (lower.endsWith(suffix)) {
      return stripTrailingSlashes(value.slice(0, value.length - suffix.length));
    }
  }
  return value;
};

export const resolveAxiomOtlpConfig = (
  config: Pick<
    ServerConfigValues,
    | "axiomApiToken"
    | "axiomLogsDataset"
    | "axiomMetricsDataset"
    | "axiomOtlpEndpoint"
    | "axiomTracesDataset"
    | "nodeEnv"
  >,
): Option.Option<AxiomOtlpConfig> => {
  if (Option.isNone(config.axiomOtlpEndpoint) || Option.isNone(config.axiomApiToken)) {
    return Option.none();
  }

  const normalizedEndpoint = stripOtlpSignalSuffix(
    stripTrailingSlashes(config.axiomOtlpEndpoint.value.trim()),
  );

  try {
    const parsed = new URL(normalizedEndpoint);

    if (parsed.protocol !== "https:" || parsed.username.length > 0 || parsed.password.length > 0) {
      return Option.none();
    }
  } catch {
    return Option.none();
  }

  const stage = defaultAxiomStage(config.nodeEnv);

  return Option.some({
    apiToken: config.axiomApiToken.value,
    baseUrl: normalizedEndpoint,
    logsDataset: Option.getOrElse(config.axiomLogsDataset, () => `peal-${stage}-logs`),
    metricsDataset: Option.getOrElse(config.axiomMetricsDataset, () => `peal-${stage}-metrics`),
    tracesDataset: Option.getOrElse(config.axiomTracesDataset, () => `peal-${stage}-traces`),
  });
};

const optionalNonEmptyString = (name: string): Config.Config<Option.Option<string>> =>
  Config.option(Config.String(name)).pipe(
    Config.map((value) =>
      Option.flatMap(value, (raw) => {
        const trimmed = raw.trim();

        return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
      }),
    ),
  );

const optionalNonEmptyRedacted = (
  name: string,
): Config.Config<Option.Option<Redacted.Redacted<string>>> =>
  Config.option(Config.Redacted(name)).pipe(
    Config.map((value) =>
      Option.flatMap(value, (raw) => {
        const trimmed = Redacted.value(raw).trim();

        return trimmed.length > 0 ? Option.some(Redacted.make(trimmed)) : Option.none();
      }),
    ),
  );

/**
 * Canonical Effect `Config` definition for Peal server runtime.
 * Every variable declared here is documented in `packages/site` `environment-variables.mdx`.
 */
export const ServerConfigSchema: Config.Config<ServerConfigValues> = Config.all({
  apiUrl: Config.String("PEAL_API_URL").pipe(Config.withDefault("http://localhost:4000")),
  appDistDir: optionalNonEmptyString("PEAL_APP_DIST_DIR"),
  appUrl: Config.String("PEAL_APP_URL").pipe(Config.withDefault("http://localhost:5173")),
  authSecret: Config.Redacted("BETTER_AUTH_SECRET").pipe(
    Config.withDefault(Redacted.make(DEV_AUTH_SECRET_PLACEHOLDER)),
  ),
  axiomApiToken: optionalNonEmptyRedacted("AXIOM_API_TOKEN"),
  axiomLogsDataset: optionalNonEmptyString("AXIOM_LOGS_DATASET"),
  axiomMetricsDataset: optionalNonEmptyString("AXIOM_METRICS_DATASET"),
  axiomOtlpEndpoint: optionalNonEmptyString("AXIOM_OTLP_ENDPOINT"),
  axiomTracesDataset: optionalNonEmptyString("AXIOM_TRACES_DATASET"),
  billingEnabled: Config.Boolean("PEAL_BILLING_ENABLED").pipe(Config.withDefault(false)),
  blueskyOAuthClientId: optionalNonEmptyString("BLUESKY_OAUTH_CLIENT_ID"),
  databaseUrl: optionalNonEmptyRedacted("DATABASE_URL"),
  emailFrom: Config.String("PEAL_EMAIL_FROM").pipe(
    Config.withDefault("Peal <no-reply@peal.social>"),
  ),
  enableLocalDevSeed: Config.Boolean("PEAL_ENABLE_DEV_SEED").pipe(Config.withDefault(false)),
  encryptionKey: Config.Redacted("PEAL_ENCRYPTION_KEY").pipe(
    Config.withDefault(Redacted.make(DEV_ENCRYPTION_KEY_PLACEHOLDER)),
  ),
  githubClientId: optionalNonEmptyString("GITHUB_CLIENT_ID"),
  githubClientSecret: optionalNonEmptyRedacted("GITHUB_CLIENT_SECRET"),
  googleAdsClientId: optionalNonEmptyString("GOOGLE_ADS_CLIENT_ID"),
  googleAdsClientSecret: optionalNonEmptyRedacted("GOOGLE_ADS_CLIENT_SECRET"),
  googleAdsDeveloperToken: optionalNonEmptyRedacted("GOOGLE_ADS_DEVELOPER_TOKEN"),
  googleAdsGcpTier: optionalNonEmptyString("GOOGLE_ADS_GCP_TIER"),
  googleClientId: optionalNonEmptyString("GOOGLE_CLIENT_ID"),
  googleClientSecret: optionalNonEmptyRedacted("GOOGLE_CLIENT_SECRET"),
  host: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  linkedinApiVersion: Config.String("LINKEDIN_API_VERSION").pipe(Config.withDefault("202611")),
  linkedinClientId: optionalNonEmptyString("LINKEDIN_CLIENT_ID"),
  linkedinClientSecret: optionalNonEmptyRedacted("LINKEDIN_CLIENT_SECRET"),
  linkedinPagesClientId: optionalNonEmptyString("LINKEDIN_PAGES_CLIENT_ID"),
  linkedinPagesClientSecret: optionalNonEmptyRedacted("LINKEDIN_PAGES_CLIENT_SECRET"),
  metaAppId: optionalNonEmptyString("META_APP_ID"),
  metaAppSecret: optionalNonEmptyRedacted("META_APP_SECRET"),
  nodeEnv: Config.String("NODE_ENV").pipe(Config.withDefault("development")),
  port: Config.Int("PORT").pipe(Config.withDefault(4000)),
  posthogApiHost: optionalNonEmptyString("POSTHOG_API_HOST"),
  posthogApiKey: optionalNonEmptyRedacted("POSTHOG_API_KEY"),
  posthogHost: Config.String("POSTHOG_HOST").pipe(Config.withDefault("https://eu.i.posthog.com")),
  posthogProjectId: optionalNonEmptyString("POSTHOG_PROJECT_ID"),
  posthogPublicKey: optionalNonEmptyString("POSTHOG_PUBLIC_KEY"),
  resendApiKey: optionalNonEmptyRedacted("RESEND_API_KEY"),
  resendWebhookSecret: optionalNonEmptyRedacted("RESEND_WEBHOOK_SECRET"),
  s3AccessKeyId: optionalNonEmptyRedacted("S3_ACCESS_KEY_ID"),
  s3Bucket: Config.String("S3_BUCKET").pipe(Config.withDefault("peal-media")),
  s3Endpoint: optionalNonEmptyString("S3_ENDPOINT"),
  s3PublicBaseUrl: optionalNonEmptyString("S3_PUBLIC_BASE_URL"),
  s3Region: Config.String("S3_REGION").pipe(Config.withDefault("auto")),
  s3SecretAccessKey: optionalNonEmptyRedacted("S3_SECRET_ACCESS_KEY"),
  serverImage: optionalNonEmptyString("PEAL_SERVER_IMAGE"),
  stripeApiKey: optionalNonEmptyRedacted("STRIPE_API_KEY"),
  stripeBillingPortalConfiguration: optionalNonEmptyString("STRIPE_BILLING_PORTAL_CONFIGURATION"),
  stripePortalSwitchAgency: optionalNonEmptyString("STRIPE_PORTAL_SWITCH_AGENCY"),
  stripePortalSwitchPro: optionalNonEmptyString("STRIPE_PORTAL_SWITCH_PRO"),
  stripePortalSwitchScale: optionalNonEmptyString("STRIPE_PORTAL_SWITCH_SCALE"),
  stripePriceAgency: optionalNonEmptyString("STRIPE_PRICE_AGENCY"),
  stripePricePro: optionalNonEmptyString("STRIPE_PRICE_PRO"),
  stripePriceScale: optionalNonEmptyString("STRIPE_PRICE_SCALE"),
  stripeWebhookSecret: optionalNonEmptyRedacted("STRIPE_WEBHOOK_SECRET"),
  threadsAppId: optionalNonEmptyString("THREADS_APP_ID"),
  threadsAppSecret: optionalNonEmptyRedacted("THREADS_APP_SECRET"),
  threadsLocationTaggingEnabled: Config.Boolean("THREADS_LOCATION_TAGGING_ENABLED").pipe(
    Config.withDefault(false),
  ),
  tiktokAdsAppId: optionalNonEmptyString("TIKTOK_ADS_APP_ID"),
  tiktokAdsAppSecret: optionalNonEmptyRedacted("TIKTOK_ADS_APP_SECRET"),
  tiktokClientKey: optionalNonEmptyString("TIKTOK_CLIENT_KEY"),
  tiktokClientSecret: optionalNonEmptyRedacted("TIKTOK_CLIENT_SECRET"),
  tiktokRedirectUri: optionalNonEmptyString("TIKTOK_REDIRECT_URI"),
  trustProxyHeader: Config.schema(TrustedProxyHeader, "PEAL_TRUST_PROXY_HEADER").pipe(
    Config.withDefault("none"),
  ),
  xAdsConsumerKey: optionalNonEmptyString("X_ADS_CONSUMER_KEY"),
  xAdsConsumerSecret: optionalNonEmptyRedacted("X_ADS_CONSUMER_SECRET"),
  xAdsEnabled: Config.Boolean("X_ADS_ENABLED").pipe(Config.withDefault(false)),
  xClientId: optionalNonEmptyString("X_CLIENT_ID"),
  xClientSecret: optionalNonEmptyRedacted("X_CLIENT_SECRET"),
  youtubeClientId: optionalNonEmptyString("YOUTUBE_CLIENT_ID"),
  youtubeClientSecret: optionalNonEmptyRedacted("YOUTUBE_CLIENT_SECRET"),
  youtubeFirstCommentEnabled: Config.Boolean("YOUTUBE_FIRST_COMMENT_ENABLED").pipe(
    Config.withDefault(false),
  ),
}).pipe(
  Config.map((config) => ({
    ...config,
    strictDomainSync: true,
  })),
);

export const isProductionServer = (config: Pick<ServerConfigValues, "nodeEnv">): boolean =>
  config.nodeEnv.trim().toLowerCase() === "production";

/** Values that earlier versions of the public deployment stack generated for local stages. */
const PUBLISHED_STAGE_SECRET = /^local-.+-(?:better-auth-secret|encryption-key)-0123456789/u;

const PLACEHOLDER_SECRET_FRAGMENTS = ["replace-me", "dev-only", "replace-in-production"] as const;

const isWeakOrPlaceholderSecret = (secret: string): boolean => {
  const trimmed = secret.trim();
  if (trimmed.length < 32) {
    return true;
  }

  const normalized = trimmed.toLowerCase();
  if (normalized === "peal") {
    return true;
  }

  return (
    PUBLISHED_STAGE_SECRET.test(normalized) ||
    PLACEHOLDER_SECRET_FRAGMENTS.some((fragment) => normalized.includes(fragment))
  );
};

/**
 * Fails closed whenever default dev placeholder secrets or short secrets (< 32 chars)
 * are used in production or against a real `DATABASE_URL`, or if `PEAL_ENABLE_DEV_SEED`
 * is turned on under `NODE_ENV=production`.
 */
export const validateServerConfigSecrets = (
  config: ServerConfigValues,
): Effect.Effect<ServerConfigValues, ServerConfigValidationError> => {
  const isProduction = config.nodeEnv.toLowerCase() === "production";
  const hasDatabase = Option.isSome(config.databaseUrl);

  if (isProduction && config.enableLocalDevSeed) {
    return Effect.fail(
      new ServerConfigValidationError({
        reason: "PEAL_ENABLE_DEV_SEED cannot be enabled when NODE_ENV=production.",
      }),
    );
  }

  if (isProduction || hasDatabase) {
    const authSecret = Redacted.value(config.authSecret);
    const encryptionKey = Redacted.value(config.encryptionKey);

    if (authSecret === DEV_AUTH_SECRET_PLACEHOLDER || isWeakOrPlaceholderSecret(authSecret)) {
      return Effect.fail(
        new ServerConfigValidationError({
          reason:
            "BETTER_AUTH_SECRET must be set to a unique non-placeholder secret of at least 32 characters in production or when DATABASE_URL is configured.",
        }),
      );
    }

    if (
      encryptionKey === DEV_ENCRYPTION_KEY_PLACEHOLDER ||
      isWeakOrPlaceholderSecret(encryptionKey)
    ) {
      return Effect.fail(
        new ServerConfigValidationError({
          reason:
            "PEAL_ENCRYPTION_KEY must be set to a unique non-placeholder secret of at least 32 characters in production or when DATABASE_URL is configured.",
        }),
      );
    }
  }

  return Effect.succeed(config);
};

/**
 * Returns a startup warning when `NODE_ENV=production` is active without `RESEND_API_KEY`,
 * because production requires email verification for email/password sign-in and fails closed
 * when transactional mail cannot be delivered.
 */
export const productionEmailConfigWarning = (
  config: Pick<ServerConfigValues, "nodeEnv" | "resendApiKey">,
): Option.Option<string> => {
  if (isProductionServer(config) && Option.isNone(config.resendApiKey)) {
    return Option.some(
      "NODE_ENV=production requires email verification for email/password sign-in, but RESEND_API_KEY is unset. Verification emails cannot be sent; configure RESEND_API_KEY (+ PEAL_EMAIL_FROM) or an OAuth/OIDC provider (GITHUB_CLIENT_ID/GITHUB_CLIENT_SECRET or GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET).",
    );
  }

  return Option.none();
};

/**
 * Returns a startup warning when a proxy serves Peal over HTTPS but nothing says which header it
 * puts a visitor's address in. Everyone then counts as one visitor, the proxy itself.
 */
export const productionProxyConfigWarning = (
  config: Pick<ServerConfigValues, "apiUrl" | "nodeEnv" | "trustProxyHeader">,
): Option.Option<string> =>
  isProductionServer(config) &&
  config.trustProxyHeader === "none" &&
  config.apiUrl.startsWith("https://")
    ? Option.some(
        "PEAL_API_URL is an https address, so a proxy sits in front of Peal, but PEAL_TRUST_PROXY_HEADER is unset. All visitors share the proxy's address and one set of sign-in limits. Set it to x-forwarded-for behind Caddy, Nginx or Traefik, or to cf-connecting-ip behind Cloudflare.",
      )
    : Option.none();

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigValues>()(
  "Peal/ServerConfig",
) {}

export const ServerConfigLive: Layer.Layer<
  ServerConfig,
  Config.ConfigError | ServerConfigValidationError
> = Layer.effect(
  ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfigSchema;

    return yield* validateServerConfigSecrets(config);
  }),
);

export const makeTestServerConfig = (
  overrides?: Partial<ServerConfigValues>,
): ServerConfigValues => ({
  apiUrl: "https://api.peal.example",
  appDistDir: Option.none(),
  appUrl: "https://app.peal.example",
  authSecret: Redacted.make("test-better-auth-secret-32-characters-long"),
  axiomApiToken: Option.none(),
  axiomLogsDataset: Option.none(),
  axiomMetricsDataset: Option.none(),
  axiomOtlpEndpoint: Option.none(),
  axiomTracesDataset: Option.none(),
  billingEnabled: false,
  blueskyOAuthClientId: Option.none(),
  databaseUrl: Option.none(),
  emailFrom: "Peal <no-reply@peal.example>",
  enableLocalDevSeed: false,
  encryptionKey: Redacted.make("test-encryption-key-32-characters-long"),
  githubClientId: Option.none(),
  githubClientSecret: Option.none(),
  googleAdsClientId: Option.none(),
  googleAdsClientSecret: Option.none(),
  googleAdsDeveloperToken: Option.some(Redacted.make("test-google-ads-dev-token")),
  googleAdsGcpTier: Option.none(),
  googleClientId: Option.none(),
  googleClientSecret: Option.none(),
  host: "127.0.0.1",
  linkedinApiVersion: "202611",
  linkedinClientId: Option.none(),
  linkedinClientSecret: Option.none(),
  linkedinPagesClientId: Option.none(),
  linkedinPagesClientSecret: Option.none(),
  metaAppId: Option.none(),
  metaAppSecret: Option.none(),
  nodeEnv: "test",
  port: 4000,
  posthogApiHost: Option.none(),
  posthogApiKey: Option.none(),
  posthogHost: "https://eu.i.posthog.com",
  posthogProjectId: Option.none(),
  posthogPublicKey: Option.none(),
  resendApiKey: Option.none(),
  resendWebhookSecret: Option.none(),
  s3AccessKeyId: Option.some(Redacted.make("AKIAIOSFODNN7EXAMPLE")),
  s3Bucket: "peal-test-media",
  s3Endpoint: Option.some("https://s3.us-east-1.amazonaws.com"),
  s3PublicBaseUrl: Option.some("https://cdn.peal.example"),
  s3Region: "us-east-1",
  s3SecretAccessKey: Option.some(Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")),
  serverImage: Option.none(),
  strictDomainSync: true,
  stripeApiKey: Option.none(),
  stripeBillingPortalConfiguration: Option.none(),
  stripePortalSwitchAgency: Option.none(),
  stripePortalSwitchPro: Option.none(),
  stripePortalSwitchScale: Option.none(),
  stripePriceAgency: Option.some("price_test_agency"),
  stripePricePro: Option.some("price_test_pro"),
  stripePriceScale: Option.some("price_test_scale"),
  stripeWebhookSecret: Option.none(),
  threadsAppId: Option.none(),
  threadsAppSecret: Option.none(),
  threadsLocationTaggingEnabled: false,
  tiktokAdsAppId: Option.none(),
  tiktokAdsAppSecret: Option.none(),
  tiktokClientKey: Option.none(),
  tiktokClientSecret: Option.none(),
  tiktokRedirectUri: Option.none(),
  trustProxyHeader: "none",
  xAdsConsumerKey: Option.none(),
  xAdsConsumerSecret: Option.none(),
  xAdsEnabled: false,
  xClientId: Option.none(),
  xClientSecret: Option.none(),
  youtubeClientId: Option.none(),
  youtubeClientSecret: Option.none(),
  youtubeFirstCommentEnabled: false,
  ...overrides,
});

export const ServerConfigTest = (
  overrides?: Partial<ServerConfigValues>,
): Layer.Layer<ServerConfig> => Layer.succeed(ServerConfig, makeTestServerConfig(overrides));
