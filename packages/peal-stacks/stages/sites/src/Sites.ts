import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { makeRandom } from "alchemy";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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

const deployDocs = (settings: SiteStageSettings, inputs: SitesInputs, docsDir: string) =>
  Effect.gen(function* () {
    const memo = {
      include: [
        "**/*",
        "../../packages/peal-ui/src/**",
        "../../packages/peal-contract/out/**",
        "../../packages/peal-domain/publishing/src/**",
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
        main: join(docsDir, "dist/server/peal-worker.mjs"),
        workersDev: false,
        compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
        env: {
          DOCS_DEPLOY_TARGET: "cloudflare",
          DOCS_ASSISTANT_MODEL: model,
          DOCS_SITE_URL: settings.docsUrl,
          DOCS_APP_URL: settings.appUrl,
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

const deployBlog = (settings: SiteStageSettings, inputs: SitesInputs, blogDir: string) =>
  Effect.gen(function* () {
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
      main: join(blogDir, "dist/server/peal-worker.mjs"),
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
    const repoRoot = findRepositoryRoot();
    const siteDir = join(repoRoot, "packages/peal-site");
    const docsDir = join(repoRoot, "packages/peal-docs");
    const blogDir = join(repoRoot, "packages/peal-blog");

    const posthogHost = yield* Config.option(Config.NonEmptyString("PEAL_POSTHOG_HOST"));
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

    const docs = yield* deployDocs(settings, inputs, docsDir);
    const blog = settings.blogOnWorkers ? yield* deployBlog(settings, inputs, blogDir) : undefined;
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
