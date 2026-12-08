import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { Swarm } from "./Engine.ts";
import { Settings } from "./Settings.ts";

/**
 * The origins the tunnel's connector reaches on the server's overlay edge
 * network (`ApiEdge`): `api` and `web` alone (site, docs, and blog run on
 * Cloudflare Workers). The connector reaches each by its alias, and nothing
 * publishes a port on a server.
 */
export const edgeOrigins = {
  api: { network: "ApiEdge", alias: "api", port: 3000 },
  web: { network: "ApiEdge", alias: "web", port: 3001 },
} as const;

export type EdgeNetworkId = (typeof edgeOrigins)[keyof typeof edgeOrigins]["network"];

/** An origin's address from the connector, for the tunnel's ingress rules. */
export const originUrl = (origin: keyof typeof edgeOrigins): string =>
  `http://${edgeOrigins[origin].alias}:${edgeOrigins[origin].port}`;

/** One of the edge's networks. */
export const EdgeNetwork = (id: EdgeNetworkId) =>
  Effect.gen(function* () {
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    return yield* Docker.Network(id, {
      driver: "overlay",
      context: swarm,
      // The operators' door, a plain container, joins the Api's.
      ...(settings.operatorDoor ? { attachable: true } : {}),
    });
  });
