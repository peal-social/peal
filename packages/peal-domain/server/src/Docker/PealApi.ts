import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as Http from "alchemy/Http";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { routesOf } from "../Http.ts";
import { Ports } from "../Ports.ts";
import { ActivityRecordingLive } from "../Public/ActivityRecordingLive.ts";
import { Database, PealHost } from "./Peal.ts";

/** Published on the host: http://localhost:8080. */
export const PORT = 8080;

/**
 * Every route of the server as a service on the local Docker swarm. It joins
 * the database's network, and is given the database's URL as
 * `INDEX_DATABASE_URL` so each query reads the index its projection writes
 * on the runners.
 */
export default class PealApi extends Docker.Service<PealApi>()(
  "PealApi",
  Effect.gen(function* () {
    const database = yield* Cluster.Database.Database;
    return {
      main: import.meta.url,
      port: 3000,
      ports: [{ external: PORT, internal: 3000 }],
      networks: database.network?.kind === "docker" ? [{ name: database.network.name }] : [],
      environment: {
        INDEX_DATABASE_URL: database.url as unknown as Redacted.Redacted<string>,
        SHORTLINKS_TEST_ROUTES: "on",
      },
    };
  }).pipe(Effect.provide(Database)),
  Effect.gen(function* () {
    // Built once, with one memo map, into the process's own scope (not with
    // `Effect.provide`, which would close the in-process clients when this
    // start-up returns): both models share the one platform and pool.
    const memo = yield* Layer.makeMemoMap;
    const scope = yield* Effect.scope;
    const build = <A, E, R>(layer: Layer.Layer<A, E, R>) => Layer.buildWithMemoMap(layer, memo, scope);
    const shortLinks = yield* build(PealHost.shortLinks);
    const activity = yield* build(PealHost.activity);
    const clients = yield* build(
      ActivityRecordingLive.pipe(Layer.provideMerge(Layer.mergeAll(PealHost.clients, Ports(`http://localhost:${PORT}/l/`)))),
    );
    const fetch = yield* HttpRouter.toHttpEffect(
      routesOf({
        shortLinks: Layer.succeedContext(shortLinks),
        activity: Layer.succeedContext(activity),
        clients: Layer.succeedContext(clients),
      }).pipe(Layer.provide(Http.Platform)),
    ).pipe(Effect.catchTag("IllegalArgumentError", Effect.die));
    yield* Effect.logInfo("PealApi: serving");
    return { fetch: fetch.pipe(Effect.provide(clients)) };
  }),
) {}
