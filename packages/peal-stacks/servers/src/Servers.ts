import * as Effect from "effect/Effect";
import { ReverseDns } from "./Dedibox/ReverseDns.ts";
import { Server } from "./Dedibox/Server.ts";
import { ServerTags } from "./Dedibox/ServerTags.ts";
import { hetznerServer } from "./Hetzner/Sandbox.ts";
import type { DediboxSettings, ServerSettings } from "./Settings.ts";
import type { ServersOutputs } from "./Stack.ts";

/**
 * A dedicated server's stage: the server looked up by its host name (never
 * created), its tags, and the reverse DNS of its address where the settings
 * name one.
 */
const dediboxServer = (settings: DediboxSettings) =>
  Effect.gen(function* () {
    const server = Server.lookup({ hostname: settings.hostname, zone: settings.zone });
    yield* ServerTags("Tags", { serverId: server.serverId, zone: settings.zone, tags: settings.tags });
    if (settings.reverse !== undefined) {
      yield* ReverseDns("Reverse", {
        serverId: server.serverId,
        zone: settings.zone,
        ipId: server.ipv4Id,
        reverse: settings.reverse,
      });
    }
    return {
      serverId: server.serverId,
      hostname: server.hostname,
      address: server.ipv4,
      architecture: server.architecture,
    } satisfies Record<keyof ServersOutputs, unknown>;
  });

/**
 * One server's stage, whatever its hosting company: the same outputs, the
 * address kept `Redacted` and the architecture, for the App stack.
 */
export const servers = (settings: ServerSettings) =>
  settings.hosting === "hetzner" ? hetznerServer(settings) : dediboxServer(settings);
