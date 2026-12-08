import * as ProtonPass from "@alchemy.run/proton-pass";
import { Stage } from "alchemy/Stage";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { kindOf, localSecrets, serverEnvironment, settingsOf } from "peal-server/Docker/Settings";
import { gitOutput } from "./RepositoryImage.ts";
import { serverStageSettings } from "./Settings.ts";

/**
 * The release a deploy gives the server's processes (`OTEL_SERVICE_VERSION`,
 * which staff's health page shows): the commit it deploys, its first twelve
 * characters. A server's stage deploys commits, so the same commit deployed
 * twice changes nothing.
 */
export const releaseOf = gitOutput(["rev-parse", "--short=12", "HEAD"]).pipe(
  Effect.map((sha) => sha.trim()),
);

/** A server's stage: the two this module names settings and references for. */
type ServerStage = "sandbox" | "production";

/**
 * A server stage's settings that are not secrets, by variable, given on
 * top of what the stage's code derives (`serverEnvironment`).
 */
const plain: Readonly<Record<ServerStage, Readonly<Record<string, string>>>> = {
  sandbox: {
    // The media folder's claim, made on the deploy after the database was
    // made again (AGENTS.md, "Settings"). Kept as it was so a deploy rebinds
    // nothing; move it to the day only after the next new database.
    PEAL_MEDIA_FOLDER_CLAIM: "2026-12-01",
  },
  production: {
    // Product analytics: PostHog EU's project.
    PEAL_POSTHOG_PROJECT_ID: "356475",
    // Ads, read only: Meta's app "Peal" has the Marketing API use case with
    // limited access, so only its roles connect ad accounts until App Review
    // grants ads_read; Google's project has Test access (test accounts only).
    PEAL_ADS: "read",
    PEAL_ADS_NETWORKS: "meta,google",
    // Facebook's and Instagram's comments and direct messages in the inbox,
    // on so Meta's App Review can be filmed: in development mode only the
    // app's roles connect. Direct messages need the webhooks' verify token.
    PEAL_INBOX_PLATFORMS: "facebook,instagram",
    PEAL_INBOX_MESSAGES: "facebook,instagram",
  },
};

/**
 * A server stage's references into the owner's Proton Pass vault "Peal",
 * by variable. No value here is a secret; a reference names where one is
 * kept. A setting given here wins over what the stack would generate
 * (`peal-server/Docker/StageSecrets`, `BackupSettings`, `Blog.ts`), so a
 * server stage's own secrets live in Proton Pass, not in the stack's state
 * alone. What each setting does is the docs' environment variables page.
 *
 * Not here: the media bucket's key, which the stack reads from the
 * Environment stack's outputs; the release's and the smoke test's keys,
 * which `scripts/production.sh` gives those commands alone; and billing,
 * off until the owner keeps a "Stripe · <stage>" item with
 * STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_METER_WEBHOOK_SECRET
 * and STRIPE_PORTAL_CONFIGURATION, then adds their references.
 */
const references: Readonly<Record<ServerStage, Readonly<Record<string, string>>>> = {
  sandbox: {
    // Peal's own secrets, given, never generated: the stack's state made
    // some of them, the operator's file gave the others before (AGENTS.md,
    // "Settings"), and `bun scripts/keep-secrets.ts sandbox --with-given`
    // kept them all in the item `App stack · sandbox`.
    BETTER_AUTH_SECRET: "pass://Peal/App stack · sandbox/BETTER_AUTH_SECRET",
    PEAL_TOKEN_KEYS: "pass://Peal/App stack · sandbox/PEAL_TOKEN_KEYS",
    PEAL_VISITOR_SALT: "pass://Peal/App stack · sandbox/PEAL_VISITOR_SALT",
    PEAL_INBOX_DIGEST_KEY: "pass://Peal/App stack · sandbox/PEAL_INBOX_DIGEST_KEY",
    PEAL_LEGAL_ROOT_KEY: "pass://Peal/App stack · sandbox/PEAL_LEGAL_ROOT_KEY",
    PEAL_BILLING_ROOT_KEY: "pass://Peal/App stack · sandbox/PEAL_BILLING_ROOT_KEY",
    PEAL_ACCESS_ROOT_KEY: "pass://Peal/App stack · sandbox/PEAL_ACCESS_ROOT_KEY",
    PEAL_RECEIPT_KEY: "pass://Peal/App stack · sandbox/PEAL_RECEIPT_KEY",
  },
  production: {
    // Peal's own secrets: made once into Proton Pass before the first
    // deploy (`bun scripts/keep-secrets.ts production --new`). A deploy
    // without them would make new ones: everyone signed out, and the
    // connected accounts' tokens, the webhooks' secrets and the models'
    // wrapped keys unreadable.
    BETTER_AUTH_SECRET: "pass://Peal/App stack · production/BETTER_AUTH_SECRET",
    PEAL_TOKEN_KEYS: "pass://Peal/App stack · production/PEAL_TOKEN_KEYS",
    PEAL_VISITOR_SALT: "pass://Peal/App stack · production/PEAL_VISITOR_SALT",
    PEAL_INBOX_DIGEST_KEY: "pass://Peal/App stack · production/PEAL_INBOX_DIGEST_KEY",
    PEAL_LEGAL_ROOT_KEY: "pass://Peal/App stack · production/PEAL_LEGAL_ROOT_KEY",
    PEAL_BILLING_ROOT_KEY: "pass://Peal/App stack · production/PEAL_BILLING_ROOT_KEY",
    PEAL_ACCESS_ROOT_KEY: "pass://Peal/App stack · production/PEAL_ACCESS_ROOT_KEY",
    PEAL_RECEIPT_KEY: "pass://Peal/App stack · production/PEAL_RECEIPT_KEY",
    BLUESKY_CLIENT_KEYS: "pass://Peal/App stack · production/BLUESKY_CLIENT_KEYS",
    // The backups' passphrase, moved once from the old server into Proton
    // Pass (CUTOVER.md).
    PEAL_BACKUP_CIPHER_PASS:
      "pass://Peal/pgBackRest cipher · production/PGBACKREST_REPO1_CIPHER_PASS",
    // Mail and product analytics. `POSTHOG_CLI_API_KEY` is the build-time
    // key for PostHog EU source-map uploads: BuildKit reads it from the
    // build's environment (`web.Dockerfile`, `src/Web.ts`), which
    // `scripts/production.sh` also gives a deploy, so it is never passed
    // into runtime containers or Alchemy's state.
    RESEND_API_KEY: "pass://Peal/Resend · production/RESEND_API_KEY",
    PEAL_POSTHOG_KEY: "pass://Peal/PostHog · production/PEAL_POSTHOG_KEY",
    PEAL_POSTHOG_PERSONAL_API_KEY: "pass://Peal/PostHog · production/PEAL_POSTHOG_PERSONAL_API_KEY",
    POSTHOG_CLI_API_KEY: "pass://Peal/PostHog · production/POSTHOG_CLI_API_KEY",
    // The platforms' apps and Google sign-in. An app's id is public (every
    // authorization URL a browser opens names it); only its secret is
    // sensitive.
    X_CLIENT_ID: "pass://Peal/X · production/X_CLIENT_ID",
    X_CLIENT_SECRET: "pass://Peal/X · production/X_CLIENT_SECRET",
    LINKEDIN_CLIENT_ID: "pass://Peal/LinkedIn · production/LINKEDIN_CLIENT_ID",
    LINKEDIN_CLIENT_SECRET: "pass://Peal/LinkedIn · production/LINKEDIN_CLIENT_SECRET",
    LINKEDIN_PAGES_CLIENT_ID: "pass://Peal/LinkedIn pages · production/LINKEDIN_PAGES_CLIENT_ID",
    LINKEDIN_PAGES_CLIENT_SECRET:
      "pass://Peal/LinkedIn pages · production/LINKEDIN_PAGES_CLIENT_SECRET",
    META_APP_ID: "pass://Peal/Meta · production/META_APP_ID",
    META_APP_SECRET: "pass://Peal/Meta · production/META_APP_SECRET",
    THREADS_APP_ID: "pass://Peal/Threads · production/THREADS_APP_ID",
    THREADS_APP_SECRET: "pass://Peal/Threads · production/THREADS_APP_SECRET",
    YOUTUBE_CLIENT_ID: "pass://Peal/YouTube · production/YOUTUBE_CLIENT_ID",
    YOUTUBE_CLIENT_SECRET: "pass://Peal/YouTube · production/YOUTUBE_CLIENT_SECRET",
    PINTEREST_APP_ID: "pass://Peal/Pinterest · production/PINTEREST_APP_ID",
    PINTEREST_APP_SECRET: "pass://Peal/Pinterest · production/PINTEREST_APP_SECRET",
    SNAPCHAT_CLIENT_ID: "pass://Peal/Snapchat · production/SNAPCHAT_CLIENT_ID",
    SNAPCHAT_CLIENT_SECRET: "pass://Peal/Snapchat · production/SNAPCHAT_CLIENT_SECRET",
    SLACK_CLIENT_ID: "pass://Peal/Slack · production/SLACK_CLIENT_ID",
    SLACK_CLIENT_SECRET: "pass://Peal/Slack · production/SLACK_CLIENT_SECRET",
    WORDPRESS_COM_CLIENT_ID: "pass://Peal/WordPress.com · production/WORDPRESS_COM_CLIENT_ID",
    WORDPRESS_COM_CLIENT_SECRET:
      "pass://Peal/WordPress.com · production/WORDPRESS_COM_CLIENT_SECRET",
    GOOGLE_SIGN_IN_CLIENT_ID: "pass://Peal/Google sign-in · production/GOOGLE_SIGN_IN_CLIENT_ID",
    GOOGLE_SIGN_IN_CLIENT_SECRET:
      "pass://Peal/Google sign-in · production/GOOGLE_SIGN_IN_CLIENT_SECRET",
    GOOGLE_ADS_CLIENT_ID: "pass://Peal/Google Ads · production/GOOGLE_ADS_CLIENT_ID",
    GOOGLE_ADS_CLIENT_SECRET: "pass://Peal/Google Ads · production/GOOGLE_ADS_CLIENT_SECRET",
    // Meta's webhooks' verify token, for the inbox's direct messages.
    META_WEBHOOK_VERIFY_TOKEN: "pass://Peal/Meta · production/META_WEBHOOK_VERIFY_TOKEN",
  },
};

/**
 * A server stage's secrets, which Alchemy's Proton Pass provider resolves
 * through `pass-cli` (signed in with `pass-cli login`) into the stack's
 * config and nowhere else (AGENTS.md). After {@link StageSettings} and a
 * `.env` file in the stack's `secrets` list, so what is kept in Proton Pass
 * wins over what the stack would generate and over a file left on the
 * operator's machine; only the shell overrides it. A developer's stage has
 * no references: it needs neither `pass-cli` nor a login.
 */
export const ProtonPassSecrets = ProtonPass.SecretReferences(({ stage }) => {
  const kind = kindOf(stage);
  const none: Readonly<Record<string, string>> = {};
  return { references: kind === "sandbox" || kind === "production" ? references[kind] : none };
});

/**
 * The stage's plain settings as a source of `Config`, first in the stack's
 * `secrets` list: the server's `Config` reads at deploy find them, and
 * Alchemy binds what they read into the services
 * (`alchemy.run/environments/secret-providers`, "Bring your own source").
 * A developer's stage adds the synthetic secrets it derives from its name
 * (`localSecrets`); a server's stage adds the plain settings its code does
 * not derive (`plain`), and takes its secrets from Proton Pass
 * ({@link ProtonPassSecrets}), which never are here. A `.env` file and the
 * process environment come after it, so either overrides a plain setting
 * for one deploy.
 */
export const StageSettings = ConfigProvider.layerAdd(
  Effect.gen(function* () {
    const stage = yield* Stage;
    const kind = kindOf(stage);
    const settings =
      kind === "sandbox" || kind === "production" ? serverStageSettings(kind) : settingsOf(stage);
    const release = yield* releaseOf;
    return ConfigProvider.fromEnv({
      env: {
        ...serverEnvironment(settings),
        ...(kind === "local" ? localSecrets(stage) : {}),
        ...(kind === "sandbox" || kind === "production" ? plain[kind] : {}),
        OTEL_SERVICE_VERSION: release,
      },
    });
  }),
  { asPrimary: true },
);
