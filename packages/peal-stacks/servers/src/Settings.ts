import type { FirstBootRevision } from "./Hetzner/FirstBoot.ts";

/** The two servers, each a stage of the Servers stack. */
export const serverStages = ["sandbox", "production"] as const;
export type ServerStage = (typeof serverStages)[number];

export const isServerStage = (stage: string): stage is ServerStage =>
  (serverStages as ReadonlyArray<string>).includes(stage);

/**
 * A dedicated server at Scaleway's Dedibox offer, ordered and installed by
 * hand: the stack looks it up and sets what the API changes without a
 * reinstall. All of it is public: the address and the id are read from the
 * company's API, never written here.
 */
export interface DediboxSettings {
  readonly hosting: "dedibox";
  /** The server's host name at the hosting company, which finds it. */
  readonly hostname: string;
  /** The hosting company's zone the server is in. */
  readonly zone: string;
  /** The tags this stack puts on the server, beside any a person added. */
  readonly tags: ReadonlyArray<string>;
  /**
   * The host name its address answers a reverse lookup with, or none to
   * leave the reverse as it is. Its forward record (an A record, unproxied)
   * must exist first: the hosting company checks it.
   */
  readonly reverse: string | undefined;
}

/** An inbound port the server's firewall lets in from anywhere. */
export interface InboundPort {
  readonly protocol: "tcp" | "udp";
  readonly port: string;
  readonly description: string;
}

/**
 * A Hetzner Cloud server the stack declares whole: the server with its
 * first boot (`src/Hetzner/first-boot.yaml`), the administrators' SSH key
 * and its firewall. `serverType`, `image` and `location` are fixed at
 * creation: changing one, or the first-boot script, replaces the server,
 * which `deleteProtection` refuses until it is lifted (AGENTS.md).
 */
export interface HetznerSettings {
  readonly hosting: "hetzner";
  /** The server's name in the project, which finds it. */
  readonly name: string;
  readonly serverType: string;
  readonly image: string;
  readonly location: string;
  /** The ports open to the world: SSH (keys only) and the uptime monitor's HTTPS. */
  readonly inbound: ReadonlyArray<InboundPort>;
  /** The labels this stack puts on the server. */
  readonly labels: Readonly<Record<string, string>>;
  /**
   * The first-boot script the running server was built with
   * (`src/Hetzner/FirstBoot.ts`): it keeps sending that one, so a change
   * to `first-boot.yaml` plans no replacement. `next` builds it again.
   */
  readonly firstBoot: FirstBootRevision;
}

export type ServerSettings = DediboxSettings | HetznerSettings;

/** Each server's settings, by stage. */
export const serverSettings: Readonly<Record<ServerStage, ServerSettings>> = {
  sandbox: {
    hosting: "hetzner",
    name: "peal-sandbox",
    serverType: "cx23",
    image: "ubuntu-24.04",
    location: "nbg1",
    inbound: [
      // The App stack deploys over SSH, and the tunnel's connector it runs
      // cannot carry the first deploy: SSH stays open, keys only.
      { protocol: "tcp", port: "22", description: "SSH, keys only" },
      // The uptime monitor's Caddy (peal-stacks-uptime): the status page and
      // the heartbeats, outside Cloudflare, certificates by TLS-ALPN.
      { protocol: "tcp", port: "443", description: "HTTPS: the status page and the heartbeats" },
    ],
    labels: { peal: "sandbox" },
    // Rebuilt and adopted with this script on 2026-11-30.
    firstBoot: "2026-11-30",
  },
  production: {
    hosting: "dedibox",
    hostname: "peal-production",
    zone: "fr-par-1",
    tags: ["peal", "peal-production"],
    reverse: undefined,
  },
};
