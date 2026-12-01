import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import { edgeOrigins, type EdgeNetworkId } from "peal-server/Docker/Edge";
import { deployCrons } from "peal-server/Docker/Crons";
import PealApi from "peal-server/Docker/PealApi";
import { Postgres } from "peal-server/Docker/Postgres";
import { Backups } from "peal-server/Docker/Backups";
import { ServerPrune } from "peal-server/Docker/ServerPrune";
import { Settings } from "peal-server/Docker/Settings";
import * as Config from "effect/Config";
import { Blog } from "./Blog.ts";
import { Collector } from "./Collector.ts";
import { DevServices, MailCatcher } from "./DevServices.ts";
import { Door } from "./Door.ts";
import { DocsServer } from "./DocsServer.ts";
import { Grafana } from "./Grafana.ts";
import type { AppInputs } from "./Inputs.ts";
import { Loki } from "./Loki.ts";
import { Prometheus } from "./Prometheus.ts";
import { Site } from "./Site.ts";
import { Tempo } from "./Tempo.ts";
import { Tunnel } from "./Tunnel.ts";
import { Proxy } from "./Proxy.ts";
import { Web } from "./Web.ts";

/** A port the swarm or Docker published on this machine, as an address. */
const local = (port: number | undefined) => (port === undefined ? "unpublished" : `http://localhost:${port}`);

/** A container's published port for `internal`, from its `ports` attribute (`"1025/tcp": 49153`). */
const portOf = (ports: Readonly<Record<string, number>>, internal: number) => ports[`${internal}/tcp`];

/**
 * The App stack's program, one code path for every kind of stage; what
 * differs is the stage's settings (`peal-server/Docker/Settings`):
 *
 * - every stage: the swarm, Postgres, the cluster's runners, the Api and the
 *   telemetry stack;
 * - a developer's stage: the development services beside them (Mailpit,
 *   the S3 store, the payment provider's mock), and the Api and Grafana on
 *   ports of this machine;
 * - a server's stage: the tunnel's connector, the site and the docs, the
 *   docs server, the blog and the web app, each where its settings want it,
 *   with nothing published. `inputs` are the Environment stack's outputs it
 *   needs; a server's stage without them is refused.
 */
export const app = (inputs: AppInputs | undefined) =>
  Effect.gen(function* () {
    const settings = yield* Settings;
    const postgres = yield* Postgres;
    // Its backups, daily, with the write-ahead log between them (`peal-server/Docker/Backups`).
    yield* Backups;
    const collector = yield* Collector;
    yield* Tempo;
    yield* Loki;
    yield* Prometheus;
    const grafana = yield* Grafana;
    const api = yield* PealApi;
    // What the deploy builds on the server or loads into it, which the prune at its end waits for.
    const built: Array<Output.Output<unknown>> = [collector.id, grafana.id, api.name];
    // The server's scheduled jobs, on the runners' pool beside the models.
    yield* deployCrons;
    const dev = settings.devServices ? yield* DevServices : undefined;
    if (settings.mailCatcher) yield* MailCatcher;
    if (settings.operatorDoor) built.push((yield* Door).id);

    const edge: Array<EdgeNetworkId> = [edgeOrigins.api.network, edgeOrigins.grafana.network];
    if (settings.site) {
      yield* Site;
      edge.push(edgeOrigins.site.network);
    }
    if (settings.web) {
      const web = yield* Web;
      if (web !== undefined) built.push(web.id);
    }
    // A self-hoster's stage: Caddy in front, in place of the tunnel.
    if (settings.proxy) yield* Proxy;
    if (settings.blog || settings.tunnel || settings.docs === "server") {
      if (inputs === undefined) {
        return yield* Effect.die(
          new Error(`The ${settings.kind} stage needs the Environment stack's outputs (the tunnel, the blog's bucket).`),
        );
      }
      if (settings.docs === "server") {
        yield* DocsServer(inputs.docsTurnstile);
        edge.push(edgeOrigins.docsServer.network);
      }
      if (settings.blog) {
        yield* Blog(inputs);
        edge.push(edgeOrigins.blog.network);
      }
      // The connector, unless PEAL_TUNNEL_CONNECTOR=off: a stage deployed
      // beside another that still serves the tunnel, or before its routes
      // name this stage's origins (AGENTS.md, "The tunnel's connector").
      const connector = yield* Config.String("PEAL_TUNNEL_CONNECTOR").pipe(Config.withDefault("on"));
      if (settings.tunnel && connector !== "off") yield* Tunnel(inputs.tunnelToken, edge);
    }
    // A server's build cache and untagged images, freed once the rest is up (`peal-server/Docker/ServerPrune`).
    yield* ServerPrune(built);

    return {
      url: settings.publicUrl,
      grafana: grafana.ports.pipe(Output.map((ports) => local(ports[0]?.external))),
      api: api.name,
      postgres: postgres.service.name,
      ...(dev === undefined
        ? {}
        : {
            mailpit: dev.mailpit.ports.pipe(Output.map((ports) => local(portOf(ports, 8025)))),
            smtp: dev.mailpit.ports.pipe(Output.map((ports) => `smtp://localhost:${portOf(ports, 1025)}`)),
            storage: dev.storage.ports.pipe(Output.map((ports) => local(portOf(ports, 8333)))),
            paymentMock: dev.paymentMock.ports.pipe(Output.map((ports) => local(portOf(ports, 12111)))),
          }),
    };
  });
