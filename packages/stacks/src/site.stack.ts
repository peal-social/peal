import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";
import { pealCloudState } from "./eu-config.ts";

const siteRootDir = decodeURIComponent(new URL("../../site", import.meta.url).pathname);

/**
 * Unified Astro 7 marketing, docs, platform specs, and changelog site deployed
 * as static assets on Cloudflare Workers with stage-per-worktree custom domain routing.
 */
export const siteStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;
  const isProd = stage === "prod";
  const domain = isProd ? "peal.social" : `${stage}.peal.social`;
  const siteUrl = `https://${domain}`;

  const site = yield* Cloudflare.Website.Astro("Site", {
    assets: {
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page",
    },
    astro: {
      output: "static",
      site: siteUrl,
      trailingSlash: "never",
    },
    domain,
    prerenderEnvironment: "node",
    rootDir: siteRootDir,
    sessionKVBindingName: false,
    workersDev: false,
  });

  return {
    domain,
    siteUrl,
    stage,
    workerUrl: site.url,
  };
});

export const SiteStack = Alchemy.Stack(
  "PealSite",
  {
    providers: Cloudflare.providers(),
    state: pealCloudState(),
  },
  siteStackProgram,
);

export default SiteStack;
