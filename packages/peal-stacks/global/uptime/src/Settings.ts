import { environments, uptimeHosts } from "peal-stacks-topology";

/**
 * What the uptime monitor checks and how. All of it is public: no
 * secret, no address.
 */

/** A host name of an environment that a check reaches. */
export type HostKey = "app" | "site" | "docs" | "shortLinks";

/** One check of each environment: what a request answers, and how fast. */
export interface Check {
  readonly name: string;
  /** The status page's title for it. */
  readonly title: string;
  readonly host: HostKey;
  readonly path: string;
  readonly status: number;
  /** The `code` the answer's JSON body must hold, when the status alone tells nothing. */
  readonly bodyCode?: string;
  readonly maxMs: number;
}

/** An environment the monitor watches from outside, through Cloudflare as people reach it. */
export interface WatchedEnvironment {
  /** Lowercase letters and digits: it names a group and its secrets (`<NAME>_…`). */
  readonly name: string;
  readonly hostnames: Readonly<Record<HostKey, string>>;
  /** Its own alerting sends a heartbeat, with the token this stack generates. */
  readonly heartbeat: boolean;
  /** The public status page shows its customer-facing checks. */
  readonly public: boolean;
  /** Behind Cloudflare Access: each check carries the Environment stack's uptime service token. */
  readonly access: boolean;
}

export interface UptimeSettings {
  /** The monitor's own name: the heartbeats, its certificate. An A and AAAA record, not proxied. */
  readonly hostname: string;
  /** The public status page's name, a CNAME to `hostname`, not proxied. */
  readonly statusHostname: string;
  readonly environments: ReadonlyArray<WatchedEnvironment>;
  readonly checks: ReadonlyArray<Check>;
  readonly checkInterval: string;
  /** Each name's certificate, checked hourly, must stay valid this long. */
  readonly certificateHours: number;
  /** A public resolver outside Cloudflare, which serves the zone. */
  readonly dnsResolver: string;
  readonly dnsInterval: string;
  /** A heartbeat this long without news alerts. */
  readonly heartbeatInterval: string;
  readonly failureThreshold: number;
  readonly successThreshold: number;
  readonly dnsFailureThreshold: number;
  readonly certificateFailureThreshold: number;
  /** The private dashboard, on the server's loopback, for an SSH port forward. */
  readonly dashboardPort: number;
}

export const uptimeSettings: UptimeSettings = {
  hostname: uptimeHosts.monitor,
  statusHostname: uptimeHosts.status,
  environments: [
    {
      name: "production",
      hostnames: {
        app: environments.production.hosts.app,
        site: environments.production.hosts.site,
        docs: environments.production.hosts.docs,
        shortLinks: environments.production.hosts.shortLinks,
      },
      // Its Grafana sent one until the App stack left Grafana for Axiom
      // (2026-12-02), whose dead man's switch, the Telemetry stack's
      // `silent` monitor, watches the stage's records instead.
      heartbeat: false,
      public: true,
      access: environments.production.behindAccess,
    },
    {
      name: "sandbox",
      hostnames: {
        app: environments.sandbox.hosts.app,
        site: environments.sandbox.hosts.site,
        docs: environments.sandbox.hosts.docs,
        shortLinks: environments.sandbox.hosts.shortLinks,
      },
      heartbeat: false,
      public: false,
      access: environments.sandbox.behindAccess,
    },
  ],
  checks: [
    { name: "site", title: "Website", host: "site", path: "/", status: 200, maxMs: 1000 },
    { name: "docs", title: "Docs", host: "docs", path: "/", status: 200, maxMs: 1000 },
    { name: "web app", title: "Web app", host: "app", path: "/login", status: 200, maxMs: 2000 },
    // Readiness: the server answers and its database too.
    { name: "api", title: "API", host: "app", path: "/api/ready", status: 204, maxMs: 1000 },
    // A code no link has goes through the edge's rewrite to /api/l/<code>
    // and the tunnel, and the server answers its own 404, whose error code
    // nothing before it gives. It counts no visit.
    {
      name: "short links",
      title: "Short links",
      host: "shortLinks",
      path: "/0000000",
      status: 404,
      bodyCode: "not_found",
      maxMs: 1000,
    },
  ],
  checkInterval: "1m",
  certificateHours: 336,
  dnsResolver: "9.9.9.9",
  dnsInterval: "5m",
  heartbeatInterval: "15m",
  failureThreshold: 5,
  successThreshold: 2,
  dnsFailureThreshold: 3,
  certificateFailureThreshold: 3,
  dashboardPort: 18080,
};

/**
 * The alerting credentials, by name, each a secret setting read at deploy.
 * Telegram's pair turns alerting on; an environment with a chat of its own
 * alerts there with `<NAME>_TELEGRAM_*`; a Slack webhook, when set, gets
 * the same alerts. Without Telegram's pair, the monitor checks and shows,
 * and alerts no one.
 */
export const alertingSettings = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "SANDBOX_TELEGRAM_BOT_TOKEN",
  "SANDBOX_TELEGRAM_CHAT_ID",
  "SLACK_ALERTS_WEBHOOK_URL",
  "SLACK_SANDBOX_ALERTS_WEBHOOK_URL",
] as const;
export type AlertingSetting = (typeof alertingSettings)[number];
