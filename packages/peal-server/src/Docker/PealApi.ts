import * as Docker from "@alchemy.run/docker";
import * as Http from "alchemy/Http";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { routesOf } from "../Http.ts";
import { Ports } from "../Ports.ts";
import { ExportToCollector, isUntraced, UntracedRedirect } from "../Telemetry.ts";
import { onServer, Swarm } from "./Engine.ts";
import { ApiHost } from "./Peal.ts";
import { Postgres } from "./Postgres.ts";

/** Where the server listens in its container. */
const port = 3000;

/**
 * One log line per answer, inside the request's span, so it carries the
 * trace id and Grafana goes from the line to the trace. It names the
 * method, the path without its query and the status, and nothing of the
 * caller; a short link's redirect (`/l/…`), a visitor's, is left out, as
 * its span is.
 */
const logAnswer = (response: HttpServerResponse.HttpServerResponse) =>
  Effect.flatMap(HttpServerRequest, (request) => {
    const path = request.url.split("?")[0] ?? "";
    return isUntraced(path)
      ? Effect.void
      : Effect.logInfo("answered").pipe(
          Effect.annotateLogs({ "http.method": request.method, "url.path": path, "http.status": response.status }),
        );
  });

/**
 * Every route of the server as a service on the swarm, on a port the swarm
 * picks (the stack's `url` output reads it back). It joins Postgres's
 * network, where it reaches the pool's gateway, the collector, and the
 * projections' tables through `INDEX_DATABASE_URL`, so each query reads the
 * index its projection writes on the runners.
 *
 * The props are what a deploy declares; the container's own build of them
 * declares nothing.
 */
export default class PealApi extends Docker.Service<PealApi>()(
  "PealApi",
  Effect.gen(function* () {
    if (globalThis.__ALCHEMY_RUNTIME__) {
      return { main: import.meta.url, port };
    }
    const swarm = yield* Swarm;
    const postgres = yield* Postgres;
    // The test routes create links as publishing would: never on a server.
    const testRoutes = (yield* onServer) ? "off" : "on";
    return {
      context: swarm,
      main: import.meta.url,
      port,
      ports: [{ internal: port }],
      replicas: 1,
      networks: [{ name: postgres.network.name }],
      environment: {
        INDEX_DATABASE_URL: postgres.url as unknown as Redacted.Redacted<string>,
        SHORT_LINKS_TEST_ROUTES: testRoutes,
      },
      // The image is Node's, which has `fetch` and nothing like curl.
      healthcheck: {
        cmd: [
          "CMD",
          "node",
          "-e",
          `fetch("http://127.0.0.1:${port}/api/v1/openapi.json").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))`,
        ],
        interval: "10s",
        timeout: "5s",
        retries: 3,
        startPeriod: "30s",
      },
      updateConfig: { parallelism: 1, order: "start-first" as const, failureAction: "rollback" as const },
      stopGracePeriod: "30s",
    };
  }),
  Effect.gen(function* () {
    // Short addresses start with `SHORT_LINK_BASE`, read here so a deploy
    // binds it; on this machine the published port is the swarm's to pick.
    const base = yield* Config.String("SHORT_LINK_BASE").pipe(Config.withDefault("http://localhost/l/"));
    // Built once, with one memo map, into the process's own scope (not with
    // `Effect.provide`, which would close the in-process clients when this
    // start-up returns): both models share the one platform and pool.
    const memo = yield* Layer.makeMemoMap;
    const scope = yield* Effect.scope;
    const build = <A, E, R>(layer: Layer.Layer<A, E, R>) => Layer.buildWithMemoMap(layer, memo, scope);
    const shortLinks = yield* build(ApiHost.shortLinks);
    const auditLogs = yield* build(ApiHost.auditLogs);
    const access = yield* build(ApiHost.access);
    const clients = yield* build(Layer.mergeAll(ApiHost.clients, Ports(base)));
    const fetch = yield* HttpRouter.toHttpEffect(
      routesOf({
        shortLinks: Layer.succeedContext(shortLinks),
        auditLogs: Layer.succeedContext(auditLogs),
        access: Layer.succeedContext(access),
        clients: Layer.succeedContext(clients),
      }).pipe(Layer.provide(Http.Platform)),
    ).pipe(Effect.catchTag("IllegalArgumentError", Effect.die));
    yield* Effect.logInfo("PealApi: serving");
    return {
      fetch: fetch.pipe(Effect.tap(logAnswer), Effect.provide(clients), Effect.provide(UntracedRedirect)),
    };
  }).pipe(Effect.provide(ExportToCollector("peal-api"))),
) {}
