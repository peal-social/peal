import { createHash } from "node:crypto";
import { Stack } from "alchemy/Stack";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { publicUrlSetting } from "../PublicUrl.ts";
import { clientAddressHeader } from "./Door.ts";

/**
 * The four kinds of stage the App stack runs as. `local` is any stage on a
 * developer's engine (one per checkout, `scripts/stage.sh`); `sandbox` and
 * `production` each run on a server of Peal's own; `self-host` is any other
 * stage its operator marks so (`PEAL_STAGE_KIND=self-host`), whose
 * addresses and services come from their settings (`selfHost`).
 */
export type StageKind = "local" | "sandbox" | "production" | "self-host";

/** The stages that run on a server of their own, each a kind of its own. */
export const serverStages = ["sandbox", "production"] as const;

/** What a deploy reads its settings from: the process environment, unless a test gives its own. */
export type StageEnvironment = Readonly<Record<string, string | undefined>>;

export const kindOf = (stage: string, environment: StageEnvironment = process.env): StageKind => {
  if ((serverStages as ReadonlyArray<string>).includes(stage)) return stage as StageKind;
  return environment["PEAL_STAGE_KIND"] === "self-host" ? "self-host" : "local";
};

/** How the docs are served: the static image's nginx, the docs server (the assistant), or not at all. */
export type DocsMode = "off" | "static" | "server";

/**
 * Everything one kind of stage does differently from another. One code path
 * reads it; nothing below says `if (stage === …)`. It is all public: no
 * secret and no server address belongs here. A secret a stage needs is a
 * `Config` read at deploy (`PEAL_DOCKER_HOST`, the tunnel's token through
 * the Environment stack).
 */
export interface AppSettings {
  readonly kind: StageKind;
  /**
   * Where the engine is: this machine's current Docker context, or a
   * server's, reached over SSH at the address the secret setting
   * `PEAL_DOCKER_HOST` names (`ssh://ops@…`).
   */
  readonly engine: "current" | "ssh";
  /** The address people reach the app at: `PUBLIC_URL`. */
  readonly publicUrl: string;
  /** What a short link's address starts with: `SHORT_LINK_BASE`. */
  readonly shortLinkBase: string;
  /** The marketing site's and the docs' addresses, which their images are built with. */
  readonly siteUrl: string;
  readonly docsUrl: string;
  /** Who mail leaves from: `MAIL_FROM`, and the blog's `EMAIL_SMTP_FROM`. */
  readonly mailFrom: string;
  /**
   * Who sends Peal's emails, one line under each (`PEAL_MAIL_IDENTITY`), and
   * the same for French readers (`PEAL_MAIL_IDENTITY_FR`): the company's name
   * and form, its share capital, its registered office and its registration,
   * as French law asks of a company's letters and emails (Code de commerce,
   * R123-237 and R123-238) and its Kbis gives them. Set on Peal's own servers
   * alone; self-hosters give their own through the environment.
   */
  readonly mailIdentity: { readonly en: string; readonly fr: string } | undefined;
  /**
   * The Api's port on this machine, published through the swarm's routing
   * mesh. On a server nothing is published: the tunnel's connector reaches
   * every service by its alias on a network of its own, and a port the
   * swarm publishes listens on every address, past the host's firewall.
   */
  readonly apiPort: number | undefined;
  /**
   * The development S3 store's port on this machine (the Api's minus 10000),
   * which the URLs the server signs name: a client on this machine uploads
   * there, while the server reaches the store as `seaweedfs`.
   */
  readonly storagePort: number | undefined;
  /** The collector's pipelines: development's, or a server's (bounded by size, with the host's metrics). */
  readonly telemetry: "development" | "production";
  /** Mailpit, the S3 store with its bucket, and the payment provider's mock, beside the stack. */
  readonly devServices: boolean;
  /**
   * Behind the Environment stack's tunnel: the origins join their edge
   * networks, and the reader's address is the edge's header. The
   * connector itself runs unless `PEAL_TUNNEL_CONNECTOR=off` at deploy.
   */
  readonly tunnel: boolean;
  /**
   * Mailpit on a server's stage, the server's SMTP server while it has no
   * `RESEND_API_KEY`: every mail it sends stays in the catcher, read
   * through an SSH port forward, and none reaches anyone.
   */
  readonly mailCatcher: boolean;
  /**
   * The operators' door on a server: the Api and the mail catcher
   * on the server's loopback alone, for an SSH port forward
   * (`app/src/Door.ts`). The Api answers there as at its public name.
   */
  readonly operatorDoor: boolean;
  /** The marketing site, as static files. */
  readonly site: boolean;
  readonly docs: DocsMode;
  /** Peal's own blog, its database on the stack's Postgres and its own bucket. */
  readonly blog: boolean;
  /** The web app; parked while `packages/peal-web` does not build (`web` below). */
  readonly web: boolean;
  /**
   * Caddy in front, for a self-hoster's server: the one service that
   * publishes ports (80 and 443), with a certificate for `publicUrl`'s
   * host, sending every request to the web app, which forwards the
   * server's paths to the Api (`peal-stacks/app/src/Proxy.ts`).
   */
  readonly proxy: boolean;
  /** Keep Postgres's volume when the stack is destroyed. */
  readonly keepData: boolean;
  /** The short links' test routes, which create links as publishing would. */
  readonly testRoutes: boolean;
  /**
   * Whether a new account must confirm its address before it signs in
   * (`AUTH_REQUIRE_EMAIL_VERIFICATION`). Off on a developer's stage while
   * the server sends no mail there: the scripts that drive it sign people
   * up and act at once.
   */
  readonly emailVerification: boolean;
}

/**
 * A local stage's Api port: 20000 to 29999, from a hash of the stage's
 * name, so each checkout has its own and keeps it from one deploy to the
 * next, below the 30000 to 32767 the swarm picks from. The public address
 * and the short-link base, which the server must know before it starts,
 * are built from it.
 */
export const localApiPort = (stage: string): number =>
  20000 + (createHash("sha256").update(stage).digest().readUInt32BE(0) % 10000);

const local = (stage: string): AppSettings => {
  const port = localApiPort(stage);
  const publicUrl = `http://localhost:${port}`;
  return {
    kind: "local",
    engine: "current",
    publicUrl,
    shortLinkBase: `${publicUrl}/l/`,
    siteUrl: publicUrl,
    docsUrl: publicUrl,
    mailFrom: "Peal Local <notifications@peal.test>",
    mailIdentity: undefined,
    apiPort: port,
    storagePort: port - 10000,
    telemetry: "development",
    devServices: true,
    tunnel: false,
    mailCatcher: false,
    operatorDoor: false,
    site: false,
    docs: "off",
    blog: false,
    // The web app reaches the Api through the tunnel's edge network, which a
    // developer's stage has not, and nothing publishes it here: run it with
    // `nx run peal-web:dev` against the stage's Api instead.
    web: false,
    proxy: false,
    keepData: false,
    testRoutes: true,
    emailVerification: false,
  };
};

/**
 * The company line under every email Peal's own servers send (Code de
 * commerce, R123-237 and R123-238), as its Kbis gives it. `\u00a0` is the
 * no-break space French writes before a colon and in a figure.
 */
const pealMailIdentity = {
  en: "Peal is a French société par actions simplifiée with a share capital of €1,000. Registered office: 15 rue Paul Verlaine, 85710 La Garnache, France. Registered number: 133 102 822 RCS La Roche-sur-Yon.",
  fr: "Peal, société par actions simplifiée au capital de 1\u00a0000\u00a0€. Siège social\u00a0: 15 rue Paul Verlaine, 85710 La Garnache, France. RCS La Roche-sur-Yon 133 102 822.",
} as const;

/**
 * The server stages. Their host names are the Environment stack's
 * (`packages/peal-stacks/stages/environment/src/Settings.ts`, which this package
 * cannot import: the stacks import the server, not the reverse): change
 * them in both places.
 */
const server: Readonly<Record<"sandbox" | "production", AppSettings>> = {
  sandbox: {
    kind: "sandbox",
    engine: "ssh",
    publicUrl: "https://sandbox.peal.social",
    shortLinkBase: "https://sandbox.peal.link/",
    siteUrl: "https://sandbox-site.peal.social",
    docsUrl: "https://sandbox-docs.peal.social",
    mailFrom: "Peal Sandbox <notifications@peal.social>",
    mailIdentity: pealMailIdentity,
    apiPort: undefined,
    storagePort: undefined,
    telemetry: "production",
    devServices: false,
    tunnel: true,
    // No mail credential for the sandbox yet: its mail stays on the server.
    mailCatcher: true,
    operatorDoor: true,
    // The web app, and the site and the docs as static files on nginx
    // (one service, the `site` share in `Memory.ts`). Their image is built on the
    // deploying machine and loaded into the server's engine
    // (`ShippedImage`): built on the server beside the running stack, it
    // took the 4 GB server's memory and swap whole on 2026-12-01 (load 97,
    // Grafana and Loki killed). The blog too, on the site's host name
    // behind Access as the rest of the sandbox, with its bucket from the
    // Environment stack's sandbox outputs; its share of the server is in
    // `Memory.ts`.
    site: true,
    docs: "static",
    blog: true,
    web: true,
    proxy: false,
    keepData: true,
    emailVerification: true,
    testRoutes: false,
  },
  production: {
    kind: "production",
    engine: "ssh",
    publicUrl: "https://app.peal.social",
    shortLinkBase: "https://peal.link/",
    siteUrl: "https://peal.social",
    docsUrl: "https://docs.peal.social",
    mailFrom: "Peal <notifications@peal.social>",
    mailIdentity: pealMailIdentity,
    apiPort: undefined,
    storagePort: undefined,
    telemetry: "production",
    devServices: false,
    tunnel: true,
    mailCatcher: false,
    operatorDoor: false,
    site: true,
    docs: "server",
    blog: true,
    web: true,
    proxy: false,
    keepData: true,
    emailVerification: true,
    testRoutes: false,
  },
};

/** An address's origin, or the deploy is refused naming the setting that holds it. */
const originOf = (name: string, value: string | undefined): string => {
  try {
    const url = new URL(value ?? "");
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(url.protocol);
    return url.href.replace(/\/+$/u, "");
  } catch {
    throw new Error(
      `A self-hosted stage needs ${name}, an http(s) address (https://peal.example.com).`,
    );
  }
};

/**
 * A self-hoster's stage, from their settings: `PUBLIC_URL`, the address
 * people reach Peal at, whose host Caddy takes a certificate for;
 * `MAIL_FROM`, who mail leaves from; and, if they want others,
 * `SHORT_LINK_BASE` (`PUBLIC_URL/api/l/` by default, which the web app
 * forwards to the Api), `SITE_URL` and `DOCS_URL` (the docs the app links
 * to, Peal's by default). With `PEAL_DOCKER_HOST` it deploys to that
 * engine over SSH, else to this machine's. It runs the server, Postgres,
 * the web app and Caddy in front, with the collector when
 * `PEAL_TELEMETRY_OTLP_ENDPOINT` names somewhere to send, and keeps its data
 * when destroyed; the site, the docs and the blog are Peal's own.
 */
export const selfHost = (environment: StageEnvironment): AppSettings => {
  const publicUrl = originOf(publicUrlSetting, environment[publicUrlSetting]);
  const mailFrom = environment["MAIL_FROM"] ?? "";
  if (mailFrom.trim() === "")
    throw new Error(
      "A self-hosted stage needs MAIL_FROM, who its mail leaves from (Peal <notifications@example.com>).",
    );
  const given = (name: string) => {
    const value = environment[name];
    return value === undefined || value === "" ? undefined : value;
  };
  return {
    kind: "self-host",
    engine: given("PEAL_DOCKER_HOST") === undefined ? "current" : "ssh",
    publicUrl,
    shortLinkBase: given("SHORT_LINK_BASE") ?? `${publicUrl}/api/l/`,
    siteUrl: given("SITE_URL") ?? publicUrl,
    docsUrl: given("DOCS_URL") ?? "https://docs.peal.social",
    mailFrom,
    mailIdentity: undefined,
    apiPort: undefined,
    storagePort: undefined,
    telemetry: "production",
    devServices: false,
    tunnel: false,
    mailCatcher: false,
    operatorDoor: false,
    site: false,
    docs: "off",
    blog: false,
    web: true,
    proxy: true,
    keepData: true,
    testRoutes: false,
    emailVerification: true,
  };
};

/** The settings of a stage, by its name, and for a self-hoster's, the settings it is deployed with. */
export const settingsOf = (
  stage: string,
  environment: StageEnvironment = process.env,
): AppSettings => {
  const kind = kindOf(stage, environment);
  if (kind === "local") return local(stage);
  return kind === "self-host" ? selfHost(environment) : server[kind];
};

/**
 * Whether the stage's Api and web app sit behind an edge of the stack's
 * own, on the edge's networks: the tunnel's connector, or Caddy.
 */
export const behindEdge = (settings: AppSettings): boolean => settings.tunnel || settings.proxy;

/**
 * Optional override provided by `peal-stacks-app` so server-stage URLs
 * come from `peal-stacks-topology` without creating a reverse dependency
 * from `peal-server` to `peal-stacks-*`.
 */
export const StageSettingsOverride = Context.Reference<AppSettings | undefined>(
  "peal/Docker/StageSettingsOverride",
  { defaultValue: () => undefined },
);

/** The current stage's settings. */
export const Settings = Effect.gen(function* () {
  const override = yield* StageSettingsOverride;
  if (override !== undefined) return override;
  const stack = yield* Stack;
  return settingsOf(stack.stage);
});

/** Whether the current stage runs on a server of its own. */
export const onServer = Effect.map(Settings, (settings) => settings.kind !== "local");

/**
 * What the development services are reached by, on the network the server
 * shares with them. The credentials are synthetic: these services exist on
 * a developer's engine alone.
 */
export const devServices = {
  smtpUrl: "smtp://mailpit:1025",
  s3Endpoint: "http://seaweedfs:8333",
  s3Bucket: "peal-media",
  s3AccessKeyId: "peal",
  s3SecretAccessKey: "peal-development-secret-synthetic",
  stripeApiUrl: "http://stripe-mock:12111",
} as const;

/**
 * The plain settings the server reads, as its environment names them, for a
 * stage's deploy: the App stack gives them to Alchemy as a source of
 * `Config`, so a `Config` the Api reads while it is constructed is bound
 * into its service (`alchemy.run/environments/secrets`). The process
 * environment still overrides each, as it does every setting.
 */
export const serverEnvironment = (settings: AppSettings): Readonly<Record<string, string>> => ({
  PUBLIC_URL: settings.publicUrl,
  SHORT_LINK_BASE: settings.shortLinkBase,
  MAIL_FROM: settings.mailFrom,
  ...(settings.mailIdentity === undefined
    ? {}
    : {
        PEAL_MAIL_IDENTITY: settings.mailIdentity.en,
        PEAL_MAIL_IDENTITY_FR: settings.mailIdentity.fr,
      }),
  AUTH_REQUIRE_EMAIL_VERIFICATION: settings.emailVerification ? "true" : "false",
  // Behind the tunnel, the reader's address is in the edge's header.
  // (The operators' door sets the same header: `Door.ts`.)
  ...(settings.tunnel ? { AUTH_IP_HEADERS: clientAddressHeader } : {}),
  // The routes and the platform that let scripts drive a stage end to end:
  // a developer's stage only, never a server reaching real platforms.
  SHORT_LINKS_TEST_ROUTES: settings.testRoutes ? "on" : "off",
  PEAL_TEST_ROUTES: settings.testRoutes ? "on" : "off",
  PEAL_FAKE_PLATFORM: settings.testRoutes ? "on" : "off",
  // Ads on the fake network, which spends nothing: what the flow's boost reaches.
  ...(settings.testRoutes ? { PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta" } : {}),
  ...(settings.mailCatcher ? { SMTP_URL: devServices.smtpUrl } : {}),
  ...(settings.devServices
    ? {
        SMTP_URL: devServices.smtpUrl,
        PEAL_S3_ENDPOINT: devServices.s3Endpoint,
        ...(settings.storagePort === undefined
          ? {}
          : { PEAL_S3_PUBLIC_ENDPOINT: `http://127.0.0.1:${settings.storagePort}` }),
        PEAL_S3_BUCKET: devServices.s3Bucket,
        PEAL_S3_REGION: "us-east-1",
        PEAL_S3_ACCESS_KEY_ID: devServices.s3AccessKeyId,
        PEAL_S3_SECRET_ACCESS_KEY: devServices.s3SecretAccessKey,
        // The stage's store is its own: one database, one folder.
        PEAL_S3_KEY_PREFIX: "",
        STRIPE_API_URL: devServices.stripeApiUrl,
      }
    : {}),
});

/**
 * The secrets a developer's stage derives from its own name instead of
 * asking for them: synthetic, good for a throwaway database on one machine,
 * and the same on every deploy of the stage, so the Api and the runners
 * agree. A server's stage generates its own once and keeps them in the
 * stack's state (`StageSecrets.ts`), unless the operator gives them.
 */
export const localSecrets = (stage: string): Readonly<Record<string, string>> => {
  const derive = (purpose: string) =>
    createHash("sha256").update(`synthetic:${stage}:${purpose}`).digest();
  return {
    PEAL_TOKEN_KEYS: `local:${derive("token-keys").toString("base64")}`,
    PEAL_VISITOR_SALT: `synthetic-${derive("visitor-salt").toString("hex")}`,
    // One signing secret for the Api and the runners, which sign the
    // digest's and the contract requests' links with it.
    BETTER_AUTH_SECRET: `synthetic-${derive("auth-secret").toString("hex")}`,
    PEAL_LEGAL_ROOT_KEY: `synthetic-${derive("legal-root-key").toString("hex")}`,
    PEAL_BILLING_ROOT_KEY: `synthetic-${derive("billing-root-key").toString("hex")}`,
    PEAL_ACCESS_ROOT_KEY: `synthetic-${derive("access-root-key").toString("hex")}`,
    // Billing on, against the payment provider's mock (`STRIPE_API_URL`),
    // so usage counts as the flow script expects. Never a real key.
    STRIPE_SECRET_KEY: "sk_test_synthetic_local_stage",
  };
};
