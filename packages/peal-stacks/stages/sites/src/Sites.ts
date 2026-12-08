import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { findRepositoryRoot } from "peal-stacks-topology";
import { docsStaticHeaders, siteHeaders } from "./Headers.ts";
import type { SiteStageSettings } from "./Settings.ts";

export interface DocsTurnstileKeys {
  readonly siteKey: string;
  readonly secretKey: Redacted.Redacted<string>;
}

export interface SitesInputs {
  readonly zoneId: Input<string>;
  readonly docsTurnstile: Output.Output<DocsTurnstileKeys | undefined> | undefined;
}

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
  readonly target: "sitePulse" | "site" | "docs" | "optOut";
}> => [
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
  ...(settings.blogOnWorkers
    ? []
    : ([
        { id: "BlogRootOptOutRoute", pattern: `${settings.siteHost}/blog`, target: "optOut" },
        { id: "BlogPathsOptOutRoute", pattern: `${settings.siteHost}/blog/*`, target: "optOut" },
        {
          id: "BlogAdminRootOptOutRoute",
          pattern: `${settings.siteHost}/_emdash`,
          target: "optOut",
        },
        {
          id: "BlogAdminPathsOptOutRoute",
          pattern: `${settings.siteHost}/_emdash/*`,
          target: "optOut",
        },
      ] as const)),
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

/**
 * The Sites stack program: deploys `Site` (`peal-site`), `Docs` (`peal-docs`),
 * and `SitePulse` (`/pulse/site/e/`) as Cloudflare Workers with `workersDev: false`
 * and wires them to the zone via `Cloudflare.Workers.WorkerRoute`.
 */
export const sites = (settings: SiteStageSettings, inputs: SitesInputs) =>
  Effect.gen(function* () {
    const repoRoot = findRepositoryRoot();
    const siteDir = join(repoRoot, "packages/peal-site");
    const docsDir = join(repoRoot, "packages/peal-docs");

    const posthogHost = yield* Config.option(Config.NonEmptyString("PEAL_POSTHOG_HOST"));
    const sitePulse = yield* Cloudflare.Worker("SitePulse", {
      name: `peal-${settings.environment}-site-pulse`,
      main: sitePulseEntry,
      compatibility: { date: "2026-12-01" },
      workersDev: false,
      env: {
        PEAL_POSTHOG_SITE: settings.siteMeasurement ? "on" : "off",
        ...(Option.isSome(posthogHost) ? { PEAL_POSTHOG_HOST: posthogHost.value } : {}),
      },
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

    for (const spec of routeSpecsOf(settings)) {
      const script =
        spec.target === "sitePulse"
          ? sitePulse.workerName
          : spec.target === "site"
            ? site.workerName
            : spec.target === "docs"
              ? docs.workerName
              : undefined;
      yield* Cloudflare.Workers.WorkerRoute(spec.id, {
        zoneId: inputs.zoneId,
        pattern: spec.pattern,
        ...(script === undefined ? {} : { script }),
      });
    }

    return {
      site: site.workerName,
      docs: docs.workerName,
      sitePulse: sitePulse.workerName,
      siteUrl: settings.siteUrl,
      docsUrl: settings.docsUrl,
    };
  });
