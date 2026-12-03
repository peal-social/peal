import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { attributesOf } from "../src/Dedibox/Server.ts";
import { desiredTags } from "../src/Dedibox/ServerTags.ts";
import { keyBodyOf, keyLabelOf, matchingKey } from "../src/Dedibox/SshKey.ts";
import {
  publicKeysOf,
  filledFirstBoot,
  firstBootFile,
  type FirstBootRevision,
} from "../src/Hetzner/FirstBoot.ts";
import { servers } from "../src/Servers.ts";
import { type ServerSettings, serverSettings } from "../src/Settings.ts";
import type { ServersOutputs } from "../src/Stack.ts";
import { recordStack } from "./Recording.ts";

/** The first boot as the stack builds it, read synchronously for the tests. */
const firstBoot = (keys: ReadonlyArray<string>, revision: FirstBootRevision = "next") =>
  filledFirstBoot(readFileSync(firstBootFile(revision), "utf8"), keys);

/** A synthetic administrator's key, of an OpenSSH key's shape but no real one. */
const syntheticKey = "ssh-ed25519 AAAAsyntheticTestKeyNotARealKey000000000000000000 synthetic@test";

/**
 * Records a stage's program. The two kinds of server answer the same
 * outputs, one through a lookup's `Output`s and one through declared
 * resources', which the engine resolves alike: read back as the handle's.
 */
const record = (settings: ServerSettings, stage: string) => {
  // SAFETY: both programs resolve to ServersOutputs once applied; their
  // providers are the recording collection.
  const program = servers(settings) as unknown as Effect.Effect<ServersOutputs, unknown, never>;
  return recordStack(
    program.pipe(
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({ PEAL_ADMIN_SSH_PUBLIC_KEYS: syntheticKey }),
      ),
    ),
    { stack: "Servers", stage },
  );
};

describe("the sandbox's Hetzner server", () => {
  it.effect(
    "declares the administrators' key, a firewall, the server with its first boot, protected, and its system's configuration",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record(serverSettings.sandbox, "sandbox");
        assert.deepStrictEqual(recorded.map(({ type, id }) => `${type}/${id}`).toSorted(), [
          "Hetzner.Firewall/Firewall",
          "Hetzner.Server/Server",
          "Hetzner.SshKey/AdminKey",
          "Peal.Host.Configuration/Host",
        ]);
        const server = recorded.find((resource) => resource.type === "Hetzner.Server")
          ?.props as Record<string, unknown>;
        assert.strictEqual(server["name"], "peal-sandbox");
        assert.strictEqual(server["serverType"], "cx23");
        assert.strictEqual(server["image"], "ubuntu-24.04");
        assert.strictEqual(server["location"], "nbg1");
        assert.strictEqual(server["bootstrap"], false);
        assert.strictEqual(server["deleteProtection"], true);
        assert.include(String(server["userData"]), `      - "${syntheticKey}"`);
      }),
  );

  it.effect("lets in HTTPS and ping, and nothing else: SSH comes only through its tunnel", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(serverSettings.sandbox, "sandbox");
      const firewall = recorded.find((resource) => resource.type === "Hetzner.Firewall")?.props as {
        readonly rules: ReadonlyArray<{
          readonly direction: string;
          readonly protocol: string;
          readonly port?: string;
        }>;
      };
      assert.deepStrictEqual(
        firewall.rules.map((rule) =>
          `${rule.direction} ${rule.protocol} ${rule.port ?? ""}`.trim(),
        ),
        ["in tcp 443", "in icmp"],
      );
    }),
  );

  it.effect("gives the App stack its address, kept redacted, and amd64", () =>
    Effect.gen(function* () {
      const { output } = yield* record(serverSettings.sandbox, "sandbox");
      assert.isTrue(Redacted.isRedacted(output.address));
      assert.strictEqual(Redacted.value(output.address), "192.0.2.20");
      assert.strictEqual(output.architecture, "amd64");
    }),
  );

  it.effect(
    "is reached over SSH through SSH's own tunnel, as production, its configuration too",
    () =>
      Effect.gen(function* () {
        const { output, recorded } = yield* record(serverSettings.sandbox, "sandbox");
        assert.strictEqual(Redacted.value(output.sshTarget), "ssh://ops@sandbox-ssh.peal.social");
        const host = recorded.find((resource) => resource.type === "Peal.Host.Configuration")
          ?.props as {
          readonly target: Redacted.Redacted<string>;
          readonly steps: ReadonlyArray<{ readonly name: string }>;
        };
        assert.strictEqual(Redacted.value(host.target), "ssh://ops@sandbox-ssh.peal.social");
        // Hetzner's firewall filters in front of it: ufw is left alone, and no Ansible ever ran there.
        const names = host.steps.map((step) => step.name);
        assert.notInclude(names, "firewall");
        assert.includeMembers(names, [
          "sshd",
          "admin-keys",
          "disk-health-timer-on",
          "ansible-stack",
        ]);
        assert.strictEqual(names.at(-1), "docker-engine");
      }),
  );

  it.effect("names its address when SSH goes straight to it, once port 22 is opened again", () =>
    Effect.gen(function* () {
      const settings = { ...serverSettings.sandbox, ssh: { via: "address" } } as ServerSettings;
      const { output } = yield* record(settings, "sandbox");
      assert.strictEqual(Redacted.value(output.sshTarget), "ssh://ops@192.0.2.20");
    }),
  );
});

describe("the sandbox's first boot, once the server runs", () => {
  // Alchemy's Hetzner provider replaces a server whose `userData` differs
  // from its state's (`Server.ts`'s diff), and has no way to leave it out.
  // The sandbox was rebuilt and adopted with the script of 2026-11-30: it
  // must keep sending exactly that, whatever `first-boot.yaml` becomes.

  it("is pinned to the revision it was built with, byte for byte", () => {
    assert.strictEqual(
      serverSettings.sandbox.hosting === "hetzner" && serverSettings.sandbox.firstBoot,
      "2026-11-30",
    );
    const built = readFileSync(
      new URL("../src/Hetzner/first-boot.2026-11-30.yaml", import.meta.url),
    );
    // Its bytes are what the state compares: editing it replaces the server.
    assert.strictEqual(
      createHash("sha256").update(built).digest("hex"),
      "1a8a816c823066e709b01a7d6bbb209022fbb5e9e1fbdaeb07755d89f7772915",
    );
  });

  it.effect(
    "sends the script it was built with, not the next one, so a change to the next plans no replacement",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record(serverSettings.sandbox, "sandbox");
        const server = recorded.find((resource) => resource.type === "Hetzner.Server")
          ?.props as Record<string, unknown>;
        assert.strictEqual(server["userData"], firstBoot([syntheticKey], "2026-11-30"));
        assert.notStrictEqual(server["userData"], firstBoot([syntheticKey], "next"));
        // The sshd limits came after the build; they reached the server by hand.
        assert.notInclude(String(server["userData"]), "MaxSessions");
      }),
  );

  it.effect("is built from the next script once its settings name it: what a rebuild takes", () =>
    Effect.gen(function* () {
      const rebuild = { ...serverSettings.sandbox, firstBoot: "next" } as ServerSettings;
      const { recorded } = yield* record(rebuild, "sandbox");
      const server = recorded.find((resource) => resource.type === "Hetzner.Server")
        ?.props as Record<string, unknown>;
      assert.strictEqual(server["userData"], firstBoot([syntheticKey], "next"));
    }),
  );
});

describe("the first-boot script", () => {
  it("lists each administrator's key, and keeps the rest as written", () => {
    const script = firstBoot([syntheticKey, "ssh-ed25519 AAAAsyntheticSecondKey other@test"]);
    assert.include(
      script,
      `ssh_authorized_keys:\n      - "${syntheticKey}"\n      - "ssh-ed25519 AAAAsyntheticSecondKey other@test"\n`,
    );
    assert.include(script, "PermitRootLogin no");
    assert.include(script, "PasswordAuthentication no");
    // A deploy opens dozens of SSH sessions at once: sized above it.
    assert.include(script, "      MaxSessions 100\n");
    assert.include(script, "      MaxStartups 100:30:200\n");
    // Ubuntu 24.04's sshd has no penalties and refuses their keywords: `Host` writes them where sshd has them.
    assert.notInclude(script, "PerSource");
    assert.notInclude(script, '"live-restore"');
    assert.isTrue(script.startsWith("#cloud-config\n"));
  });

  it("refuses a setting that names no key, or a line that is not one", () => {
    assert.throws(() => publicKeysOf("\n"), /names no key/);
    assert.throws(() => publicKeysOf('ssh-ed25519 AAAA" injected'), /not an OpenSSH public key/);
    assert.throws(() => publicKeysOf("ssh-rsa AAAAsyntheticRsaKey"), /not an OpenSSH public key/);
    assert.throws(
      () => publicKeysOf("ecdsa-sha2-nistp256 AAAAsyntheticEcdsaKey"),
      /not an OpenSSH public key/,
    );
    assert.deepStrictEqual(publicKeysOf(`${syntheticKey}\n\n`), [syntheticKey]);
  });
});

describe("production's dedicated server", () => {
  it.effect(
    "looks the server up and declares its tags and the keys an install authorizes, never the server",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record(serverSettings.production, "production");
        const label = keyLabelOf(syntheticKey);
        // The system's own configuration is Host.test.ts's.
        assert.deepStrictEqual(
          recorded
            .filter(({ type }) => type !== "Peal.Host.Configuration")
            .map(({ type, id, props }) => ({ type, id, props })),
          [
            {
              type: "Peal.Dedibox.ServerTags",
              id: "Tags",
              props: { serverId: 1001, zone: "fr-par-1", tags: ["peal", "peal-production"] },
            },
            {
              type: "Peal.Dedibox.SshKey",
              id: `AdminKey-${label}`,
              props: {
                name: `peal-production-admin-${label}`,
                publicKey: syntheticKey,
                projectId: "project-synthetic",
              },
            },
          ],
        );
      }),
  );

  it.effect(
    "is reached over SSH through the tunnel's host name and Access, never its address",
    () =>
      Effect.gen(function* () {
        const { output } = yield* record(serverSettings.production, "production");
        assert.isTrue(Redacted.isRedacted(output.sshTarget));
        assert.strictEqual(Redacted.value(output.sshTarget), "ssh://ops@ssh.peal.social");
      }),
  );

  it.effect("gives the App stack the server's address, kept redacted, and its architecture", () =>
    Effect.gen(function* () {
      const { output } = yield* record(serverSettings.production, "production");
      assert.strictEqual(output.serverId, 1001);
      assert.strictEqual(output.hostname, "peal-production");
      assert.strictEqual(output.architecture, "amd64");
      assert.isTrue(Redacted.isRedacted(output.address));
      assert.strictEqual(Redacted.value(output.address), "192.0.2.10");
    }),
  );

  it.effect("sets the address's reverse DNS when the settings name one", () =>
    Effect.gen(function* () {
      const production = serverSettings.production;
      if (production.hosting !== "dedibox") return assert.fail("production is a Dedibox");
      const { recorded } = yield* record(
        { ...production, reverse: "production.example.test" },
        "production",
      );
      const reverse = recorded.find((resource) => resource.type === "Peal.Dedibox.ReverseDns");
      assert.deepStrictEqual(reverse?.props, {
        serverId: 1001,
        zone: "fr-par-1",
        ipId: 2001,
        reverse: "production.example.test",
      });
    }),
  );
});

describe("the tags a server is given", () => {
  it("keeps tags a person added and adds the declared ones after them", () => {
    assert.deepStrictEqual(desiredTags(["by-hand"], [], ["peal", "peal-sandbox"]), [
      "by-hand",
      "peal",
      "peal-sandbox",
    ]);
  });

  it("removes a tag the stack declared before and no longer does, and no other", () => {
    assert.deepStrictEqual(desiredTags(["by-hand", "peal", "old"], ["peal", "old"], ["peal"]), [
      "by-hand",
      "peal",
    ]);
  });

  it("changes nothing when the server already has them", () => {
    assert.deepStrictEqual(
      desiredTags(["peal", "peal-sandbox"], ["peal", "peal-sandbox"], ["peal", "peal-sandbox"]),
      ["peal", "peal-sandbox"],
    );
  });
});

describe("an administrator's key at the hosting company", () => {
  it("is named after its body, whatever its comment or its place in the list", () => {
    assert.strictEqual(
      keyLabelOf(syntheticKey),
      keyLabelOf("ssh-ed25519 AAAAsyntheticTestKeyNotARealKey000000000000000000 renamed"),
    );
    assert.notStrictEqual(
      keyLabelOf(syntheticKey),
      keyLabelOf("ssh-ed25519 AAAAsyntheticSecondKey other@test"),
    );
    assert.match(keyLabelOf(syntheticKey), /^[0-9a-f]{12}$/u);
  });

  it("is found by the id it was made with, else by its name and body, else not at all", () => {
    const wanted = { name: "peal-production-admin-x", publicKey: syntheticKey };
    const made = { id: "key-1", name: "renamed by hand", public_key: syntheticKey };
    const byName = {
      id: "key-2",
      name: "peal-production-admin-x",
      public_key: `${keyBodyOf(syntheticKey)} other-comment`,
    };
    const otherBody = {
      id: "key-3",
      name: "peal-production-admin-x",
      public_key: "ssh-ed25519 AAAAsyntheticSecondKey",
    };
    assert.strictEqual(matchingKey([byName, made], wanted, "key-1")?.id, "key-1");
    assert.strictEqual(matchingKey([otherBody, byName], wanted, undefined)?.id, "key-2");
    assert.isUndefined(matchingKey([otherBody], wanted, "key-gone"));
  });
});

describe("a dedicated server as the hosting company describes it", () => {
  it("takes its public IPv4 address and the installed system's architecture", () => {
    const attributes = attributesOf(
      {
        id: 7,
        hostname: "peal-production",
        os: { arch: "amd64" },
        location: { datacenter_name: "DC-synthetic" },
        interfaces: [
          { type: "ipmi", ips: [{ ip_id: 1, address: "198.51.100.1", version: "ipv4" }] },
          {
            type: "normal",
            ips: [
              { ip_id: 2, address: "2001:db8::2", version: "ipv6" },
              { ip_id: 3, address: "192.0.2.3", version: "ipv4" },
            ],
          },
        ],
      },
      "fr-par-1",
    );
    assert.strictEqual(attributes?.ipv4Id, 3);
    assert.strictEqual(
      attributes === undefined ? undefined : Redacted.value(attributes.ipv4),
      "192.0.2.3",
    );
    assert.strictEqual(attributes?.architecture, "amd64");
  });

  it("is no usable server without a public address", () => {
    assert.isUndefined(attributesOf({ id: 7, interfaces: [] }, "fr-par-1"));
  });
});
