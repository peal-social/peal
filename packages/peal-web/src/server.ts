import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { normalizeCrispWebsiteId } from "./lib/support.ts";
import { makeWebRoutes } from "./server-app.ts";

const ServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Number("PORT").pipe(Config.withDefault(3001));
    const host = yield* Config.String("HOSTNAME").pipe(Config.withDefault("0.0.0.0"));
    const apiBase = yield* Config.String("PEAL_API_URL").pipe(
      Config.withDefault("http://127.0.0.1:8787"),
    );
    const rawCrisp = yield* Config.String("PEAL_CRISP_WEBSITE_ID").pipe(Config.withDefault(""));
    const crispWebsiteId = normalizeCrispWebsiteId(rawCrisp);
    const p = yield* Path.Path;
    const clientDir = p.resolve(import.meta.dirname, "../dist/client");

    return HttpRouter.serve(makeWebRoutes({ apiBase, clientDir, crispWebsiteId }), {
      disableListenLog: false,
    }).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port, host })));
  }),
).pipe(
  Layer.provide(
    FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
    ),
  ),
  Layer.provide(NodeServices.layer),
);

NodeRuntime.runMain(Layer.launch(ServerLive));
