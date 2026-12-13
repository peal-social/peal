import * as Hetzner from "@alchemy.run/hetzner";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { Configuration } from "../Host/Configuration.ts";
import { hostSteps } from "../Host/Steps.ts";
import type { HetznerSettings } from "../Settings.ts";
import { sshTargetOf } from "../Ssh.ts";
import type { Architecture } from "../Stack.ts";
import { firstBoot, publicKeysOf } from "./FirstBoot.ts";

/**
 * A server type's architecture, as the App stack names them: Hetzner's
 * Arm types are the `cax` ones, every other is x86.
 */
export const architectureOf = (serverType: string): Architecture =>
  serverType.startsWith("cax") ? "arm64" : "amd64";

/**
 * A Hetzner Cloud server, declared whole: the administrators' SSH key, the
 * firewall in front of its public addresses, and the server with its first
 * boot. Alchemy's own bootstrap (Node, a deploy key of its own) is off: the
 * server is reached as `ops` with the administrators' keys alone.
 *
 * The keys come from `PEAL_ADMIN_SSH_PUBLIC_KEYS` (one per line), read at
 * deploy from the operator's environment, out of Git. They reach the server through the first-boot script;
 * the `SshKey` resource registers the first with the project.
 */
export const hetznerServer = (settings: HetznerSettings) =>
  Effect.gen(function* () {
    const rawKeys = yield* Config.String("PEAL_ADMIN_SSH_PUBLIC_KEYS");
    const keys = publicKeysOf(rawKeys);
    const sshKey = yield* Hetzner.SshKey("AdminKey", {
      name: `${settings.name}-admin`,
      publicKey: keys[0] ?? "",
      labels: settings.labels,
    });
    const firewall = yield* Hetzner.Firewall("Firewall", {
      name: settings.name,
      rules: [
        ...settings.inbound.map((rule) => ({
          direction: "in" as const,
          protocol: rule.protocol,
          port: rule.port,
          sourceIps: ["0.0.0.0/0", "::/0"],
          description: rule.description,
        })),
        {
          direction: "in" as const,
          protocol: "icmp" as const,
          sourceIps: ["0.0.0.0/0", "::/0"],
          description: "ping",
        },
      ],
      labels: settings.labels,
    });
    const server = yield* Hetzner.Server("Server", {
      name: settings.name,
      serverType: settings.serverType,
      image: settings.image,
      location: settings.location,
      sshKeys: [sshKey],
      firewalls: [firewall],
      // The script it was built with (`settings.firstBoot`): cloud-init runs
      // once, and a changed script replaces the server.
      userData: yield* firstBoot(keys, settings.firstBoot),
      bootstrap: false,
      // A replacement deletes the server, its addresses and its backups:
      // refused until a person lifts this (AGENTS.md, "Rebuilding").
      deleteProtection: true,
      labels: settings.labels,
    });
    const address = server.ipv4.pipe(
      Output.mapEffect((ipv4) =>
        ipv4 === undefined
          ? Effect.die(new Error(`${settings.name} has no public IPv4 address.`))
          : Effect.succeed(Redacted.make(ipv4)),
      ),
    );
    const sshTarget = address.pipe(Output.map((ipv4) => sshTargetOf(settings.ssh, ipv4)));
    // What the first boot wrote, kept up on the running server: production's
    // configuration, from the same baseline (`Host/`).
    yield* Configuration("Host", { target: sshTarget, steps: hostSteps(settings.host, keys) });

    return {
      serverId: server.id,
      hostname: server.name,
      address,
      architecture: architectureOf(settings.serverType),
      sshTarget,
    };
  });
