import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

export interface ServerConfigValues {
  readonly apiUrl: string;
  readonly appUrl: string;
  readonly authSecret: Redacted.Redacted<string>;
  readonly billingEnabled: boolean;
  readonly databaseUrl: Option.Option<Redacted.Redacted<string>>;
  readonly emailFrom: string;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly githubClientId: Option.Option<string>;
  readonly githubClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly googleClientId: Option.Option<string>;
  readonly googleClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly host: string;
  readonly port: number;
  readonly appDistDir: Option.Option<string>;
  readonly posthogApiKey: Option.Option<Redacted.Redacted<string>>;
  readonly posthogHost: string;
  readonly posthogProjectId: Option.Option<string>;
  readonly posthogPublicKey: Option.Option<string>;
  readonly resendApiKey: Option.Option<Redacted.Redacted<string>>;
  readonly s3AccessKeyId: Option.Option<Redacted.Redacted<string>>;
  readonly s3Bucket: string;
  readonly s3Endpoint: Option.Option<string>;
  readonly s3PublicBaseUrl: Option.Option<string>;
  readonly s3Region: string;
  readonly s3SecretAccessKey: Option.Option<Redacted.Redacted<string>>;
  readonly stripeApiKey: Option.Option<Redacted.Redacted<string>>;
  readonly stripeWebhookSecret: Option.Option<Redacted.Redacted<string>>;
}

/**
 * Canonical Effect `Config` definition for Peal V2 server runtime.
 * Every variable declared here is documented in `packages/site` `environment-variables.mdx`.
 */
export const ServerConfigSchema: Config.Config<ServerConfigValues> = Config.all({
  apiUrl: Config.String("PEAL_API_URL").pipe(Config.withDefault("http://localhost:4000")),
  appDistDir: Config.option(Config.String("PEAL_APP_DIST_DIR")),
  appUrl: Config.String("PEAL_APP_URL").pipe(Config.withDefault("http://localhost:5173")),
  authSecret: Config.Redacted("BETTER_AUTH_SECRET").pipe(
    Config.withDefault(Redacted.make("dev-only-better-auth-secret-replace-in-production")),
  ),
  billingEnabled: Config.Boolean("PEAL_BILLING_ENABLED").pipe(Config.withDefault(false)),
  databaseUrl: Config.option(Config.Redacted("DATABASE_URL")),
  emailFrom: Config.String("PEAL_EMAIL_FROM").pipe(
    Config.withDefault("Peal <no-reply@peal.social>"),
  ),
  encryptionKey: Config.Redacted("PEAL_ENCRYPTION_KEY").pipe(
    Config.withDefault(Redacted.make("dev-only-encryption-key-replace-in-production")),
  ),
  githubClientId: Config.option(Config.String("GITHUB_CLIENT_ID")),
  githubClientSecret: Config.option(Config.Redacted("GITHUB_CLIENT_SECRET")),
  googleClientId: Config.option(Config.String("GOOGLE_CLIENT_ID")),
  googleClientSecret: Config.option(Config.Redacted("GOOGLE_CLIENT_SECRET")),
  host: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Int("PORT").pipe(Config.withDefault(4000)),
  posthogApiKey: Config.option(Config.Redacted("POSTHOG_API_KEY")),
  posthogHost: Config.String("POSTHOG_HOST").pipe(Config.withDefault("https://us.posthog.com")),
  posthogProjectId: Config.option(Config.String("POSTHOG_PROJECT_ID")),
  posthogPublicKey: Config.option(Config.String("POSTHOG_PUBLIC_KEY")),
  resendApiKey: Config.option(Config.Redacted("RESEND_API_KEY")),
  s3AccessKeyId: Config.option(Config.Redacted("S3_ACCESS_KEY_ID")),
  s3Bucket: Config.String("S3_BUCKET").pipe(Config.withDefault("peal-media")),
  s3Endpoint: Config.option(Config.String("S3_ENDPOINT")),
  s3PublicBaseUrl: Config.option(Config.String("S3_PUBLIC_BASE_URL")),
  s3Region: Config.String("S3_REGION").pipe(Config.withDefault("auto")),
  s3SecretAccessKey: Config.option(Config.Redacted("S3_SECRET_ACCESS_KEY")),
  stripeApiKey: Config.option(Config.Redacted("STRIPE_API_KEY")),
  stripeWebhookSecret: Config.option(Config.Redacted("STRIPE_WEBHOOK_SECRET")),
});

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigValues>()(
  "Peal/ServerConfig",
) {}

export const ServerConfigLive: Layer.Layer<ServerConfig, Config.ConfigError> = Layer.effect(
  ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfigSchema;

    return config;
  }),
);

export const makeTestServerConfig = (
  overrides?: Partial<ServerConfigValues>,
): ServerConfigValues => ({
  apiUrl: "https://api.peal.example",
  appDistDir: Option.none(),
  appUrl: "https://app.peal.example",
  authSecret: Redacted.make("test-better-auth-secret-32-characters-long"),
  billingEnabled: false,
  databaseUrl: Option.none(),
  emailFrom: "Peal <no-reply@peal.example>",
  encryptionKey: Redacted.make("test-encryption-key-32-characters-long"),
  githubClientId: Option.none(),
  githubClientSecret: Option.none(),
  googleClientId: Option.none(),
  googleClientSecret: Option.none(),
  host: "127.0.0.1",
  port: 4000,
  posthogApiKey: Option.none(),
  posthogHost: "https://us.posthog.com",
  posthogProjectId: Option.none(),
  posthogPublicKey: Option.none(),
  resendApiKey: Option.none(),
  s3AccessKeyId: Option.some(Redacted.make("AKIAIOSFODNN7EXAMPLE")),
  s3Bucket: "peal-test-media",
  s3Endpoint: Option.some("https://s3.us-east-1.amazonaws.com"),
  s3PublicBaseUrl: Option.some("https://cdn.peal.example"),
  s3Region: "us-east-1",
  s3SecretAccessKey: Option.some(Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")),
  stripeApiKey: Option.none(),
  stripeWebhookSecret: Option.none(),
  ...overrides,
});

export const ServerConfigTest = (
  overrides?: Partial<ServerConfigValues>,
): Layer.Layer<ServerConfig> => Layer.succeed(ServerConfig, makeTestServerConfig(overrides));
