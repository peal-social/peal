import * as Docker from "@alchemy.run/docker";
import * as Http from "alchemy/Http";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { ProductAnalyticsLive } from "../ProductAnalytics/ProductAnalyticsLive.ts";
import { routesOf } from "../Http.ts";
import { Ports } from "../Ports.ts";
import { ExportToCollector, isUntraced, UntracedRedirect } from "../Telemetry.ts";
import { EdgeNetwork, edgeOrigins } from "./Edge.ts";
import { Engine, Swarm } from "./Engine.ts";
import { ApiHost } from "./Peal.ts";
import { Postgres } from "./Postgres.ts";
import { RuntimeImage } from "./Runtime.ts";
import { bindServerSettings } from "./RunnerSettings.ts";
import { nodeMemoryOptions } from "./Memory.ts";
import { behindEdge, serverEnvironment, Settings } from "./Settings.ts";
import { whileDeploying } from "./StageSecrets.ts";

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
 * Every route of the server as a service on the swarm, on the server's
 * base image. On a developer's engine it is published on the stage's own
 * port, which its public address names; on a server nothing is published,
 * and the tunnel's connector reaches it as `api` on the Api's edge network.
 * It joins Postgres's network, where it reaches the pool's gateway, the
 * collector, and the projections' tables through `INDEX_DATABASE_URL`, so
 * each query reads the index its projection writes on the runners. Its
 * settings are the stage's (`Settings.ts`).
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
    const settings = yield* Settings;
    const postgres = yield* Postgres;
    const runtime = yield* RuntimeImage;
    const scratch = yield* Docker.Volume("PealApiScratch", yield* Engine);
    // On a server the tunnel's connector (or a self-hoster's Caddy, through the
    // web app) reaches the Api on a network of
    // their own; nothing is published there.
    const edge = behindEdge(settings) ? yield* EdgeNetwork(edgeOrigins.api.network) : undefined;
    return {
      context: swarm,
      main: import.meta.url,
      // Node, with sharp's C++ runtime and ffprobe (`Runtime.ts`).
      image: runtime.imageRef,
      port,
      ports: settings.apiPort === undefined ? [] : [{ external: settings.apiPort, internal: port }],
      replicas: 1,
      networks: [
        { name: postgres.network.name },
        ...(edge === undefined ? [] : [{ name: edge.name, aliases: [edgeOrigins.api.alias] }]),
      ],
      environment: {
        INDEX_DATABASE_URL: postgres.url as unknown as Redacted.Redacted<string>,
        // Its heap, within its share of the server (`Memory.ts`): a swarm service takes no memory limit.
        NODE_OPTIONS: nodeMemoryOptions("api"),
        // The stage's own settings, which the server reads at start.
        ...serverEnvironment(settings),
      },
      // A read-only root, with /tmp the one writable place (the migrations
      // are unpacked there). A swarm service takes no tmpfs (Alchemy's
      // `Docker.Service` mounts volumes and binds only): a volume of its own.
      volumes: [{ hostPath: scratch.name, containerPath: "/tmp" }],
      readOnlyRootFs: true,
      // The image is Node's, which has `fetch` and nothing like curl.
      healthcheck: {
        cmd: [
          "CMD",
          "node",
          "-e",
          `fetch("http://127.0.0.1:${port}/api/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))`,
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
  // Every setting the server reads, bound at deploy as the runners' are:
  // the models read theirs only once built, which binds nothing. While a
  // deploy builds it, each secret the stack generates reads as a stand-in
  // (`whileDeploying`), so the checks of a public address pass.
  Effect.gen(function* () {
    const generated = yield* bindServerSettings;
    return yield* Effect.gen(function* () {
      // Short addresses start with `SHORT_LINK_BASE`, a setting of the stage
      // (`Settings.ts`), read here so a deploy binds it. No default: a stage
      // that names none is refused at deploy rather than answering with
      // another stage's addresses.
      const base = yield* Config.String("SHORT_LINK_BASE");
      // Built once, with one memo map, into the process's own scope (not with
      // `Effect.provide`, which would close the in-process clients when this
      // start-up returns): both models share the one platform and pool.
      const memo = yield* Layer.makeMemoMap;
      const scope = yield* Effect.scope;
      const build = <A, E, R>(layer: Layer.Layer<A, E, R>) => Layer.buildWithMemoMap(layer, memo, scope);
      // Product analytics first, so that it is released after everything
      // that captures into it (it is off unless `PEAL_POSTHOG_KEY` is set).
      yield* build(ProductAnalyticsLive);
      // Each model's host on its own, as the routes serve each Api over its own model.
      const hosted = <A, E, R>(layer: Layer.Layer<A, E, R>) => Effect.map(build(layer), (context) => Layer.succeedContext(context));
      const serving = yield* build(ApiHost.serving);
      const hosts = {
        shortLinks: yield* hosted(ApiHost.shortLinks),
        auditLogs: yield* hosted(ApiHost.auditLogs),
        access: yield* hosted(ApiHost.access),
        billing: yield* hosted(ApiHost.billing),
        socialAccounts: yield* hosted(ApiHost.socialAccounts),
        media: yield* hosted(ApiHost.media),
        publishing: yield* hosted(ApiHost.publishing),
        inbox: yield* hosted(ApiHost.inbox),
        analytics: yield* hosted(ApiHost.analytics),
        ads: yield* hosted(ApiHost.ads),
        blogs: yield* hosted(ApiHost.blogs),
        webhooks: yield* hosted(ApiHost.webhooks),
        notifications: yield* hosted(ApiHost.notifications),
        legal: yield* hosted(ApiHost.legal),
        assistant: yield* hosted(ApiHost.assistant),
        agent: yield* hosted(ApiHost.agent),
        serving: Layer.succeedContext(serving),
      };
      const clients = yield* build(Layer.mergeAll(ApiHost.clients, Ports(base)));
      const fetch = yield* HttpRouter.toHttpEffect(
        routesOf({ ...hosts, clients: Layer.succeedContext(clients) }).pipe(Layer.provide(Http.Platform)),
      ).pipe(Effect.catchTag("IllegalArgumentError", Effect.die));
      yield* Effect.logInfo("PealApi: serving");
      // The process's telemetry (its OTLP loggers, metrics and tracer), which
      // the bootstrap built into this start-up's context and not into each
      // request's: given to every request, so its logs and metrics (the
      // `answered` lines the 5xx alert counts) reach the collector, with the
      // lines on stdout too, as `docker service logs` reads them.
      const telemetry = Context.omit(Scope.Scope)(yield* Effect.context<never>());
      const loggers = new Set([...(yield* Logger.CurrentLoggers), Logger.consoleJson]);
      return {
        fetch: fetch.pipe(
          Effect.tap(logAnswer),
          Effect.provideService(Logger.CurrentLoggers, loggers),
          Effect.provide(telemetry),
          // Each request's handler reads the clients and what the routes beside the protocol run with.
          Effect.provide(serving),
          Effect.provide(clients),
          Effect.provide(UntracedRedirect),
        ),
      };
    }).pipe(whileDeploying(generated));
  }).pipe(Effect.provide(ExportToCollector("peal-api"))),
) {}
