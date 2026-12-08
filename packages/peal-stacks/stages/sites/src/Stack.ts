import * as Alchemy from "alchemy";
import type { SiteStage } from "./Settings.ts";

export interface SitesOutputs {
  readonly site: string;
  readonly docs: string;
  readonly sitePulse: string;
  readonly siteUrl: string;
  readonly docsUrl: string;
}

/**
 * The Sites stack, one stage per environment (`sandbox`, `production`):
 * Peal's public web properties on Cloudflare Workers — the marketing site,
 * the docs (static on sandbox, SSR + AI assistant on production), and the
 * `/pulse/site/e/` edge PostHog relay.
 */
export class Sites extends Alchemy.Stack<Sites, SitesOutputs, SiteStage>()("Sites") {}
