import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { EdgeNetwork, edgeOrigins, proxyCommand } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { MemoryBudget, goMemoryLimit } from "peal-server/Docker/Memory";
import { Settings } from "peal-server/Docker/Settings";

/** Caddy, pinned by digest. */
export const caddyImage =
  "caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0";

/**
 * Caddy in front of a self-hoster's stage (`proxy` in the stage's
 * settings), in place of the tunnel's connector: the one service that
 * publishes ports, 80 (the certificate's challenge and the redirect to
 * HTTPS) and 443, each on the node itself (`host`), so the address Caddy
 * passes on in `X-Forwarded-For` is the client's, not the routing mesh's.
 * Docker opens them whatever the host's firewall says. It joins the Api's
 * edge network, where the web app is `web`, and keeps its certificates in
 * a volume of its own.
 */
export const Proxy = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  const budget = yield* MemoryBudget;
  const network = yield* EdgeNetwork(edgeOrigins.web.network);
  const data = yield* Docker.Volume("ProxyData", yield* Engine);
  const [command, ...args] = proxyCommand(settings.publicUrl);
  return yield* Docker.Service("Proxy", {
    context: swarm,
    image: caddyImage,
    replicas: 1,
    command: command === undefined ? [] : [command],
    args,
    environment: { ...goMemoryLimit(budget, "proxy") },
    networks: [{ name: network.name }],
    ports: [
      { external: 80, internal: 80, mode: "host" },
      { external: 443, internal: 443, mode: "host" },
    ],
    volumes: [{ hostPath: data.name, containerPath: "/data" }],
    // One at a time: the ports are the node's own, so a second task could not bind them.
    updateConfig: { parallelism: 1, order: "stop-first", failureAction: "rollback" },
  });
});
