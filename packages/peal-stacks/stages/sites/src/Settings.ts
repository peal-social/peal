import { domains, type EnvironmentName, environments } from "peal-stacks-topology";

/** The two environments, each a stage of the Sites stack. */
export const siteStages = [
  "sandbox",
  "production",
] as const satisfies ReadonlyArray<EnvironmentName>;
export type SiteStage = (typeof siteStages)[number];

export const isSiteStage = (stage: string): stage is SiteStage =>
  (siteStages as ReadonlyArray<string>).includes(stage);

export interface SiteStageSettings {
  readonly environment: SiteStage;
  readonly domain: string;
  readonly appUrl: string;
  readonly siteHost: string;
  readonly siteUrl: string;
  readonly docsHost: string;
  readonly docsUrl: string;
  readonly cliHost: string | undefined;
  readonly mailFrom: string;
  readonly behindAccess: boolean;
  /** Whether the docs Worker runs the SSR assistant (Anthropic + Turnstile + rate limit). */
  readonly docsAssistant: boolean;
  /** Whether `/pulse/site/e/` forwards to PostHog (`PEAL_POSTHOG_SITE=on`). */
  readonly siteMeasurement: boolean;
  /**
   * Whether the blog runs as a Cloudflare Worker (`peal-blog`). While `false`,
   * `/blog*` and `/_emdash*` are opted out of the site Worker route so traffic
   * falls through to the existing Cloudflare Tunnel origin without downtime.
   */
  readonly blogOnWorkers: boolean;
  /** Workers Rate Limiting namespace ID for the docs assistant (unique in the account). */
  readonly docsRateLimitNamespaceId: number;
}

const buildStageSettings = (
  environment: SiteStage,
  flags: Pick<
    SiteStageSettings,
    "mailFrom" | "docsAssistant" | "siteMeasurement" | "blogOnWorkers" | "docsRateLimitNamespaceId"
  >,
): SiteStageSettings => {
  const topology = environments[environment];
  return {
    environment,
    domain: domains.main,
    appUrl: topology.urls.app,
    siteHost: topology.hosts.site,
    siteUrl: topology.urls.site,
    docsHost: topology.hosts.docs,
    docsUrl: topology.urls.docs,
    cliHost: topology.hosts.cli,
    behindAccess: topology.behindAccess,
    ...flags,
  };
};

export const siteSettings: Readonly<Record<SiteStage, SiteStageSettings>> = {
  sandbox: buildStageSettings("sandbox", {
    mailFrom: "Peal Sandbox <notifications@peal.social>",
    docsAssistant: false,
    siteMeasurement: false,
    blogOnWorkers: true,
    docsRateLimitNamespaceId: 1002,
  }),
  production: buildStageSettings("production", {
    mailFrom: "Peal <notifications@peal.social>",
    docsAssistant: true,
    siteMeasurement: true,
    blogOnWorkers: true,
    docsRateLimitNamespaceId: 1001,
  }),
};
