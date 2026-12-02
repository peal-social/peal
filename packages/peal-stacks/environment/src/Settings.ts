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
  readonly ssh: string;
}

/** The host names of an environment, in the order their records are made. */
export const hostnameKeys = [
  "app",
  "site",
  "docs",
  "ssh",
] as const satisfies ReadonlyArray<keyof Hostnames>;

/**
 * Where the tunnel's connector reaches each service: the server's loopback
 * where Compose runs it (compose.production.yaml, production today), or an
 * App stack's edge network (`edge` below).
 */
export interface Origins {
  readonly server: string;
  readonly web: string;
  readonly site: string;
  readonly docs: string;
  readonly docsServer: string;
  readonly blog: string;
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
  /**
   * Host names on their way out, by the key of their record
   * (`Hostname-<key>`) to their label. A protected record cannot be
   * deleted by the deploy that stops declaring it, so a retired name is
   * declared once more without protection, still pointing at the tunnel
   * with no route behind it, and its entry goes in the next change, whose
   * deploy deletes it.
   */
  readonly retiredHostnames: Readonly<Record<string, string>>;
  /** The environment's host name on the short-link domain. */
  readonly shortLinkHost: string;
  /**
   * Behind Access throughout but for what outside services, browsers and
   * mail clients call (the sandbox), or public but for its admin, the
   * blog's admin and SSH (production).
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
   * SSH on a tunnel of its own, `peal-<environment>-ssh`, whose connector
   * is a container on the host's network that this stack runs
   * (`SshConnector.ts`), so the App stack's deploy, which runs over SSH,
   * never rides the connector it deploys. `none`: no such tunnel (a
   * server reached on port 22). `standby`: the tunnel, its route and its
   * connector exist, the SSH name still points at the main tunnel (whose
   * host connector carries the connector's first deploy). `serving`: the SSH name points at the SSH tunnel, and the main
   * tunnel's routes leave SSH out.
   */
  readonly sshTunnel: "none" | "standby" | "serving";
  /**
   * The backup copy's locked bucket and its key, a paid resource the
   * owner approves.
   */
  readonly backupCopy: boolean;
  /**
   * The command line's install host, a first-level label (`cli` for
   * cli.<domain>), served by a Worker that redirects to the latest
   * release's install scripts (`CliHost.ts`). Unset, the environment has
   * none: the scripts belong to the releases, not to an environment.
   */
  readonly cliHost: string | undefined;
  readonly origins: Origins;
}

/** The host's sshd, as a connector on the host's network reaches it. */
export const hostSsh = "ssh://127.0.0.1:22";

/**
 * The server's loopback, where the Compose stack the Ansible project
 * released listened: production's origins until 2026-12-01, kept for
 * CUTOVER.md's way back within the rollback window.
 */
export const loopback: Origins = {
  server: "http://127.0.0.1:3000",
  web: "http://127.0.0.1:3001",
  site: "http://127.0.0.1:4321",
  docs: "http://127.0.0.1:4322",
  docsServer: "http://127.0.0.1:4323",
  blog: "http://127.0.0.1:4324",
  ssh: hostSsh,
};

/**
 * Where the App stack's connector reaches each service on a server's stage:
 * by its alias on the edge network the connector and that service share
 * (`peal-server/src/Docker/Edge.ts`, which this package cannot import: the
 * stacks import the server, not the reverse; change them in both places).
 * SSH is not carried: the App stack deploys over SSH, which reaches the
 * server directly (the Servers stack's firewall), so the SSH name answers
 * 404.
 */
const edge: Origins = {
  server: "http://api:3000",
  web: "http://web:3001",
  site: "http://site:8080",
  docs: "http://site:8081",
  docsServer: "http://docs:4323",
  blog: "http://blog:4324",
  ssh: "http_status:404",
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
      ssh: "sandbox-ssh",
    },
    // Grafana left the App stack (#623).
    retiredHostnames: { grafana: "sandbox-grafana" },
    shortLinkHost: "sandbox.peal.link",
    behindAccess: true,
    accessTeam: "winter-resonance-b4ec",
    blog: true,
    siteMeasurement: false,
    docsServer: false,
    docsWidget: undefined,
    // The App stack's sandbox stage runs the connector from the token
    // alone, since 2026-11-30: the routes are this stack's.
    tunnelIngress: "remote",
    // The way production reaches its server, tried here first
    // (2026-12-01), and the sandbox's only SSH: port 22 is closed at
    // Hetzner's firewall (the Servers stack's guide).
    sshTunnel: "serving",
    backupCopy: false,
    cliHost: undefined,
    origins: edge,
  },
  production: {
    environment: "production",
    domain: "peal.social",
    hostnames: {
      app: "app",
      site: "@",
      docs: "docs",
      ssh: "ssh",
    },
    // Grafana left the App stack (#623).
    retiredHostnames: { grafana: "grafana" },
    shortLinkHost: "peal.link",
    behindAccess: false,
    accessTeam: "winter-resonance-b4ec",
    blog: true,
    siteMeasurement: true,
    docsServer: true,
    docsWidget: "Peal docs assistant",
    // The App stack's production stage runs the connector from the token
    // alone, since 2026-12-01: the routes are this stack's.
    tunnelIngress: "remote",
    // SSH's own tunnel carries the SSH name since 2026-12-01
    // (packages/peal-stacks/app/CUTOVER.md, "SSH").
    sshTunnel: "serving",
    backupCopy: false,
    cliHost: "cli",
    origins: edge,
  },
};

/** A host name of the environment: `@` is the bare domain. */
export const hostOf = (
  settings: Pick<EnvironmentSettings, "domain">,
  label: string
): string => (label === "@" ? settings.domain : `${label}.${settings.domain}`);

export const isEnvironmentStage = (stage: string): stage is EnvironmentStage =>
  (environmentStages as ReadonlyArray<string>).includes(stage);
