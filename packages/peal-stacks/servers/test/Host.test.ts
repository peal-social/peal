import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, assert, beforeAll, describe, expect, it } from "@effect/vitest";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import {
  writeFileEntry,
  filledFirstBoot,
  firstBootFile,
  type FirstBootRevision,
} from "../src/Hetzner/FirstBoot.ts";
import {
  sharedFiles,
  sshdConfig,
  sshdPenaltiesConfig,
  sshdPenaltiesPath,
} from "../src/Host/Baseline.ts";
import { containerHealthScript } from "../src/Host/ContainerHealth.ts";
import { diskHealthScript } from "../src/Host/DiskHealth.ts";
import { runOnHost } from "../src/Host/Remote.ts";
import { hostScript, statusesOf } from "../src/Host/Script.ts";
import { hostSteps } from "../src/Host/Steps.ts";
import { servers } from "../src/Servers.ts";
import { type HostSettings, serverSettings } from "../src/Settings.ts";
import type { ServersOutputs } from "../src/Stack.ts";
import { hostShims } from "./HostShims.ts";
import { recordStack } from "./Recording.ts";

/** The first boot as the stack builds it, read synchronously for the tests. */
const firstBoot = (keys: ReadonlyArray<string>, revision: FirstBootRevision = "next") =>
  filledFirstBoot(readFileSync(firstBootFile(revision), "utf8"), keys);

/** A synthetic administrator's key, of an OpenSSH key's shape but no real one. */
const syntheticKey = "ssh-ed25519 AAAAsyntheticTestKeyNotARealKey000000000000000000 synthetic@test";

const production = serverSettings.production;
if (production.hosting !== "dedibox") throw new Error("production is a Dedibox");
const host: HostSettings = production.host;

describe("production's configuration, as the stack declares it", () => {
  it.effect("is applied over SSH through the SSH tunnel's host name, never the address", () =>
    Effect.gen(function* () {
      // SAFETY: the program resolves to ServersOutputs once applied; its providers are the recording collection.
      const program = servers(production) as unknown as Effect.Effect<
        ServersOutputs,
        unknown,
        never
      >;
      const { recorded } = yield* recordStack(
        program.pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown({ PEAL_ADMIN_SSH_PUBLIC_KEYS: syntheticKey }),
          ),
        ),
        { stack: "Servers", stage: "production" },
      );
      const configuration = recorded.find(
        (resource) => resource.type === "Peal.Host.Configuration",
      );
      assert.strictEqual(configuration?.id, "Host");
      const props = configuration?.props as {
        readonly steps: ReadonlyArray<{ readonly name: string }>;
        readonly target: unknown;
      };
      // Kept redacted, as it may name an address; production's is the tunnel's host name.
      assert.isTrue(Redacted.isRedacted(props.target));
      assert.strictEqual(
        Redacted.value(props.target as Redacted.Redacted<string>),
        "ssh://ops@ssh.peal.social",
      );
      assert.deepStrictEqual(
        props.steps.map((step) => step.name),
        hostSteps(host, [syntheticKey]).map((step) => step.name),
      );
    }),
  );
});

describe("the steps of a server Peal does not create", () => {
  const steps = hostSteps(host, [syntheticKey]);

  it("restart the engine last, and only once the run has returned: the SSH tunnel's connector runs on it", () => {
    assert.strictEqual(steps.at(-1)?.name, "docker-engine");
    assert.deepStrictEqual(
      steps.filter((step) => step.detached === true).map((step) => step.name),
      ["docker-engine"],
    );
    assert.notInclude(
      steps
        .slice(0, -1)
        .map((step) => step.apply)
        .join("\n"),
      "restart docker",
    );
  });

  it("put the administrators in Docker's group, which the deploys' contexts use, and refuse the engine live-restore", () => {
    const admin = steps.find((step) => step.name === "admin-user");
    assert.include(admin?.apply ?? "", "usermod -aG sudo,docker ops");
    assert.include(steps.at(-1)?.check ?? "", "'local false'");
  });

  it("give sshd the deploy's limits, the same text the sandbox's next first boot writes", () => {
    assert.include(sshdConfig, "MaxSessions 100\n");
    assert.include(sshdConfig, "MaxStartups 100:30:200\n");
    assert.include(sshdConfig, "KexAlgorithms -curve25519-*,ecdh-sha2-*,diffie-hellman-*\n");
    assert.include(sshdConfig, "Ciphers aes256-gcm@openssh.com,chacha20-poly1305@openssh.com\n");
    const sshd = steps.find((step) => step.name === "sshd");
    assert.include(sshd?.check ?? "", Buffer.from(sshdConfig, "utf8").toString("base64"));
  });

  it("spare the SSH tunnel's own address from sshd's penalties, where sshd has them, and never in the first boot", () => {
    // Every client arrives from the loopback through the connector: one
    // penalty there locked every operator and deploy out (2026-12-02).
    assert.strictEqual(
      sshdPenaltiesConfig.split("\n")[1],
      "PerSourcePenaltyExemptList 127.0.0.1/32,::1/128",
    );
    assert.notInclude(sshdConfig, "PerSource");
    const penalties = steps.find((step) => step.name === "sshd-penalties");
    assert.include(
      penalties?.check ?? "",
      "sshd -t -f /dev/null -o PerSourcePenaltyExemptList=127.0.0.1/32,::1/128",
    );
    assert.include(
      penalties?.check ?? "",
      Buffer.from(sshdPenaltiesConfig, "utf8").toString("base64"),
    );
    assert.include(penalties?.apply ?? "", "systemctl try-reload-or-restart ssh.service");
    // After the main file, which sshd reads first.
    assert.isAbove(
      steps.findIndex((step) => step.name === "sshd-penalties"),
      steps.findIndex((step) => step.name === "sshd"),
    );
    // Ubuntu 24.04's sshd (9.6), the first boot's, refuses the keyword and would not start.
    assert.notInclude(firstBoot([syntheticKey], "next"), "PerSource");
    assert.notInclude(
      sharedFiles.map((file) => file.path),
      sshdPenaltiesPath,
    );
  });

  it("hold every file the sandbox's first boot writes, byte for byte: the two servers cannot drift", () => {
    const next = firstBoot([syntheticKey], "next");
    const checks = steps.map((step) => step.check).join("\n");
    for (const file of sharedFiles) {
      assert.include(next, writeFileEntry(file), file.path);
      assert.include(checks, Buffer.from(file.content, "utf8").toString("base64"), file.path);
    }
    assert.notMatch(next, /^\{\{[A-Z_]+\}\}$/mu);
    assert.notInclude(next, "--allow-downgrades {{");
    assert.include(next, "docker-ce=5:29.9.3-1~ubuntu.24.04~noble");
  });

  it("refuse every incoming connection, report the disks, and mask the image's idle units", () => {
    assert.isDefined(steps.find((step) => step.name === "firewall"));
    assert.isDefined(steps.find((step) => step.name === "disk-health-timer-on"));
    assert.isDefined(steps.find((step) => step.name === "container-health-timer-on"));
    assert.strictEqual(
      steps.filter((step) => step.name.startsWith("masked-")).length,
      host.maskedUnits.length,
    );
  });

  it("find the collector's container by its service's name: `service ls --quiet` cuts the id its tasks' label holds whole", () => {
    // On the sandbox (2026-12-01) the id lookup found no container, and the
    // report fell back to the old stack's port, which is not there.
    const script = diskHealthScript.content;
    assert.include(
      script,
      "docker service ls --format '{{.Name}}' --filter label=alchemy::stack=App --filter label=alchemy::id=Collector",
    );
    assert.include(script, '--filter "label=com.docker.swarm.service.name=$service"');
    assert.notInclude(script, "com.docker.swarm.service.id");
  });

  it("leave what the Ansible roles made while it is kept, and remove it on production, never a volume", () => {
    const kept = hostSteps({ ...host, ansibleLeftovers: "kept" }, [syntheticKey]);
    assert.isUndefined(kept.find((step) => step.name.startsWith("ansible-")));
    // The owner kept no rollback window (2026-12-02).
    assert.strictEqual(host.ansibleLeftovers, "removed");
    const removed = steps;
    const leftovers = removed.filter((step) => step.name.startsWith("ansible-"));
    assert.deepStrictEqual(
      leftovers.map((step) => step.name),
      ["ansible-cloudflared", "ansible-backups", "ansible-stack"],
    );
    assert.notInclude(leftovers.map((step) => step.apply).join("\n"), "volume");
    assert.strictEqual(removed.at(-1)?.name, "docker-engine");
  });

  it("make a script the shell reads whole, and refuse two steps of one name", () => {
    const script = hostScript(steps);
    assert.isTrue(script.startsWith("peal_host() {\n  exec </dev/null\n"));
    assert.isTrue(script.endsWith('peal_host "$@"\n'));
    expect(spawnSync("/bin/sh", ["-n"], { input: script }).status).toBe(0);
    assert.throws(() => hostScript([...steps, steps[0]!]), /Two steps are named "hostname"/u);
  });

  it("read each step's status from the run, and nothing else", () => {
    assert.deepStrictEqual(
      statusesOf(
        "noise\npeal-host ok sshd\npeal-host changed swap\npeal-host maybe x\npeal-host scheduled docker-engine\n",
      ),
      [
        { status: "ok", step: "sshd" },
        { status: "changed", step: "swap" },
        { status: "scheduled", step: "docker-engine" },
      ],
    );
  });
});

// The script itself, run twice on an Ubuntu 24.04 system (a container,
// with stand-ins for systemd, apt, the network, sshd, ufw and swap): the
// first run makes the server, the second changes nothing, and a file
// changed by hand shows as drift until the next run puts it back.
const image =
  "ubuntu:24.04@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b";
const hasDocker = spawnSync("docker", ["info"], { stdio: "ignore", timeout: 20_000 }).status === 0;

describe.skipIf(!hasDocker)("the configuration, run on an Ubuntu 24.04 system", () => {
  const container = `peal-host-test-${randomBytes(6).toString("hex")}`;
  const folder = mkdtempSync(join(tmpdir(), "peal-host-"));
  const ssh = join(folder, "ssh");
  const docker = (...args: ReadonlyArray<string>) =>
    execFileSync("docker", args, { encoding: "utf8", timeout: 120_000 });
  const signingKey = {
    url: "https://keys.example.test/docker.asc",
    sha256: createHash("sha256").update("synthetic docker signing key\n").digest("hex"),
  };
  const steps = hostSteps(host, [syntheticKey, "ssh-ed25519 AAAAsyntheticSecondKey other@test"], {
    signingKey,
  });
  const target = Redacted.make("ssh://ops@host.example.test");
  const run = (mode: "check" | "apply") =>
    Effect.runPromise(runOnHost(target, steps, mode, ssh).pipe(Effect.provide(PlatformServices)));
  const statusOf = async (mode: "check" | "apply") =>
    Object.fromEntries((await run(mode)).statuses.map(({ status, step }) => [step, status]));

  beforeAll(() => {
    docker("run", "--detach", "--name", container, image, "sleep", "1800");
    for (const [name, text] of Object.entries(hostShims)) {
      writeFileSync(join(folder, name), text);
      chmodSync(join(folder, name), 0o755);
    }
    docker("exec", container, "mkdir", "-p", "/opt/shims", "/var/lib/fake/units", "/home");
    for (const name of Object.keys(hostShims))
      docker("cp", join(folder, name), `${container}:/opt/shims/${name}`);
    // What the Dedibox's installer left: one of the units to mask, its own account, an old SSH rule.
    docker(
      "exec",
      container,
      "sh",
      "-c",
      "touch /var/lib/fake/units/multipathd.service && useradd --create-home install && mkdir -p /var/lib/fake/ufw && touch /var/lib/fake/ufw/rule22",
    );
    // The stand-in `ssh`: the command the configuration sends, run as it would be on the server.
    writeFileSync(
      ssh,
      [
        "#!/bin/sh",
        "for a; do last=$a; done",
        `exec docker exec -i -e PATH=/opt/shims:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin ${container} sh -c "$last"`,
        "",
      ].join("\n"),
    );
    chmodSync(ssh, 0o755);
  }, 180_000);

  afterAll(() => {
    spawnSync("docker", ["rm", "--force", container], { stdio: "ignore", timeout: 60_000 });
    rmSync(folder, { recursive: true, force: true });
  });

  it("configures the server, stays idempotent, leaves ops ready, detects drift, and toggles sshd penalties", async () => {
    const first = await statusOf("apply");
    expect(Object.keys(first)).toEqual(steps.map((step) => step.name));
    expect(first["admin-user"]).toBe("changed");
    expect(first["sshd"]).toBe("changed");
    expect(first["firewall"]).toBe("changed");
    expect(first["image-user-install"]).toBe("changed");
    expect(first["masked-multipathd-service"]).toBe("changed");
    // Not on the system: passes as it is.
    expect(first["masked-named-service"]).toBe("ok");
    expect(first["docker-engine"]).toBe("scheduled");
    expect(Object.values(first)).not.toContain("failed");

    // Second run changes nothing.
    const second = await statusOf("apply");
    expect(Object.entries(second).filter(([, status]) => status !== "ok")).toEqual([]);

    // The administrators' account is ready for deploys.
    expect(docker("exec", container, "id", "-nG", "ops").trim().split(" ").toSorted()).toEqual([
      "docker",
      "ops",
      "sudo",
    ]);
    expect(docker("exec", container, "cat", "/home/ops/.ssh/authorized_keys")).toBe(
      `${syntheticKey}\nssh-ed25519 AAAAsyntheticSecondKey other@test\n`,
    );
    expect(
      docker(
        "exec",
        container,
        "stat",
        "-c",
        "%a %U",
        "/home/ops/.ssh",
        "/home/ops/.ssh/authorized_keys",
      )
        .trim()
        .split("\n"),
    ).toEqual(["700 ops", "600 ops"]);
    expect(
      spawnSync("docker", ["exec", container, "id", "install"], { stdio: "ignore" }).status,
    ).not.toBe(0);

    // Drift detection reads without changing, and apply restores the file.
    docker(
      "exec",
      container,
      "sh",
      "-c",
      "echo 'MaxSessions 10' >> /etc/ssh/sshd_config.d/000-peal.conf",
    );
    const drift = await statusOf("check");
    expect(Object.entries(drift).filter(([, status]) => status !== "ok")).toEqual([
      ["sshd", "drift"],
    ]);
    expect(
      docker("exec", container, "tail", "-n", "1", "/etc/ssh/sshd_config.d/000-peal.conf").trim(),
    ).toBe("MaxSessions 10");
    const fixed = await statusOf("apply");
    expect(Object.entries(fixed).filter(([, status]) => status !== "ok")).toEqual([
      ["sshd", "changed"],
    ]);
    expect(docker("exec", container, "cat", "/etc/ssh/sshd_config.d/000-peal.conf")).toBe(
      sshdConfig,
    );

    // Penalties exemption is written where sshd supports it, removed where not, and restored on upgrade.
    expect(docker("exec", container, "cat", sshdPenaltiesPath)).toBe(sshdPenaltiesConfig);
    docker("exec", container, "touch", "/var/lib/fake/sshd-without-penalties");
    const older = await statusOf("check");
    expect(Object.entries(older).filter(([, status]) => status !== "ok")).toEqual([
      ["sshd-penalties", "drift"],
    ]);
    const removed = await statusOf("apply");
    expect(Object.entries(removed).filter(([, status]) => status !== "ok")).toEqual([
      ["sshd-penalties", "changed"],
    ]);
    expect(
      spawnSync("docker", ["exec", container, "test", "-e", sshdPenaltiesPath]).status,
    ).not.toBe(0);
    docker("exec", container, "rm", "/var/lib/fake/sshd-without-penalties");
    const upgraded = await statusOf("apply");
    expect(Object.entries(upgraded).filter(([, status]) => status !== "ok")).toEqual([
      ["sshd-penalties", "changed"],
    ]);
    expect(docker("exec", container, "cat", sshdPenaltiesPath)).toBe(sshdPenaltiesConfig);
  }, 180_000);
});

describe("containerHealthScript", () => {
  it("parses cleanly under /bin/sh and counts only recent kernel OOM kills, not ExitCode 137 deploy kills", () => {
    const check = spawnSync("/bin/sh", ["-n"], {
      input: containerHealthScript.content,
      encoding: "utf8",
    });
    assert.strictEqual(check.status, 0, check.stderr);
    assert.include(containerHealthScript.content, "{{.State.OOMKilled}} {{.State.FinishedAt}}");
    assert.notInclude(containerHealthScript.content, " 137$");
  });
});
