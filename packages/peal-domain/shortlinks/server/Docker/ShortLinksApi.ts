import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { shortLinksFetch } from "../Http.ts";
import { LinkStanding } from "../LinkStanding.ts";
import { RandomShortCodes } from "../ShortCodes.ts";
import { ShortLinkBase } from "../ShortLinkBase.ts";
import ShortLinksLive, { Database } from "./ShortLinks.ts";

/** Published on the host: http://localhost:8080. */
export const PORT = 8080;

/**
 * What `follow` and `issue` need besides the model. The other contexts'
 * answers are open (every part live, every workspace in good standing), as
 * the server's tests take them today.
 */
const Ports = Layer.mergeAll(
  RandomShortCodes,
  Layer.succeed(LinkStanding, { isLive: () => Effect.succeed(true), isWorkspaceActive: () => Effect.succeed(true) }),
  Layer.effect(
    ShortLinkBase,
    Effect.map(
      Config.String("SHORT_LINK_BASE").pipe(Config.withDefault(`http://localhost:${PORT}/l/`)),
      (base) => ({ base: Option.some(new URL(base)) }),
    ),
  ),
);

/**
 * The public API, the redirect, the staff's commands and the test route, as
 * a service on the local Docker swarm. It joins the database's network, and
 * is given the database's URL as `LINK_INDEX_URL` so the report query reads
 * the index the runners' projection writes.
 */
export default class ShortLinksApi extends Docker.Service<ShortLinksApi>()(
  "ShortLinksApi",
  Effect.gen(function* () {
    const database = yield* Cluster.Database.Database;
    return {
      main: import.meta.url,
      port: 3000,
      ports: [{ external: PORT, internal: 3000 }],
      networks: database.network?.kind === "docker" ? [{ name: database.network.name }] : [],
      environment: {
        LINK_INDEX_URL: database.url as unknown as Redacted.Redacted<string>,
        SHORTLINKS_TEST_ROUTES: "on",
      },
    };
  }).pipe(Effect.provide(Database)),
  Effect.gen(function* () {
    // Built into the process's own scope, not with `Effect.provide`: that
    // would close the in-process clients once this start-up returns, and
    // every request using them would be interrupted (a 503).
    const services = yield* Layer.build(Layer.mergeAll(ShortLinksLive, Ports));
    yield* Effect.logInfo("ShortLinksApi: building the routes");
    const fetch = yield* shortLinksFetch.pipe(Effect.provide(services));
    yield* Effect.logInfo("ShortLinksApi: serving");
    return { fetch };
  }),
) {}
