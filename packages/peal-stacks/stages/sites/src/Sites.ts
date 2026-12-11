import { fileURLToPath } from "node:url";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { makeRandom } from "alchemy";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import { findRepositoryRoot } from "peal-stacks-topology";
import { cliHost } from "./CliHost.ts";
import { docsStaticHeaders, siteHeaders } from "./Headers.ts";
import type { SiteStageSettings } from "./Settings.ts";

export interface DocsTurnstileKeys {
  readonly siteKey: string;
  readonly secretKey: Redacted.Redacted<string>;
}

export interface SitesInputs {
  readonly zoneId: Input<string>;
  readonly docsTurnstile: Output.Output<DocsTurnstileKeys | undefined> | undefined;
  readonly blogBucket?: Cloudflare.R2.Bucket;
}

/** EmDash's key from 32 random bytes as hex: `emdash_enc_v1_` and the bytes in base64url. */
export const emdashKeyOf = (hex: string): string =>
  `emdash_enc_v1_${Buffer.from(hex, "hex").toString("base64url")}`;

/** Static-asset paths exempted from `runWorkerFirst` on Cloudflare Workers. */
export const docsRunWorkerFirst: ReadonlyArray<string> = [
  "/*",
  "!/_astro/*",
  "!/*.md",
  "!/*.mdx",
  "!/*.txt",
  "!/.well-known/*",
  "!/404.json",
  "!/agent-readability.json",
  "!/blume-search.json",
  "!/openapi.json",
  "!/api/docs/pages.json",
  "!/api/docs/navigation.json",
];

/** Zone Workers Route plan for a stage, in specificity order. */
export const routeSpecsOf = (
  settings: SiteStageSettings,
): ReadonlyArray<{
  readonly id: string;
  readonly pattern: string;
  readonly target: "sitePulse" | "blog" | "site" | "docs" | "optOut";
}> => {
  // Keep the same logical IDs across `blogOnWorkers: false -> true` so Alchemy
  // updates the four Cloudflare Workers Routes in place (zero-downtime cutover
  // without duplicate-pattern creation conflicts).
  const blogTarget = settings.blogOnWorkers ? ("blog" as const) : ("optOut" as const);
  const blogRoutes = [
    { id: "BlogRootOptOutRoute", pattern: `${settings.siteHost}/blog`, target: blogTarget },
    { id: "BlogPathsOptOutRoute", pattern: `${settings.siteHost}/blog/*`, target: blogTarget },
    { id: "BlogAdminRootOptOutRoute", pattern: `${settings.siteHost}/_emdash`, target: blogTarget },
    {
      id: "BlogAdminPathsOptOutRoute",
      pattern: `${settings.siteHost}/_emdash/*`,
      target: blogTarget,
    },
  ] as const;

  return [
    {
      id: "SitePulseSiteRoute",
      pattern: `${settings.siteHost}/pulse/site/*`,
      target: "sitePulse",
    },
    {
      id: "SitePulseDocsRoute",
      pattern: `${settings.docsHost}/pulse/site/*`,
      target: "sitePulse",
    },
    ...blogRoutes,
    {
      id: "SiteRoute",
      pattern: `${settings.siteHost}/*`,
      target: "site",
    },
    {
      id: "DocsRoute",
      pattern: `${settings.docsHost}/*`,
      target: "docs",
    },
  ];
};

const sitePulseEntry = fileURLToPath(new URL("./SitePulseWorker.ts", import.meta.url));
const docsStaticEntry = fileURLToPath(new URL("./DocsStaticEntry.ts", import.meta.url));

export interface SurfaceExtras {
  readonly posthogKey: Option.Option<string>;
  readonly crispWebsiteId: Option.Option<string>;
  readonly discordUrl: Option.Option<string>;
}

const presentOption = (value: Option.Option<string>): string | undefined => {
  if (Option.isNone(value)) return undefined;
  const trimmed = value.value.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** Optional measurement, support chat, and Discord env vars for the marketing site. */
export const siteSurfaceEnv = (
  settings: SiteStageSettings,
  extras: SurfaceExtras,
): Readonly<Record<string, string>> => {
  const posthogKey = settings.siteMeasurement ? presentOption(extras.posthogKey) : undefined;
  const crispId = presentOption(extras.crispWebsiteId);
  const discordUrl = presentOption(extras.discordUrl);
  return {
    ...(discordUrl === undefined ? {} : { SITE_DISCORD_URL: discordUrl }),
    ...(crispId === undefined ? {} : { SITE_CRISP_WEBSITE_ID: crispId }),
    ...(posthogKey === undefined
      ? {}
      : {
          SITE_POSTHOG_KEY: posthogKey,
          SITE_POSTHOG_HOST: "/pulse/site",
          SITE_POSTHOG_COOKIE_DOMAIN: settings.domain,
          SITE_POSTHOG_ENVIRONMENT: settings.environment,
        }),
  };
};

/** Optional measurement, privacy link, and support chat env vars for the docs site. */
export const docsSurfaceEnv = (
  settings: SiteStageSettings,
  extras: SurfaceExtras,
): Readonly<Record<string, string>> => {
  const posthogKey = settings.siteMeasurement ? presentOption(extras.posthogKey) : undefined;
  const crispId = presentOption(extras.crispWebsiteId);
  return {
    ...(crispId === undefined ? {} : { DOCS_CRISP_WEBSITE_ID: crispId }),
    ...(posthogKey === undefined
      ? {}
      : {
          DOCS_POSTHOG_KEY: posthogKey,
          DOCS_POSTHOG_HOST: "/pulse/site",
          DOCS_POSTHOG_COOKIE_DOMAIN: settings.domain,
          DOCS_POSTHOG_ENVIRONMENT: settings.environment,
          DOCS_PRIVACY_URL: `${settings.siteUrl}/privacy/`,
        }),
  };
};

/** Optional measurement, support chat, and Discord env vars for the blog Worker. */
export const blogSurfaceEnv = (
  settings: SiteStageSettings,
  extras: SurfaceExtras,
): Readonly<Record<string, string>> => {
  const posthogKey = settings.siteMeasurement ? presentOption(extras.posthogKey) : undefined;
  const crispId = presentOption(extras.crispWebsiteId);
  const discordUrl = presentOption(extras.discordUrl);
  return {
    ...(discordUrl === undefined ? {} : { BLOG_DISCORD_URL: discordUrl }),
    ...(crispId === undefined ? {} : { BLOG_CRISP_WEBSITE_ID: crispId }),
    ...(posthogKey === undefined
      ? {}
      : {
          BLOG_POSTHOG_KEY: posthogKey,
          BLOG_POSTHOG_HOST: "/pulse/site",
          BLOG_POSTHOG_COOKIE_DOMAIN: settings.domain,
          BLOG_POSTHOG_ENVIRONMENT: settings.environment,
        }),
  };
};

const deployDocs = (
  settings: SiteStageSettings,
  inputs: SitesInputs,
  extras: SurfaceExtras,
  docsDir: string,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const surfaceEnv = docsSurfaceEnv(settings, extras);
    const memo = {
      include: [
        "**/*",
        "../../packages/peal-ui/src/**",
        "../../packages/peal-contract/out/**",
        "../../packages/peal-domain/publishing/src/**",
        // The agent skill the docs publish at /.well-known/agent-skills.
        "../../packages/peal-skills/skills/**",
      ],
      lockfile: true,
    };

    if (settings.docsAssistant) {
      const model = yield* Config.NonEmptyString("DOCS_ASSISTANT_MODEL");
      const apiKey = yield* Config.Redacted("DOCS_ANTHROPIC_API_KEY");
      const turnstileSiteKey =
        inputs.docsTurnstile === undefined
          ? ""
          : inputs.docsTurnstile.pipe(Output.map((keys) => keys?.siteKey ?? ""));
      const turnstileSecretKey =
        inputs.docsTurnstile === undefined
          ? Redacted.make("")
          : inputs.docsTurnstile.pipe(Output.map((keys) => keys?.secretKey ?? Redacted.make("")));
      return yield* Cloudflare.Website.StaticSite("Docs", {
        name: `peal-${settings.environment}-docs`,
        cwd: docsDir,
        command: "bun scripts/build-cloudflare-worker.ts",
        outdir: "dist/client",
        main: path.join(docsDir, "dist/server/peal-worker.mjs"),
        workersDev: false,
        compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
        env: {
          DOCS_DEPLOY_TARGET: "cloudflare",
          DOCS_ASSISTANT_MODEL: model,
          DOCS_SITE_URL: settings.docsUrl,
          DOCS_APP_URL: settings.appUrl,
          ...surfaceEnv,
          DOCS_TURNSTILE_SITE_KEY: turnstileSiteKey,
          DOCS_ANTHROPIC_API_KEY: apiKey,
          TURNSTILE_SECRET_KEY: turnstileSecretKey,
          BLUME_RATE_LIMIT: Cloudflare.Workers.RateLimit("BLUME_RATE_LIMIT", {
            namespaceId: settings.docsRateLimitNamespaceId,
            simple: { limit: 10, period: 60 },
          }),
        },
        memo,
        assets: {
          htmlHandling: "auto-trailing-slash",
          notFoundHandling: "404-page",
          runWorkerFirst: [...docsRunWorkerFirst],
        },
      });
    }

    return yield* Cloudflare.Website.StaticSite("Docs", {
      name: `peal-${settings.environment}-docs`,
      cwd: docsDir,
      command: "bunx blume build",
      outdir: "dist",
      main: docsStaticEntry,
      workersDev: false,
      compatibility: { date: "2026-12-01" },
      env: {
        DOCS_DEPLOY_TARGET: "cloudflare",
        DOCS_SITE_URL: settings.docsUrl,
        DOCS_APP_URL: settings.appUrl,
        ...surfaceEnv,
      },
      memo,
      assets: {
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "404-page",
        headers: docsStaticHeaders,
        runWorkerFirst: [...docsRunWorkerFirst],
      },
    });
  });

const deployBlog = (
  settings: SiteStageSettings,
  inputs: SitesInputs,
  extras: SurfaceExtras,
  blogDir: string,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const blogDb = yield* Cloudflare.D1.Database("BlogDatabase", {
      name: `peal-${settings.environment}-blog`,
      jurisdiction: "eu",
      primaryLocationHint: "weur",
    }).pipe(RemovalPolicy.protect());

    const blogSessions = yield* Cloudflare.KV.Namespace("BlogSessions", {
      title: `peal-${settings.environment}-blog-sessions`,
    });

    const blogBucket =
      inputs.blogBucket ??
      Cloudflare.R2.Bucket.lookup({
        name: `peal-${settings.environment}-blog`,
        jurisdiction: "eu",
      });

    const givenKey = yield* Config.option(Config.Redacted("PEAL_BLOG_ENCRYPTION_KEY"));
    const encryptionKey = Option.isSome(givenKey)
      ? givenKey.value
      : Output.map(yield* makeRandom("BlogEncryptionKey", { bytes: 32 }), (hex) =>
          hex.pipe(Redacted.value, emdashKeyOf, Redacted.make),
        );

    const mailKey = yield* Config.option(Config.Redacted("PEAL_BLOG_RESEND_API_KEY"));

    const baseEnv = {
      DB: blogDb,
      MEDIA: blogBucket,
      SESSION: blogSessions,
      BLOG_DEPLOY_TARGET: "cloudflare",
      BLOG_SITE_URL: settings.siteUrl,
      BLOG_APP_URL: settings.appUrl,
      BLOG_DOCS_URL: settings.docsUrl,
      ...blogSurfaceEnv(settings, extras),
      EMDASH_SITE_URL: settings.siteUrl,
      EMDASH_ENCRYPTION_KEY: encryptionKey,
      EMDASH_TRUSTED_PROXY_HEADERS: "cf-connecting-ip",
      CF_ACCESS_REQUIRED: "true",
    };

    const env = Option.isSome(mailKey)
      ? {
          ...baseEnv,
          EMAIL_SMTP_HOST: "smtp.resend.com",
          EMAIL_SMTP_PORT: "465",
          EMAIL_SMTP_SECURE: "tls",
          EMAIL_SMTP_USER: "resend",
          EMAIL_SMTP_PASS: mailKey.value,
          EMAIL_SMTP_FROM: settings.mailFrom,
        }
      : baseEnv;

    const blog = yield* Cloudflare.Website.StaticSite("Blog", {
      name: `peal-${settings.environment}-blog`,
      cwd: blogDir,
      command: "bun scripts/build-cloudflare-worker.ts",
      outdir: "dist/client",
      main: path.join(blogDir, "dist/server/peal-worker.mjs"),
      workersDev: false,
      compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
      env,
      memo: {
        include: ["**/*", "../../packages/peal-ui/src/**"],
        lockfile: true,
      },
    });

    return {
      workerName: blog.workerName,
      databaseId: blogDb.databaseId,
    };
  });

/**
 * The Sites stack program: deploys `Site` (`peal-site`), `Docs` (`peal-docs`),
 * `Blog` (`peal-blog` on D1 + R2 + KV), and `SitePulse` (`/pulse/site/e/`) as
 * Cloudflare Workers with `workersDev: false` and wires them to the zone via
 * `Cloudflare.Workers.WorkerRoute`.
 */
export const sites = (settings: SiteStageSettings, inputs: SitesInputs) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const repoRoot = findRepositoryRoot();
    const siteDir = path.join(repoRoot, "packages/peal-site");
    const docsDir = path.join(repoRoot, "packages/peal-docs");
    const blogDir = path.join(repoRoot, "packages/peal-blog");

    const posthogHost = yield* Config.option(Config.NonEmptyString("PEAL_POSTHOG_HOST"));
    const extras: SurfaceExtras = {
      posthogKey: yield* Config.option(Config.NonEmptyString("PEAL_POSTHOG_KEY")),
      crispWebsiteId: yield* Config.option(Config.NonEmptyString("PEAL_CRISP_WEBSITE_ID")),
      discordUrl: yield* Config.option(Config.NonEmptyString("PEAL_DISCORD_URL")),
    };
    const sitePulseBaseEnv = {
      PEAL_POSTHOG_SITE: settings.siteMeasurement ? "on" : "off",
    };
    const sitePulse = yield* Cloudflare.Worker("SitePulse", {
      name: `peal-${settings.environment}-site-pulse`,
      main: sitePulseEntry,
      compatibility: { date: "2026-12-01" },
      workersDev: false,
      env: Option.isSome(posthogHost)
        ? { ...sitePulseBaseEnv, PEAL_POSTHOG_HOST: posthogHost.value }
        : sitePulseBaseEnv,
    });

    const site = yield* Cloudflare.Website.StaticSite("Site", {
      name: `peal-${settings.environment}-site`,
      cwd: siteDir,
      command: "bunx astro build",
      outdir: "dist",
      workersDev: false,
      compatibility: { date: "2026-12-01" },
      env: {
        SITE_URL: settings.siteUrl,
        SITE_APP_URL: settings.appUrl,
        SITE_DOCS_URL: settings.docsUrl,
        ...siteSurfaceEnv(settings, extras),
      },
      memo: {
        include: ["**/*", "../../packages/peal-ui/src/**", "../../packages/peal-contract/out/**"],
        lockfile: true,
      },
      assets: {
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "404-page",
        headers: siteHeaders,
      },
    });

    const docs = yield* deployDocs(settings, inputs, extras, docsDir);
    const blog = settings.blogOnWorkers
      ? yield* deployBlog(settings, inputs, extras, blogDir)
      : undefined;
    const cli =
      settings.cliHost === undefined
        ? undefined
        : yield* cliHost(settings, settings.cliHost, inputs.zoneId);

    for (const spec of routeSpecsOf(settings)) {
      const script =
        spec.target === "sitePulse"
          ? sitePulse.workerName
          : spec.target === "blog"
            ? blog?.workerName
            : spec.target === "site"
              ? site.workerName
              : spec.target === "docs"
                ? docs.workerName
                : undefined;
      yield* Cloudflare.Workers.WorkerRoute(
        spec.id,
        script === undefined
          ? { zoneId: inputs.zoneId, pattern: spec.pattern }
          : { zoneId: inputs.zoneId, pattern: spec.pattern, script },
      );
    }

    return {
      site: site.workerName,
      docs: docs.workerName,
      blog: blog?.workerName,
      blogDatabaseId: blog?.databaseId,
      cliHost: cli,
      sitePulse: sitePulse.workerName,
      siteUrl: settings.siteUrl,
      docsUrl: settings.docsUrl,
    };
  });
