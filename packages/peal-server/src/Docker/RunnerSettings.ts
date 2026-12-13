import * as Output from "alchemy/Output";
import { CurrentRuntimeContext } from "alchemy/RuntimeContext";
import { Stack } from "alchemy/Stack";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Settings, serverEnvironment, localSecrets, settingsOf } from "./Settings.ts";
import {
  generated,
  isStandIn,
  type StageSecret,
  stageSecrets,
  whileDeploying,
} from "./StageSecrets.ts";

/**
 * Every setting the server reads that a stage may give through the
 * operator's environment, beside the typed record's: bound onto the Api
 * and the runners when set. A setting the server reads only after it
 * started (a model's, read when a runner builds it; a route's, read on its
 * first request) is never bound by being read at deploy: it is bound
 * because it is named here. `test/BoundSettings.test.ts` fails while a
 * setting the server's code names is missing from this list (or from the
 * few it reads only on a developer's machine).
 */
export const optionalSettings = [
  // Sign-in.
  "BETTER_AUTH_SECRET",
  "TRUSTED_ORIGINS",
  "AUTH_IP_HEADERS",
  "AUTH_TRUSTED_PROXIES",
  "AUTH_RATE_LIMIT",
  "PEAL_SIGN_UP",
  "PEAL_PARTNER_SELF_SERVICE",
  "PEAL_STAFF_TWO_STEP",
  "MCP_DYNAMIC_REGISTRATION",
  "MCP_ALLOWED_ORIGINS",
  "OPENAI_APPS_CHALLENGE",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_SITE_KEY",
  "GOOGLE_SIGN_IN_CLIENT_ID",
  "GOOGLE_SIGN_IN_CLIENT_SECRET",
  "PEAL_OIDC_CLIENT_ID",
  "PEAL_OIDC_CLIENT_SECRET",
  "PEAL_OIDC_ISSUER",
  "PEAL_OIDC_NAME",
  "PEAL_OIDC_SCOPES",
  // Mail.
  "RESEND_API_KEY",
  "PEAL_MAIL_IDENTITY",
  "PEAL_MAIL_IDENTITY_FR",
  "PEAL_MAIL_WELCOME_SIGNER",
  "PEAL_MAIL_WELCOME_FROM",
  "PEAL_MAIL_BILLING_FROM",
  // Billing.
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_METER_WEBHOOK_SECRET",
  "STRIPE_PORTAL_CONFIGURATION",
  "STRIPE_LOOKUP_KEY_PREFIX",
  // The public API's rate limit.
  "PEAL_API_REQUESTS_PER_MINUTE",
  // Product analytics.
  "PEAL_POSTHOG_KEY",
  "PEAL_POSTHOG_HOST",
  "PEAL_POSTHOG_APP_HOST",
  "PEAL_POSTHOG_ENVIRONMENT",
  "PEAL_POSTHOG_EXCLUDED_IDS",
  "PEAL_POSTHOG_PROJECT_ID",
  "PEAL_POSTHOG_PERSONAL_API_KEY",
  // What the legal model's keys are wrapped under, and whether it keeps a
  // closing person's journal.
  "PEAL_LEGAL_ROOT_KEY",
  // What the billing model's keys are wrapped under (a form's sender, sealed per request).
  "PEAL_BILLING_ROOT_KEY",
  // What the access model's keys are wrapped under (an invitee's address, sealed per invitation).
  "PEAL_ACCESS_ROOT_KEY",
  // HMAC secret that signs Domain command receipts so refused reads can wait on `atLeast`.
  "PEAL_RECEIPT_KEY",
  "PEAL_LEGAL_RETENTION",
  // The platforms, the inbox and analytics.
  "BLUESKY_SERVICE",
  "BLUESKY_CLIENT_KEYS",
  "PINTEREST_SANDBOX",
  "BLUESKY_CLIENT_KEYS",
  "BLUESKY_OAUTH_LOOPBACK",
  "BLUESKY_PLC_DIRECTORY",
  "BLUESKY_APPVIEW",
  "BLUESKY_VIDEO_SERVICE",
  "TIKTOK_CLIENT_KEY",
  "TIKTOK_CLIENT_SECRET",
  "TIKTOK_MEDIA_URL_PREFIX",
  "TIKTOK_BUSINESS_API_BASE_URL",
  "TIKTOK_WEBHOOK_SECRET",
  "SNAPCHAT_CLIENT_ID",
  "SNAPCHAT_CLIENT_SECRET",
  "SLACK_CLIENT_ID",
  "SLACK_CLIENT_SECRET",
  "SLACK_SIGNING_SECRET",
  "WORDPRESS_COM_CLIENT_ID",
  "WORDPRESS_COM_CLIENT_SECRET",
  "PEAL_OUTBOUND_ALLOWED_HOSTS",
  "PEAL_INBOX_PLATFORMS",
  "PEAL_INBOX_MESSAGES",
  "PEAL_INBOX_DIGEST_KEY",
  "META_APP_SECRET",
  "META_WEBHOOK_VERIFY_TOKEN",
  // Meta's apps (read under computed names, `${prefix}_APP_ID`, which the settings scan does not see), unified login, the Human Agent tag.
  "META_APP_ID",
  "INSTAGRAM_APP_ID",
  "INSTAGRAM_APP_SECRET",
  "THREADS_APP_ID",
  "THREADS_APP_SECRET",
  "META_INSTAGRAM_CONFIG_ID",
  "PEAL_META_HUMAN_AGENT",
  "WHATSAPP_APP_ID",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_CONFIG_ID",
  "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
  "WHATSAPP_API_BASE_URL",
  "PEAL_MAX_CONCURRENT_UPLOADS",
  "X_ANALYTICS",
  "X_ANALYTICS_DAILY_READS",
  "X_CLIENT_ID",
  "X_CLIENT_SECRET",
  "LINKEDIN_CLIENT_ID",
  "LINKEDIN_CLIENT_SECRET",
  "LINKEDIN_PAGES_CLIENT_ID",
  "LINKEDIN_PAGES_CLIENT_SECRET",
  "LINKEDIN_API_VERSION",
  "LINKEDIN_DAILY_COMMENT_CALLS",
  "LINKEDIN_DAILY_COMMENT_CALLS_PER_MEMBER",
  "PINTEREST_APP_ID",
  "PINTEREST_APP_SECRET",
  "YOUTUBE_CLIENT_ID",
  "YOUTUBE_CLIENT_SECRET",
  "YOUTUBE_DAILY_UPLOADS",
  "YOUTUBE_DAILY_THUMBNAILS",
  "YOUTUBE_DAILY_COMMENT_UNITS",
  "GOOGLE_BUSINESS_CLIENT_ID",
  "GOOGLE_BUSINESS_CLIENT_SECRET",
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "LINKEDIN_ADS_CLIENT_ID",
  "LINKEDIN_ADS_CLIENT_SECRET",
  "TIKTOK_ADS_APP_ID",
  "TIKTOK_ADS_APP_SECRET",
  "PINTEREST_ADS_APP_ID",
  "PINTEREST_ADS_APP_SECRET",
  "X_ADS_CLIENT_ID",
  "X_ADS_CLIENT_SECRET",
  "REDDIT_ADS_CLIENT_ID",
  "REDDIT_ADS_CLIENT_SECRET",
  "SNAPCHAT_ADS_CLIENT_ID",
  "SNAPCHAT_ADS_CLIENT_SECRET",
  "MICROSOFT_ADS_CLIENT_ID",
  "MICROSOFT_ADS_CLIENT_SECRET",
  "MICROSOFT_ADS_DEVELOPER_TOKEN",
  // Ads.
  "PEAL_ADS",
  "PEAL_ADS_NETWORKS",
  "PEAL_ADS_GOOGLE_WRITE",
  // The writing assistant and the agent: the server's text and image models.
  "PEAL_AI_PROVIDER",
  "PEAL_AI_API_KEY",
  "PEAL_AI_MODEL",
  "PEAL_AI_BASE_URL",
  "PEAL_AI_EFFORT",
  "PEAL_AI_FALLBACK_PROVIDER",
  "PEAL_AI_FALLBACK_API_KEY",
  "PEAL_AI_FALLBACK_MODEL",
  "PEAL_AI_FALLBACK_BASE_URL",
  "PEAL_AI_FALLBACK_EFFORT",
  "PEAL_AI_IMAGE_PROVIDER",
  "PEAL_AI_IMAGE_API_KEY",
  "PEAL_AI_IMAGE_MODEL",
  "PEAL_AI_IMAGE_BASE_URL",
  "PEAL_AI_DAILY_REQUESTS",
  "PEAL_AI_SESSIONS_FILE",
  // Media: the sweeps, the probes, and an operator's claim of the folder.
  "PEAL_MEDIA_SWEEPS",
  "PEAL_MEDIA_SWEEP_BATCH",
  "PEAL_MEDIA_SWEEP_ORPHANS_AFTER",
  "PEAL_MEDIA_SWEEP_ORPHANS_LIMIT",
  "PEAL_MEDIA_FOLDER_CLAIM",
  "PEAL_PROBES_AT_ONCE",
  // A server's media bucket, from the operator's environment (the
  // Environment stack's bucket and key); a developer's stage has its own
  // store in the typed record.
  "PEAL_S3_ENDPOINT",
  "PEAL_S3_PUBLIC_ENDPOINT",
  "PEAL_S3_BUCKET",
  "PEAL_S3_REGION",
  "PEAL_S3_ACCESS_KEY_ID",
  "PEAL_S3_SECRET_ACCESS_KEY",
  "PEAL_S3_KEY_PREFIX",
  // The release the processes run, which staff's health page shows: the
  // App stack gives the commit it deploys (`app/src/Secrets.ts`).
  "OTEL_SERVICE_VERSION",
  // Collector tail-sampling percentage for fast healthy traces (0–100, default 10).
  "PEAL_TELEMETRY_TRACE_SAMPLE_PCT",
] as const;

/** Every setting a stage binds onto the server's processes. */
export const boundSettingNames = (stage: string): ReadonlyArray<string> => [
  ...new Set([
    ...Object.keys(serverEnvironment(settingsOf(stage))),
    ...Object.keys(localSecrets(stage)),
    ...stageSecrets.map((secret) => secret.name),
    ...optionalSettings,
  ]),
];

/**
 * Binds every setting the stage has onto the process being declared (the
 * Api's service, or the pool's runners), read from the deploy's own
 * sources (`StageSettings`, then `.env` and the operator's environment), so
 * the Api and every runner read the same values (one `PEAL_TOKEN_KEYS`,
 * one `PEAL_VISITOR_SALT`). A server's stage gets the stack's generated
 * value of each of its own secrets the operator did not give
 * (`StageSecrets.ts`), and answers those it generated, for the deploy's
 * own reads (`whileDeploying`). Nothing at run time, nor outside a deploy.
 */
export const bindServerSettings = Effect.gen(function* () {
  const none: ReadonlyArray<StageSecret> = [];
  if (globalThis.__ALCHEMY_RUNTIME__) return none;
  const context = yield* CurrentRuntimeContext;
  if (context === undefined) return none;
  const stack = yield* Effect.serviceOption(Stack);
  if (Option.isNone(stack)) return none;
  const settings = yield* Settings.pipe(Effect.provideService(Stack, stack.value));
  const given = new Set<string>();
  for (const name of boundSettingNames(stack.value.stage)) {
    const value = yield* Config.option(Config.Redacted(name)).pipe(Effect.orDie);
    if (Option.isSome(value)) {
      // A deploy's stand-in is public: bound, it would be the process's secret.
      if (isStandIn(name, Redacted.value(value.value))) {
        return yield* Effect.die(
          new Error(
            `${name} reads as the deploy's public stand-in: it must never be bound onto a process`,
          ),
        );
      }
      yield* context.set(name, Output.asOutput(value.value as never));
      given.add(name);
    }
  }
  // A server's stage generates its own secrets the operator did not give (`StageSecrets.ts`).
  if (settings.kind === "local") return none;
  const made = stageSecrets.filter((secret) => !given.has(secret.name));
  for (const secret of made) {
    const value = yield* generated(secret).pipe(
      Effect.provideService(Stack, stack.value),
      Effect.orDie,
    );
    yield* context.set(secret.name, Output.asOutput(value as never));
  }

  return made;
});

/**
 * The Api's start-up as a deploy builds it: every setting bound first
 * (`bindServerSettings`), then the start-up evaluated with a stand-in for
 * each secret the stack generated (`whileDeploying`).
 */
export const serverStartUp = <A, E, R>(startUp: Effect.Effect<A, E, R>) =>
  Effect.flatMap(bindServerSettings, (made) => startUp.pipe(whileDeploying(made)));

/**
 * Runs what a deploy evaluates of the server beside the Api's start-up (a
 * cron's jobs, which build the models' settings to declare the cron) with
 * a stand-in for each of a server's stage's own secrets its sources do not
 * give (`whileDeploying`), which only the checks of a public address read
 * and nothing binds: the generated values reach the runners as bindings
 * (`RunnerSettings`), and so does every object host this evaluation
 * declares (`test/StageBindings.test.ts`). A developer's stage,
 * and a process at run time, read their settings as they are.
 */
export const whileDeployingServer = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    if (globalThis.__ALCHEMY_RUNTIME__) return yield* effect;
    const stack = yield* Effect.serviceOption(Stack);
    if (Option.isNone(stack) || settingsOf(stack.value.stage).kind === "local")
      return yield* effect;
    return yield* effect.pipe(whileDeploying(stageSecrets));
  });

/**
 * The server's settings on the runners, as the Api has them. A runner gets
 * only what its pool binds: the `Config` its hosted classes read while they
 * are constructed at deploy. The models' own settings are read later, when
 * a runner builds them, so nothing would bind them: provided to the pool,
 * as `RunnerTelemetry` is, this binds each one the stage has
 * (`bindServerSettings`). The Api runs the same at the start of its own
 * construction (`PealApi.ts`).
 */
export const RunnerSettings = bindServerSettings.pipe(Effect.asVoid, Layer.effectDiscard);
