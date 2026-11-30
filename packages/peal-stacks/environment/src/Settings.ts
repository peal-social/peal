/** The two environments, each a stage of the Environment stack. */
export const environmentStages = ["sandbox", "production"] as const;
export type EnvironmentStage = (typeof environmentStages)[number];

/**
 * An environment's host names on the main domain: a first-level label
 * (`docs` for docs.<domain>), as Cloudflare's free certificate covers the
 * zone and its first-level subdomains alone, or `@` for the bare domain.
 */
export interface Hostnames {
  readonly app: string;
  readonly site: string;
  readonly docs: string;
  readonly grafana: string;
  readonly ssh: string;
}

/** The host names of an environment, in the order their records are made. */
export const hostnameKeys = [
  "app",
  "site",
  "docs",
  "grafana",
  "ssh",
] as const satisfies ReadonlyArray<keyof Hostnames>;

/**
 * Where the tunnel's connector reaches each service. Every service listens
 * on the server's loopback (compose.production.yaml); the App stack moves
 * them, and these with them.
 */
export interface Origins {
  readonly server: string;
  readonly web: string;
  readonly site: string;
  readonly docs: string;
  readonly docsServer: string;
  readonly blog: string;
  readonly grafana: string;
  readonly ssh: string;
}

/**
 * Everything one environment's stage makes differently from the other.
 * All of it is public: nothing secret, and no account id, belongs here.
 */
export interface EnvironmentSettings {
  readonly environment: EnvironmentStage;
  /** The main zone's name; its id comes from the Account stack. */
  readonly domain: string;
  readonly hostnames: Hostnames;
  /** The environment's host name on the short-link domain. */
  readonly shortLinkHost: string;
  /**
   * Behind Access throughout but for what outside services, browsers and
   * mail clients call (the sandbox), or public but for its admin, the
   * blog's admin, Grafana and SSH (production).
   */
  readonly behindAccess: boolean;
  /** The Zero Trust team (<team>.cloudflareaccess.com). */
  readonly accessTeam: string;
  /** The blog runs on the site's host name (packages/peal-blog). */
  readonly blog: boolean;
  /** The site, the docs and the blog send their measurement to the web app's relay. */
  readonly siteMeasurement: boolean;
  /** The docs are served by the docs server (the assistant), not the static image. */
  readonly docsServer: boolean;
  /**
   * The docs assistant's Turnstile widget, by its name at Cloudflare, on the
   * docs' host name. Unset, the environment has none.
   */
  readonly docsWidget: string | undefined;
  /**
   * Where cloudflared reads its routes: `local`, the configuration file the
   * Ansible project writes, or `remote`, the tunnel's configuration at
   * Cloudflare that this stack declares. `remote` is the target; `local`
   * keeps the stack from writing the routes until the server's connector
   * runs from the token alone (the adoption runbook).
   */
  readonly tunnelIngress: "local" | "remote";
  /**
   * The backup copy's locked bucket and its key, a paid resource the
   * owner approves.
   */
  readonly backupCopy: boolean;
  readonly origins: Origins;
}

const loopback: Origins = {
  server: "http://127.0.0.1:3000",
  web: "http://127.0.0.1:3001",
  site: "http://127.0.0.1:4321",
  docs: "http://127.0.0.1:4322",
  docsServer: "http://127.0.0.1:4323",
  blog: "http://127.0.0.1:4324",
  grafana: "http://127.0.0.1:13000",
  ssh: "ssh://127.0.0.1:22",
};

/** Each stage's settings: what the Pulumi stacks' files and the Ansible inventory said. */
export const environmentSettings: Readonly<
  Record<EnvironmentStage, EnvironmentSettings>
> = {
  sandbox: {
    environment: "sandbox",
    domain: "peal.social",
    hostnames: {
      app: "sandbox",
      site: "sandbox-site",
      docs: "sandbox-docs",
      grafana: "sandbox-grafana",
      ssh: "sandbox-ssh",
    },
    shortLinkHost: "sandbox.peal.link",
    behindAccess: true,
    accessTeam: "winter-resonance-b4ec",
    blog: true,
    siteMeasurement: false,
    docsServer: false,
    docsWidget: undefined,
    tunnelIngress: "local",
    backupCopy: false,
    origins: loopback,
  },
  production: {
    environment: "production",
    domain: "peal.social",
    hostnames: {
      app: "app",
      site: "@",
      docs: "docs",
      grafana: "grafana",
      ssh: "ssh",
    },
    shortLinkHost: "peal.link",
    behindAccess: false,
    accessTeam: "winter-resonance-b4ec",
    blog: true,
    siteMeasurement: true,
    docsServer: true,
    docsWidget: "Peal docs assistant",
    tunnelIngress: "local",
    backupCopy: false,
    origins: loopback,
  },
};

/** A host name of the environment: `@` is the bare domain. */
export const hostOf = (
  settings: Pick<EnvironmentSettings, "domain">,
  label: string
): string => (label === "@" ? settings.domain : `${label}.${settings.domain}`);

export const isEnvironmentStage = (stage: string): stage is EnvironmentStage =>
  (environmentStages as ReadonlyArray<string>).includes(stage);
