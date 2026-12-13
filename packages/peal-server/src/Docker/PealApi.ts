import * as Docker from "@alchemy.run/docker";
import * as Http from "alchemy/Http";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { routesOf } from "../Http.ts";
import { Ports } from "../Ports.ts";
import { ProductAnalyticsLive } from "../ProductAnalytics/ProductAnalyticsLive.ts";
import { RuntimeMetricsLive } from "../RuntimeMetrics.ts";
import { ExportToCollector, UntracedRedirect } from "../Telemetry.ts";
import { answering } from "./Answers.ts";
import { EdgeNetwork, edgeOrigins } from "./Edge.ts";
import { Engine, Swarm } from "./Engine.ts";
import { MemoryBudget, nodeMemoryOptions } from "./Memory.ts";
import { ApiHost } from "./Peal.ts";
import { Postgres } from "./Postgres.ts";
import { serverStartUp } from "./RunnerSettings.ts";
import { RuntimeImage } from "./Runtime.ts";
import { serviceNameOf } from "./ServiceNames.ts";
import { behindEdge, serverEnvironment, Settings } from "./Settings.ts";

/** Where the server listens in its container. */
const port = 3000;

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
  // Logical id `"Api"` (moved from `"PealApi"` when naming the service
  // `app-peal-api`): Alchemy's Docker Service provider plans a rename under
  // the same id as an update, which Docker cannot do, so a new id creates
  // the renamed service beside the old one and deletes the old after.
  "Api",
  Effect.gen(function* () {
    if (globalThis.__ALCHEMY_RUNTIME__) {
      return { main: import.meta.url, port };
    }
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    const postgres = yield* Postgres;
    const runtime = yield* RuntimeImage;
    const engine = yield* Engine;
    const scratch = yield* Docker.Volume("PealApiScratch", engine);
    const budget = yield* MemoryBudget;
    // On a server the tunnel's connector (or a self-hoster's Caddy, through the
    // web app) reaches the Api on a network of
    // their own; nothing is published there.
    const edge = behindEdge(settings) ? yield* EdgeNetwork(edgeOrigins.api.network) : undefined;

    return {
      context: swarm,
      // Named for what it runs (`ServiceNames.ts`).
      name: yield* serviceNameOf("api"),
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
      environment: Output.map(postgres.url, (INDEX_DATABASE_URL) => ({
        INDEX_DATABASE_URL,
        // Its heap, within its share of the server (`Memory.ts`): a swarm service takes no memory limit.
        NODE_OPTIONS: nodeMemoryOptions(budget, "api"),
        // The stage's own settings, which the server reads at start.
        ...serverEnvironment(settings),
      })),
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
      updateConfig: {
        parallelism: 1,
        order: "start-first" as const,
        failureAction: "rollback" as const,
      },
      stopGracePeriod: "30s",
    };
  }),
  // Every setting the server reads, bound at deploy as the runners' are:
  // the models read theirs only once built, which binds nothing. While a
  // deploy builds it, the checks of a public address read a stand-in for
  // each secret the stack generates (`whileDeploying`), never bound.
  serverStartUp(
    Effect.gen(function* () {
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
      const build = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
        Layer.buildWithMemoMap(layer, memo, scope);
      // Product analytics first, so that it is released after everything
      // that captures into it (it is off unless `PEAL_POSTHOG_KEY` is set).
      yield* build(ProductAnalyticsLive);
      // Sample Node runtime metrics (event-loop lag, GC, heap vs limit, starts)
      // in the container only — never spawn background fibers during deploy plan.
      if (globalThis.__ALCHEMY_RUNTIME__) {
        yield* build(RuntimeMetricsLive());
      }
      // Each model's host on its own, as the routes serve each Api over its own model.
      const hosted = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
        Effect.map(build(layer), (context) => Layer.succeedContext(context));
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
        automations: yield* hosted(ApiHost.automations),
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
        routesOf({ ...hosts, clients: Layer.succeedContext(clients) }).pipe(
          Layer.provide(Http.Platform),
        ),
      ).pipe(Effect.catchTag("IllegalArgumentError", Effect.die));
      yield* Effect.logInfo("PealApi: serving");

      return {
        // Each request keeps its fiber's telemetry, which the bootstrap
        // builds around the server (`Answers.ts`): its answer's line goes
        // to the collector and to stdout.
        fetch: answering(fetch).pipe(
          // Each request's handler reads the clients and what the routes beside the protocol run with.
          Effect.provide(serving),
          Effect.provide(clients),
          Effect.provide(UntracedRedirect),
        ),
      };
    }),
  ).pipe(Effect.provide(ExportToCollector("peal-api"))),
) {}
