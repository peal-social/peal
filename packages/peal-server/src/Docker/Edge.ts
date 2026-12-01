import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { Swarm } from "./Engine.ts";
import { Settings } from "./Settings.ts";

/**
 * The origins the tunnel's connector reaches, each on an overlay network of
 * its own that the connector and that origin alone join, as the compose
 * file's `app`, `site`, `docs`, `blog` and `grafana` networks did: the site
 * reaches nothing, the blog nothing but its database, and so on. The
 * connector reaches each by its alias, and nothing publishes a port on a
 * server.
 */
export const edgeOrigins = {
  api: { network: "ApiEdge", alias: "api", port: 3000 },
  web: { network: "ApiEdge", alias: "web", port: 3001 },
  site: { network: "SiteEdge", alias: "site", port: 8080 },
  docs: { network: "SiteEdge", alias: "site", port: 8081 },
  docsServer: { network: "DocsEdge", alias: "docs", port: 4323 },
  blog: { network: "BlogEdge", alias: "blog", port: 4324 },
  grafana: { network: "GrafanaEdge", alias: "grafana", port: 3000 },
} as const;

export type EdgeNetworkId = (typeof edgeOrigins)[keyof typeof edgeOrigins]["network"];

/** An origin's address from the connector, for the tunnel's ingress rules. */
export const originUrl = (origin: keyof typeof edgeOrigins): string =>
  `http://${edgeOrigins[origin].alias}:${edgeOrigins[origin].port}`;

/**
 * What a self-hoster's Caddy runs (`peal-stacks/app/src/Proxy.ts`): a
 * reverse proxy from the stage's `PUBLIC_URL` to the web app, which
 * forwards `/api/*` and the OAuth discovery documents to the Api (short
 * links included, under `/api/l/`). An `https` address gets a certificate
 * from Let's Encrypt on its own, an `http` one is served plainly. No word
 * holds a space, as a swarm service's command is joined with them on an
 * update.
 */
export const proxyCommand = (publicUrl: string): ReadonlyArray<string> => [
  "caddy",
  "reverse-proxy",
  "--from",
  publicUrl,
  "--to",
  originUrl("web"),
];

/** One of the edge's networks. */
export const EdgeNetwork = (id: EdgeNetworkId) =>
  Effect.gen(function* () {
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    return yield* Docker.Network(id, {
      driver: "overlay",
      context: swarm,
      // The operators' door, a plain container, joins the Api's and
      // Grafana's.
      ...(settings.operatorDoor ? { attachable: true } : {}),
    });
  });
