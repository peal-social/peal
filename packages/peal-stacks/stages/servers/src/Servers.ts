import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { ReverseDns } from "./Dedibox/ReverseDns.ts";
import { Server } from "./Dedibox/Server.ts";
import { ServerTags } from "./Dedibox/ServerTags.ts";
import { keyLabelOf, SshKey } from "./Dedibox/SshKey.ts";
import { publicKeysOf } from "./Hetzner/FirstBoot.ts";
import { hetznerServer } from "./Hetzner/Sandbox.ts";
import { Configuration } from "./Host/Configuration.ts";
import { hostSteps } from "./Host/Steps.ts";
import type { DediboxSettings, ServerSettings } from "./Settings.ts";
import { sshTargetOf } from "./Ssh.ts";
import type { ServersOutputs } from "./Stack.ts";

/**
 * A dedicated server's stage: the server looked up by its host name (never
 * created), its tags, the reverse DNS of its address where the settings
 * name one, the administrators' keys registered with its project, which an
 * install (from the console or the API) authorizes, and the system's own
 * configuration, applied over SSH (`Host/`): the administrators' account
 * and keys, sshd, the updates and the reboot, swap, the journal, Docker,
 * ufw and the disks' health, from the baseline the sandbox's first boot
 * writes too.
 */
const dediboxServer = (settings: DediboxSettings) =>
  Effect.gen(function* () {
    const rawKeys = yield* Config.String("PEAL_ADMIN_SSH_PUBLIC_KEYS");
    const keys = publicKeysOf(rawKeys);
    const server = Server.lookup({
      hostname: settings.hostname,
      zone: settings.zone,
      projectId: settings.projectId,
    });
    yield* ServerTags("Tags", {
      serverId: server.serverId,
      zone: settings.zone,
      tags: settings.tags,
    });
    for (const key of keys) {
      const label = yield* keyLabelOf(key);
      yield* SshKey(`AdminKey-${label}`, {
        name: `${settings.hostname}-admin-${label}`,
        publicKey: key,
        projectId: server.projectId,
      });
    }
    if (settings.reverse !== undefined) {
      yield* ReverseDns("Reverse", {
        serverId: server.serverId,
        zone: settings.zone,
        ipId: server.ipv4Id,
        reverse: settings.reverse,
      });
    }
    const sshTarget = server.ipv4.pipe(Output.map((ipv4) => sshTargetOf(settings.ssh, ipv4)));
    yield* Configuration("Host", { target: sshTarget, steps: hostSteps(settings.host, keys) });

    return {
      serverId: server.serverId,
      hostname: server.hostname,
      address: server.ipv4,
      architecture: server.architecture,
      sshTarget,
    } satisfies { readonly [K in keyof ServersOutputs]: Output.Output<ServersOutputs[K]> };
  });

/**
 * One server's stage, whatever its hosting company: the same outputs, the
 * address and the SSH target kept `Redacted`, and the architecture, for
 * the App stack.
 */
export const servers = (settings: ServerSettings) =>
  Effect.gen(function* () {
    return settings.hosting === "hetzner"
      ? yield* hetznerServer(settings)
      : yield* dediboxServer(settings);
  });
