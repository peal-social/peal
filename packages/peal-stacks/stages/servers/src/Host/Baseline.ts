import { adminUser } from "../Settings.ts";

/**
 * What every server of Peal's runs, whoever made it: the settings the
 * sandbox's first boot writes (`first-boot.yaml`, whose files are filled
 * from here) and the configuration the Servers stack applies over SSH to
 * the server it does not create (`Configuration.ts`, production's). One
 * source, so the two servers cannot drift. They are what the Ansible roles
 * `system`, `ssh` and `docker` set.
 */

/** A file a server holds, byte for byte. */
export interface HostFile {
  readonly path: string;
  /** As `stat -c %a` prints it: `644`, `750`, `440`. */
  readonly mode: string;
  readonly owner: string;
  readonly group: string;
  readonly content: string;
  /**
   * Whether the content names the system's release, `@CODENAME@` (noble)
   * and `@DOCKER_SUFFIX@` (`~ubuntu.24.04~noble`), filled where it is
   * written: the release is the installed system's, not Peal's choice.
   */
  readonly perRelease?: boolean;
}

const rootFile = (path: string, mode: string, content: string, perRelease = false): HostFile => ({
  path,
  mode,
  owner: "root",
  group: "root",
  content,
  perRelease,
});

/**
 * sshd's settings, first in its drop-in folder: sshd keeps the first value
 * it reads. Keys only, the administrators' account only. A deploy runs
 * dozens of Docker commands at once, each an SSH session (or a channel of
 * one, through `ControlMaster`): sshd's defaults (10 sessions on a
 * connection, throttling from 10 unauthenticated connections) dropped
 * some, hence `MaxSessions` and `MaxStartups`; one user, keys only, 20 s to
 * sign in and 3 tries bound what the higher limits cost. Local port
 * forwarding reaches the server's loopback alone (the operators' door, the
 * monitor's dashboard); Docker's socket is never forwarded. sshd's
 * penalties are not here but in a file of their own
 * (`sshdPenaltiesConfig`): Ubuntu 24.04's sshd, the sandbox's first boot
 * and its running system, refuses their keyword and would not start.
 */
export const sshdConfig = [
  "# Peal (the Servers stack, src/Host/Baseline.ts). sshd keeps the first value it reads.",
  "PermitRootLogin no",
  "PubkeyAuthentication yes",
  "PasswordAuthentication no",
  "KbdInteractiveAuthentication no",
  "AuthenticationMethods publickey",
  `AllowUsers ${adminUser}`,
  "MaxAuthTries 3",
  "MaxSessions 100",
  "MaxStartups 100:30:200",
  "LoginGraceTime 20",
  "ClientAliveInterval 300",
  "ClientAliveCountMax 2",
  "X11Forwarding no",
  "AllowAgentForwarding no",
  "AllowStreamLocalForwarding no",
  "AllowTcpForwarding local",
  "PermitOpen 127.0.0.1:*",
  "PermitTunnel no",
  "KexAlgorithms -curve25519-*,ecdh-sha2-*,diffie-hellman-*",
  "Ciphers aes256-gcm@openssh.com,chacha20-poly1305@openssh.com",
  "",
].join("\n");

/** Where sshd reads it. */
export const sshdConfigPath = "/etc/ssh/sshd_config.d/000-peal.conf";

/**
 * Where every SSH client comes from: the SSH tunnel's connector, on the
 * host's network, reaches sshd at `ssh://127.0.0.1:22` (the Environment
 * stack's `hostSsh`), so every operator and every deploy arrives from the
 * IPv4 loopback. `::1` is the same machine, should a client on it dial
 * `localhost`. No other address: no Docker bridge reaches port 22.
 */
export const tunnelSources = "127.0.0.1/32,::1/128";

/**
 * sshd's penalties spare the tunnel's own address. Since OpenSSH 9.8
 * (`PerSourcePenalties`, on by default) sshd refuses for a while every
 * connection from an address that opened one without trying to sign in.
 * A deploy opens dozens of Docker sessions at once, and the ones its
 * client cancels or times out close before authentication: on production
 * (OpenSSH 10.2) that penalised 127.0.0.1, which is every client at once,
 * and each repeat lengthened the penalty, so operators and deploys alike
 * got "Connection closed" for half an hour (2026-12-02, six activations
 * in the journal). The exemption covers the loopback alone: penalties stay
 * on for any other source, should port 22 ever open to the world
 * (`ssh: { via: "address" }`). Access's application checks every client
 * in front of the tunnel. Its own file, written only where sshd knows the
 * keyword (`sshdKnowsPenalties`): OpenSSH 9.6, Ubuntu 24.04's and the
 * sandbox's, has no penalties and refuses the line, which is why it is
 * not in `sshdConfig` nor in the sandbox's first boot.
 */
export const sshdPenaltiesConfig = [
  "# Peal (the Servers stack, src/Host/Baseline.ts): the SSH tunnel's connector is never penalised.",
  `PerSourcePenaltyExemptList ${tunnelSources}`,
  "",
].join("\n");

/** Where sshd reads it, after `sshdConfigPath`. */
export const sshdPenaltiesPath = "/etc/ssh/sshd_config.d/001-peal-penalties.conf";

/**
 * Exits 0 when the installed sshd knows the penalties' keywords (OpenSSH
 * 9.8 and later), reading only: an empty configuration with the one
 * option, which an older sshd refuses as a bad option.
 */
export const sshdKnowsPenalties = `sshd -t -f /dev/null -o PerSourcePenaltyExemptList=${tunnelSources} >/dev/null 2>&1`;

/**
 * Security updates every day; the reboot a kernel update asks for is
 * `peal-reboot`'s, at the reboot time, never unattended-upgrades' own,
 * which would hand it to systemd hours ahead with no way to hold it while
 * an md array is degraded.
 */
export const unattendedUpgrades = rootFile(
  "/etc/apt/apt.conf.d/52unattended-upgrades-local",
  "644",
  [
    "// Peal (the Servers stack). Overrides 50unattended-upgrades: the reboot an update asks for is peal-reboot's.",
    'Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";',
    'Unattended-Upgrade::Remove-Unused-Dependencies "true";',
    'Unattended-Upgrade::Automatic-Reboot "false";',
    "",
  ].join("\n"),
);

export const autoUpgrades = rootFile(
  "/etc/apt/apt.conf.d/20auto-upgrades",
  "644",
  [
    'APT::Periodic::Update-Package-Lists "1";',
    'APT::Periodic::Unattended-Upgrade "1";',
    'APT::Periodic::AutocleanInterval "7";',
    "",
  ].join("\n"),
);

/** The time a kernel update's reboot happens, UTC. */
export const rebootTime = "03:30";

/**
 * Reboots when an update asked for it, unless an md array is degraded: a
 * mirror running on one disk is not rebooted, as it may not come back
 * (the reboot stays pending, and the next night's run tries again). A
 * cloud server has no md array, and reboots.
 */
export const pealReboot = rootFile(
  "/usr/local/sbin/peal-reboot",
  "750",
  [
    "#!/bin/sh",
    "# Peal (the Servers stack). Reboots when an update asked for it, unless an md",
    "# array is degraded: the reboot then stays pending until the array is whole.",
    "set -eu",
    "[ -e /var/run/reboot-required ] || exit 0",
    "for degraded in /sys/block/md*/md/degraded; do",
    '  [ -r "$degraded" ] || continue',
    '  if [ "$(cat "$degraded")" != 0 ]; then',
    '    array="${degraded%/md/degraded}"',
    '    echo "peal-reboot: a reboot is pending, held while ${array##*/} is degraded"',
    "    exit 0",
    "  fi",
    "done",
    'echo "peal-reboot: rebooting, as an update asked"',
    "exec /usr/bin/systemctl reboot",
    "",
  ].join("\n"),
);

export const pealRebootService = rootFile(
  "/etc/systemd/system/peal-reboot.service",
  "644",
  [
    "[Unit]",
    "Description=Reboot if an update asked for it, unless a RAID array is degraded",
    "[Service]",
    "Type=oneshot",
    "ExecStart=/usr/local/sbin/peal-reboot",
    "",
  ].join("\n"),
);

export const pealRebootTimer = rootFile(
  "/etc/systemd/system/peal-reboot.timer",
  "644",
  [
    "[Unit]",
    `Description=Reboot at ${rebootTime} UTC if an update asked for it`,
    "[Timer]",
    `OnCalendar=*-*-* ${rebootTime}:00 UTC`,
    "Persistent=false",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
);

export const journaldSize = rootFile(
  "/etc/systemd/journald.conf.d/50-size.conf",
  "644",
  ["[Journal]", "SystemMaxUse=500M", ""].join("\n"),
);

export const swappiness = rootFile("/etc/sysctl.d/60-swap.conf", "644", "vm.swappiness = 10\n");

/** Docker Engine and its plugins, at these versions, held there by an apt pin; the suffix names the system's release. */
export const dockerPackages = {
  "containerd.io": "2.4.2-3",
  "docker-buildx-plugin": "0.38.1-1",
  "docker-ce": "5:29.9.3-1",
  "docker-ce-cli": "5:29.9.3-1",
  // docker-ce recommends it, so apt installs it: pinned with the engine.
  "docker-ce-rootless-extras": "5:29.9.3-1",
  "docker-compose-plugin": "5.7.0-1",
} as const satisfies Readonly<Record<string, string>>;

/** The packages to install, each at its pinned version (`name=version@DOCKER_SUFFIX@`). */
export const dockerPackageSpecs = (suffix = "@DOCKER_SUFFIX@"): ReadonlyArray<string> =>
  Object.entries(dockerPackages).map(([name, version]) => `${name}=${version}${suffix}`);

/** Docker's apt key, pinned by its SHA-256 (checked 2026-11-20 against the key the servers held). */
export const dockerSigningKey = {
  url: "https://download.docker.com/linux/ubuntu/gpg",
  sha256: "1500c1f56fa9e26b9b8f42452a553675796ade0807cdce11975eb98170b3a570",
  path: "/etc/apt/keyrings/docker.asc",
} as const;

export const dockerPins = rootFile(
  "/etc/apt/preferences.d/docker",
  "644",
  [
    "# Peal (the Servers stack): Docker's packages stay at these versions.",
    ...Object.entries(dockerPackages).flatMap(([name, version]) => [
      "",
      `Package: ${name}`,
      `Pin: version ${version}@DOCKER_SUFFIX@`,
      "Pin-Priority: 1001",
    ]),
    "",
  ].join("\n"),
  true,
);

export const dockerSources = rootFile(
  "/etc/apt/sources.list.d/docker.sources",
  "644",
  [
    "Types: deb",
    "URIs: https://download.docker.com/linux/ubuntu",
    "Suites: @CODENAME@",
    "Components: stable",
    `Signed-By: ${dockerSigningKey.path}`,
    "",
  ].join("\n"),
  true,
);

/**
 * The engine's settings: its containers' logs local and rotated. No
 * `live-restore`: Docker refuses it in swarm mode, which the App stack
 * runs (`docker swarm init` fails on an engine that has it).
 */
export const dockerDaemon = rootFile(
  "/etc/docker/daemon.json",
  "644",
  `${JSON.stringify({ "log-driver": "local", "log-opts": { "max-file": "3", "max-size": "10m" } }, undefined, 2)}\n`,
);

/** The files both servers hold, whatever made them: the first boot writes them, the configuration keeps them. */
export const sharedFiles: ReadonlyArray<HostFile> = [
  rootFile(sshdConfigPath, "644", sshdConfig),
  unattendedUpgrades,
  autoUpgrades,
  pealReboot,
  pealRebootService,
  pealRebootTimer,
  journaldSize,
  swappiness,
  dockerPins,
  dockerDaemon,
];

/** A file's content for a release: `noble` and Ubuntu 24.04 for the first boot's image. */
export const forRelease = (
  file: HostFile,
  release: { readonly version: string; readonly codename: string },
): string =>
  file.perRelease === true
    ? file.content
        .replaceAll("@DOCKER_SUFFIX@", `~ubuntu.${release.version}~${release.codename}`)
        .replaceAll("@CODENAME@", release.codename)
    : file.content;
