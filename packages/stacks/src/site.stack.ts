import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";

/**
 * Unified Astro 7 marketing, docs, platform specs, and changelog site deployed
 * as static assets on Cloudflare Workers with stage-per-worktree preview isolation.
 */
export const SiteStack = Alchemy.Stack(
  "PealSite",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stage = yield* Stage;
    const isProd = stage === "prod";
    const siteUrl = isProd ? "https://peal.social" : `https://${stage}.peal.social`;

    const site = yield* Cloudflare.Website.Astro("Site", {
      astro: {
        output: "static",
        site: siteUrl,
      },
      rootDir: "../site",
      sessionKVBindingName: false,
    });

    return {
      siteUrl,
      stage,
      workerUrl: site.url,
    };
  }),
);
