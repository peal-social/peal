import { adminUser, type HostSettings } from "../Settings.ts";
import {
  autoUpgrades,
  dockerDaemon,
  dockerPackageSpecs,
  dockerPins,
  dockerSigningKey,
  dockerSources,
  type HostFile,
  journaldSize,
  pealReboot,
  pealRebootService,
  pealRebootTimer,
  sshdConfig,
  sshdConfigPath,
  sshdKnowsPenalties,
  sshdPenaltiesConfig,
  sshdPenaltiesPath,
  swappiness,
  unattendedUpgrades,
} from "./Baseline.ts";
import {
  containerHealthScript,
  containerHealthService,
  containerHealthTimer,
} from "./ContainerHealth.ts";
import { diskHealthScript, diskHealthService, diskHealthTimer } from "./DiskHealth.ts";
import {
  absentStep,
  fileStep,
  maskedStep,
  packagesStep,
  quoted,
  type Step,
  unitStep,
} from "./Step.ts";

const rootFile = (path: string, mode: string, content: string): HostFile => ({
  path,
  mode,
  owner: "root",
  group: "root",
  content,
});

/** The packages every server runs, beside Docker's. */
const basePackages = ["unattended-upgrades", "ca-certificates", "curl", "chrony"];

/** What may differ for a step that the operator's key list makes: Docker's signing key, a test's own. */
export interface StepOptions {
  readonly signingKey?: { readonly url: string; readonly sha256: string };
}

/** The reload after a change to sshd's files: the whole configuration checked first; the open sessions are kept. */
const sshdReload = "sshd -t && systemctl try-reload-or-restart ssh.service";

/**
 * sshd's penalties spare the SSH tunnel's address (`sshdPenaltiesConfig`),
 * where the installed sshd has penalties; where it has none (OpenSSH before
 * 9.8, Ubuntu 24.04's), the file is absent, or sshd would refuse to start.
 * An upgrade of sshd that brings them is met by the next deploy.
 */
const sshdPenaltiesStep = (): Step => {
  const file = fileStep("sshd-penalties", rootFile(sshdPenaltiesPath, "644", sshdPenaltiesConfig), {
    validate: "install -d -m 755 /run/sshd && sshd -t -f {}",
    after: sshdReload,
  });
  const path = quoted(sshdPenaltiesPath);
  return {
    name: file.name,
    check: `if ${sshdKnowsPenalties}; then ${file.check}; else [ ! -e ${path} ]; fi`,
    apply: `if ${sshdKnowsPenalties}; then ${file.apply}; else rm -f ${path} && ${sshdReload}; fi`,
  };
};

/**
 * Everything a server Peal does not create holds, in the order it is
 * made: what the Ansible roles `system`, `ssh`, `docker`, `firewall` and
 * `peal_disks` did, from the same baseline as the sandbox's first boot.
 * The engine's restart comes last and detached: the deploy's own SSH
 * session rides the SSH tunnel's connector, a container on that engine.
 */
export const hostSteps = (
  host: HostSettings,
  keys: ReadonlyArray<string>,
  options: StepOptions = {},
): ReadonlyArray<Step> => {
  const key = options.signingKey ?? dockerSigningKey;
  const home = `/home/${adminUser}`;
  const packages = [
    ...basePackages,
    ...(host.firewall === "deny-incoming" ? ["ufw"] : []),
    ...(host.diskHealth ? ["smartmontools"] : []),
  ];
  const pinnedVersions = dockerPackageSpecs("$docker_suffix").map((spec) => {
    const [name, version] = spec.split("=");
    return `[ "$(dpkg-query -W -f='\${Version}' ${quoted(name ?? "")} 2>/dev/null)" = "${version ?? ""}" ]`;
  });
  const cloudInit = fileStep(
    "cloud-init-hosts",
    rootFile(
      "/etc/cloud/cloud.cfg.d/zz-peal.cfg",
      "644",
      "# Peal (the Servers stack): the hosts file and the host name are the system's.\nmanage_etc_hosts: false\npreserve_hostname: true\n",
    ),
  );
  const daemon = fileStep("docker-engine", dockerDaemon);
  const installDocker = `apt-get update -q && apt-get install -y -q --allow-downgrades ${dockerPackageSpecs("$docker_suffix").join(" ")}`;

  return [
    {
      name: "hostname",
      check: `[ "$(hostname)" = ${quoted(host.hostname)} ] && grep -qx ${quoted(`127.0.1.1 ${host.hostname}`)} /etc/hosts`,
      // The hosts file is written in place, never renamed over: it may be a mount.
      apply: [
        `hostnamectl set-hostname ${quoted(host.hostname)}`,
        `{ grep -v '^127\\.0\\.1\\.1[[:space:]]' /etc/hosts || true; echo ${quoted(`127.0.1.1 ${host.hostname}`)}; } > /etc/hosts.peal-new`,
        "cat /etc/hosts.peal-new > /etc/hosts",
        "rm -f /etc/hosts.peal-new",
      ].join(" && "),
    },
    // Where cloud-init manages the hosts file, it would write it again at
    // each boot with the hosting company's name: a settings file read
    // after the image's turns that off. A system without cloud-init passes.
    { ...cloudInit, check: `[ ! -d /etc/cloud/cloud.cfg.d ] || { ${cloudInit.check}; }` },
    {
      name: "timezone",
      check: '[ "$(readlink -f /etc/localtime)" = /usr/share/zoneinfo/Etc/UTC ]',
      apply: "timedatectl set-timezone Etc/UTC",
    },
    packagesStep("packages", packages),
    unitStep("chrony", "chrony.service"),
    ...host.maskedUnits.map(maskedStep),
    fileStep("unattended-upgrades", unattendedUpgrades),
    fileStep("auto-upgrades", autoUpgrades),
    fileStep("journald-size", journaldSize, { after: "systemctl restart systemd-journald" }),
    {
      name: "swap",
      check: [
        `[ -e ${quoted(host.swapFile)} ]`,
        `swapon --show=NAME --noheadings | grep -qx ${quoted(host.swapFile)}`,
        // Any blank after the name: the Dedibox installer writes a tab (production, 2026-12-01).
        `grep -qE ${quoted(`^${host.swapFile}[[:space:]]`)} /etc/fstab`,
      ].join(" && "),
      // Made under another name and renamed once it is a swap area, so a run cut short leaves none half made.
      apply: [
        `{ [ -e ${quoted(host.swapFile)} ] || { umask 077; rm -f ${quoted(`${host.swapFile}.new`)}; fallocate -l ${host.swapSizeMb}M ${quoted(`${host.swapFile}.new`)}; mkswap ${quoted(`${host.swapFile}.new`)}; mv ${quoted(`${host.swapFile}.new`)} ${quoted(host.swapFile)}; }; }`,
        `{ swapon --show=NAME --noheadings | grep -qx ${quoted(host.swapFile)} || swapon ${quoted(host.swapFile)}; }`,
        `{ grep -qE ${quoted(`^${host.swapFile}[[:space:]]`)} /etc/fstab || echo ${quoted(`${host.swapFile} none swap sw 0 0`)} >> /etc/fstab; }`,
      ].join(" && "),
    },
    fileStep("swappiness", swappiness, { after: "sysctl --quiet --system" }),
    fileStep("reboot-script", pealReboot),
    fileStep("reboot-service", pealRebootService, { after: "systemctl daemon-reload" }),
    fileStep("reboot-timer", pealRebootTimer, { after: "systemctl daemon-reload" }),
    unitStep("reboot-timer-on", "peal-reboot.timer"),
    fileStep("container-health-script", containerHealthScript),
    fileStep("container-health-service", containerHealthService, {
      after: "systemctl daemon-reload",
    }),
    fileStep("container-health-timer", containerHealthTimer, {
      after: "systemctl daemon-reload",
    }),
    unitStep("container-health-timer-on", "peal-container-health.timer"),
    ...(host.diskHealth
      ? [
          fileStep("disk-health-script", diskHealthScript),
          fileStep("disk-health-service", diskHealthService, { after: "systemctl daemon-reload" }),
          fileStep("disk-health-timer", diskHealthTimer, { after: "systemctl daemon-reload" }),
          unitStep("disk-health-timer-on", "peal-disk-health.timer"),
        ]
      : []),
    {
      name: "docker-key",
      check: `echo ${quoted(`${key.sha256}  ${dockerSigningKey.path}`)} | sha256sum -c --status -`,
      apply: [
        "install -d -m 755 /etc/apt/keyrings",
        `curl -fsSL ${quoted(key.url)} -o ${quoted(`${dockerSigningKey.path}.peal-new`)}`,
        `echo ${quoted(`${key.sha256}  ${dockerSigningKey.path}.peal-new`)} | sha256sum -c --status -`,
        `chmod 644 ${quoted(`${dockerSigningKey.path}.peal-new`)}`,
        `mv -f ${quoted(`${dockerSigningKey.path}.peal-new`)} ${quoted(dockerSigningKey.path)}`,
      ].join(" && "),
    },
    fileStep("docker-sources", dockerSources),
    fileStep("docker-pins", dockerPins),
    // A server without Docker gets it at once: nothing runs on it to cut.
    // Upgrading a running engine is the last step's, detached.
    {
      name: "docker-installed",
      check: "command -v dockerd >/dev/null",
      apply: `${installDocker} && systemctl enable --now docker.service`,
    },
    {
      name: "admin-user",
      check: [
        `id ${adminUser} >/dev/null 2>&1`,
        `id -nG ${adminUser} | tr ' ' '\\n' | grep -qx sudo`,
        `id -nG ${adminUser} | tr ' ' '\\n' | grep -qx docker`,
        `[ "$(passwd -S ${adminUser} | cut -d ' ' -f 2)" = L ]`,
      ].join(" && "),
      apply: [
        `{ id ${adminUser} >/dev/null 2>&1 || useradd --create-home --shell /bin/bash ${adminUser}; }`,
        `usermod -aG sudo,docker ${adminUser}`,
        `passwd -l ${adminUser} >/dev/null`,
      ].join(" && "),
    },
    // Exclusive: a key removed from PEAL_ADMIN_SSH_PUBLIC_KEYS is revoked.
    fileStep(
      "admin-keys",
      {
        path: `${home}/.ssh/authorized_keys`,
        mode: "600",
        owner: adminUser,
        group: adminUser,
        content: `${keys.join("\n")}\n`,
      },
      {
        validate: `chown ${adminUser}:${adminUser} ${quoted(`${home}/.ssh`)} && chmod 700 ${quoted(`${home}/.ssh`)} && grep -q . {}`,
      },
    ),
    fileStep(
      "admin-sudo",
      rootFile("/etc/sudoers.d/10-admin", "440", `${adminUser} ALL=(ALL) NOPASSWD:ALL\n`),
      { validate: "visudo -cqf {}" },
    ),
    ...host.imageUsers.map((user): Step => ({
      name: `image-user-${user}`,
      check: `! id ${quoted(user)} >/dev/null 2>&1 && ! grep -qs ${quoted(`^${user}[[:space:]]`)} /etc/sudoers.d/90-cloud-init-users`,
      // Never the account this run signed in as.
      apply: [
        `[ "\${SUDO_USER:-}" != ${quoted(user)} ]`,
        `{ ! id ${quoted(user)} >/dev/null 2>&1 || userdel --force --remove ${quoted(user)} 2>/dev/null || ! id ${quoted(user)} >/dev/null 2>&1; }`,
        `{ [ ! -e /etc/sudoers.d/90-cloud-init-users ] || sed -i ${quoted(`/^${user}[[:space:]]/d`)} /etc/sudoers.d/90-cloud-init-users; }`,
      ].join(" && "),
    })),
    // Validated alone, then whole; a reload keeps the open sessions, this one included.
    fileStep("sshd", rootFile(sshdConfigPath, "644", sshdConfig), {
      validate: "install -d -m 755 /run/sshd && sshd -t -f {}",
      after: sshdReload,
    }),
    sshdPenaltiesStep(),
    ...(host.firewall === "deny-incoming"
      ? [
          {
            name: "firewall",
            check: [
              "ufw status verbose | grep -qx 'Status: active'",
              "ufw status verbose | grep -q '^Default: deny (incoming), allow (outgoing)'",
              "! ufw status | grep -q '^22/tcp'",
            ].join(" && "),
            apply: [
              "ufw default deny incoming >/dev/null",
              "ufw default allow outgoing >/dev/null",
              "{ ufw --force delete limit 22/tcp >/dev/null 2>&1 || true; }",
              "ufw --force enable >/dev/null",
            ].join(" && "),
          } satisfies Step,
        ]
      : []),
    ...(host.ansibleLeftovers === "removed" ? leftoverSteps : []),
    // The engine at its pinned versions with the baseline's settings, as it
    // runs: a restart, which stops every container on it (the SSH tunnel's
    // connector with them, until they start again), scheduled once this
    // run has returned.
    {
      name: daemon.name,
      check: [
        daemon.check,
        ...pinnedVersions,
        "systemctl is-enabled --quiet docker.service",
        `[ "$(docker info --format '{{.LoggingDriver}} {{.LiveRestoreEnabled}}')" = 'local false' ]`,
      ].join(" && "),
      apply: [
        daemon.apply,
        installDocker,
        "systemctl enable docker.service",
        "systemctl restart docker.service",
      ].join(" && "),
      detached: true,
    },
  ];
};

/**
 * What the Ansible roles left once the App stack serves and the rollback
 * window has closed (`ansibleLeftovers: "removed"`): the main tunnel's
 * host connector, the backups' timers and scripts, the Compose wrapper,
 * the old stack's containers and its folder. Never a volume: the old
 * Compose stack's (its database's, its Grafana's) go by hand, once the
 * owner says so.
 */
const leftoverSteps: ReadonlyArray<Step> = [
  absentStep(
    "ansible-cloudflared",
    [
      "/etc/systemd/system/cloudflared.service",
      "/etc/cloudflared",
      "/var/cache/cloudflared",
      "/usr/bin/cloudflared",
    ],
    "systemctl disable --now cloudflared.service >/dev/null 2>&1 || true; apt-get purge -y -q cloudflared >/dev/null 2>&1 || true; userdel cloudflared >/dev/null 2>&1 || true",
  ),
  absentStep(
    "ansible-backups",
    [
      "/etc/systemd/system/peal-backup@.service",
      "/etc/systemd/system/peal-backup-full.timer",
      "/etc/systemd/system/peal-backup-diff.timer",
      "/etc/systemd/system/peal-backup-copy.service",
      "/etc/systemd/system/peal-backup-copy.timer",
      "/etc/tmpfiles.d/peal-backup.conf",
      "/usr/local/sbin/peal-backup",
      "/usr/local/sbin/peal-backup-copy",
    ],
    'for unit in peal-backup-full.timer peal-backup-diff.timer peal-backup-copy.timer; do systemctl disable --now "$unit" >/dev/null 2>&1 || true; done; groupdel peal-backup-lock >/dev/null 2>&1 || true',
  ),
  {
    name: "ansible-stack",
    check:
      '[ -z "$(docker ps -aq --filter label=com.docker.compose.project=peal)" ] && [ ! -e /usr/local/bin/peal-compose ] && [ ! -e /srv/peal ]',
    apply:
      "docker ps -aq --filter label=com.docker.compose.project=peal | xargs -r docker rm -f >/dev/null && rm -rf /usr/local/bin/peal-compose /srv/peal",
  },
];
