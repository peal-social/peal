import { adminUser, environments } from "peal-stacks-topology";
import type { FirstBootRevision } from "./Hetzner/FirstBoot.ts";

/** The two servers, each a stage of the Servers stack. */
export const serverStages = ["sandbox", "production"] as const;
export type ServerStage = (typeof serverStages)[number];

export const isServerStage = (stage: string): stage is ServerStage =>
  (serverStages as ReadonlyArray<string>).includes(stage);

/** The account every administrator signs in as, on both servers. */
export { adminUser };

/**
 * How SSH, and with it a deploy's Docker context, reaches a server:
 * straight to its public address (port 22 open, keys only), or through
 * the Environment stack's SSH tunnel behind Cloudflare Access, at a host
 * name the operator's `~/.ssh/config` proxies with `cloudflared access
 * ssh` (no inbound port).
 */
export type SshRoute =
  | { readonly via: "address" }
  | { readonly via: "access"; readonly hostname: string };

/**
 * How the Servers stack configures a server it does not create, over SSH
 * (`src/Host/`), beside what every server holds (`src/Host/Baseline.ts`).
 */
export interface HostSettings {
  /** The system's host name, and its line in `/etc/hosts`. */
  readonly hostname: string;
  /** The swap file, made of `swapSizeMb` when missing; a file the installer made is kept as it is. */
  readonly swapFile: string;
  readonly swapSizeMb: number;
  /** Units the system's image runs for nothing, masked and stopped (`.service`, `.socket`, `.timer`, `.path`). */
  readonly maskedUnits: ReadonlyArray<string>;
  /** Accounts the system's image or installer made, removed with their sudo rule once `ops` signs in. */
  readonly imageUsers: ReadonlyArray<string>;
  /**
   * `deny-incoming`: ufw refusing every incoming connection, on a server
   * with no firewall in front of it, where SSH comes through a tunnel and
   * nothing else comes in. `hosting`: the hosting company's firewall in
   * front of the server filters (the sandbox's, this stack's), and ufw is
   * left as it is.
   */
  readonly firewall: "deny-incoming" | "hosting";
  /** The md arrays' and the disks' health, posted to the collector every 15 minutes (`peal-disk-health`). */
  readonly diskHealth: boolean;
  /**
   * What the Ansible roles left on the server: `kept` until the App stack
   * serves and the rollback window has closed, then `removed` (their units,
   * scripts, `cloudflared`'s package and folder, the old Compose project's
   * containers and `/srv/peal`; never a volume): `app/CUTOVER.md`.
   */
  readonly ansibleLeftovers: "kept" | "removed";
}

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
  /**
   * The project the server is in, which the API needs to list servers and
   * where the administrators' keys are registered. Not a secret: an id.
   */
  readonly projectId: string;
  /** The tags this stack puts on the server, beside any a person added. */
  readonly tags: ReadonlyArray<string>;
  /**
   * The host name its address answers a reverse lookup with, or none to
   * leave the reverse as it is. Its forward record (an A record, unproxied)
   * must exist first: the hosting company checks it.
   */
  readonly reverse: string | undefined;
  /**
   * How SSH reaches it. The Dedibox API has no firewall and no setting for
   * a running server's SSH: the host's sshd and ufw decide, which `host`
   * configures.
   */
  readonly ssh: SshRoute;
  /** What the stack keeps on the system itself, over SSH: the configuration that replaced the Ansible roles. */
  readonly host: HostSettings;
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
  /** How SSH reaches it. */
  readonly ssh: SshRoute;
  /**
   * What the stack keeps on the running system over SSH, from the baseline
   * its first boot wrote: the configuration production gets, so a change
   * reaches the server without a rebuild.
   */
  readonly host: HostSettings;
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
    // No SSH: it comes only through its own tunnel behind Access (`ssh`
    // below); port 22 closed on 2026-12-01. When the tunnel or its
    // connector is down, the way in is Hetzner's console or rescue system
    // (AGENTS.md, "Its running system, and SSH").
    inbound: [
      // The uptime monitor's Caddy (peal-stacks-uptime): the status page and
      // the heartbeats, outside Cloudflare, certificates by TLS-ALPN.
      { protocol: "tcp", port: "443", description: "HTTPS: the status page and the heartbeats" },
    ],
    labels: { peal: "sandbox" },
    // Rebuilt and adopted with this script on 2026-11-30.
    firstBoot: "2026-11-30",
    // SSH's own tunnel behind Access, as production (2026-12-01), the only
    // way SSH reaches it: port 22 is closed at Hetzner's firewall above.
    ssh: { via: "access", hostname: environments.sandbox.hosts.ssh },
    host: {
      hostname: "peal-sandbox",
      // The first boot made it (first-boot.yaml).
      swapFile: "/swapfile",
      swapSizeMb: 2048,
      // Production's list: a unit the cloud image does not have passes as it is.
      maskedUnits: [
        "named.service",
        "ModemManager.service",
        "udisks2.service",
        "multipathd.service",
        "multipathd.socket",
        "fwupd.service",
        "fwupd-refresh.timer",
        "apport.service",
        "apport-autoreport.path",
        "apport-forward.socket",
      ],
      // Hetzner's image signs in as root, which the first boot turned off: no other account to remove.
      imageUsers: [],
      // Hetzner's firewall (above) filters in front of the server.
      firewall: "hosting",
      // No md array and no SMART on a cloud disk: the gauges say so, through the same way in as production's.
      diskHealth: true,
      // Never released by Ansible: nothing of it to find.
      ansibleLeftovers: "removed",
    },
  },
  production: {
    hosting: "dedibox",
    hostname: "peal-production",
    zone: "fr-par-1",
    // The Organization's default project, whose id is the Organization's.
    projectId: "6347965f-f902-425b-890a-b1d6ed2680d8",
    tags: ["peal", "peal-production"],
    reverse: undefined,
    // No inbound port: SSH rides a tunnel of its own behind Access's `ssh`
    // application, whose connector is a container on the host's network,
    // the Environment stack's (app/CUTOVER.md, "SSH").
    ssh: { via: "access", hostname: environments.production.hosts.ssh },
    host: {
      hostname: "peal-production",
      // Ubuntu's installer made it; 8 GiB, as the Ansible inventory said.
      swapFile: "/swap.img",
      swapSizeMb: 8192,
      // What the Dedibox's Ubuntu image runs for nothing (the Ansible inventory's list).
      maskedUnits: [
        "named.service",
        "ModemManager.service",
        "udisks2.service",
        "multipathd.service",
        "multipathd.socket",
        "fwupd.service",
        "fwupd-refresh.timer",
        "apport.service",
        "apport-autoreport.path",
        "apport-forward.socket",
      ],
      // The installer's account, which the Ansible `ssh` role removed already.
      imageUsers: ["install"],
      firewall: "deny-incoming",
      diskHealth: true,
      // Removed without a rollback window (the owner, 2026-12-02).
      ansibleLeftovers: "removed",
    },
  },
};
