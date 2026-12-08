import { fileURLToPath } from "node:url";

/** Public domains and Cloudflare Zero Trust team owned by Peal. */
export const domains = {
  main: "peal.social",
  link: "peal.link",
  accessTeam: "winter-resonance-b4ec",
} as const;

/** The account every administrator signs in as, on both servers. */
export const adminUser = "ops" as const;

/** Resolves a zone-relative label (`@` for the bare domain) to its FQDN. */
export const hostOf = (domain: string, label: string): string =>
  label === "@" ? domain : `${label}.${domain}`;

/** Uptime monitor and public status page labels and FQDNs. */
export const uptimeHosts = {
  monitorLabel: "uptime",
  statusLabel: "status",
  monitor: hostOf(domains.main, "uptime"),
  status: hostOf(domains.main, "status"),
} as const;

export const environmentNames = ["sandbox", "production"] as const;
export type EnvironmentName = (typeof environmentNames)[number];

export interface EnvironmentHostLabels {
  readonly app: string;
  readonly site: string;
  readonly docs: string;
  readonly ssh: string;
  readonly cli: string | undefined;
}

export interface EnvironmentTopology {
  readonly name: EnvironmentName;
  readonly domain: string;
  readonly linkDomain: string;
  readonly accessTeam: string;
  readonly behindAccess: boolean;
  readonly labels: EnvironmentHostLabels;
  readonly hosts: {
    readonly app: string;
    readonly site: string;
    readonly docs: string;
    readonly ssh: string;
    readonly cli: string | undefined;
    readonly shortLinks: string;
  };
  readonly urls: {
    readonly app: string;
    readonly site: string;
    readonly docs: string;
    readonly cli: string | undefined;
    readonly shortLinkBase: string;
  };
}

const buildEnvironment = (
  name: EnvironmentName,
  behindAccess: boolean,
  labels: EnvironmentHostLabels,
  shortLinks: string,
): EnvironmentTopology => {
  const app = hostOf(domains.main, labels.app);
  const site = hostOf(domains.main, labels.site);
  const docs = hostOf(domains.main, labels.docs);
  const ssh = hostOf(domains.main, labels.ssh);
  const cli = labels.cli === undefined ? undefined : hostOf(domains.main, labels.cli);

  return {
    name,
    domain: domains.main,
    linkDomain: domains.link,
    accessTeam: domains.accessTeam,
    behindAccess,
    labels,
    hosts: { app, site, docs, ssh, cli, shortLinks },
    urls: {
      app: `https://${app}`,
      site: `https://${site}`,
      docs: `https://${docs}`,
      cli: cli === undefined ? undefined : `https://${cli}`,
      shortLinkBase: `https://${shortLinks}/`,
    },
  };
};

/** Single source of truth for Peal's sandbox and production hostnames and URLs. */
export const environments: Readonly<Record<EnvironmentName, EnvironmentTopology>> = {
  sandbox: buildEnvironment(
    "sandbox",
    true,
    {
      app: "sandbox",
      site: "sandbox-site",
      docs: "sandbox-docs",
      ssh: "sandbox-ssh",
      cli: undefined,
    },
    `sandbox.${domains.link}`,
  ),
  production: buildEnvironment(
    "production",
    false,
    {
      app: "app",
      site: "@",
      docs: "docs",
      ssh: "ssh",
      cli: "cli",
    },
    domains.link,
  ),
};

/**
 * Absolute path to the monorepo root (with a trailing `/`), computed once in
 * `peal-stacks-topology` so no other stack hardcodes its own directory depth.
 */
export const repositoryRoot: string = fileURLToPath(new URL("../../../../../", import.meta.url));

/** Returns the monorepo root path (with a trailing `/`). */
export const findRepositoryRoot = (): string => repositoryRoot;
