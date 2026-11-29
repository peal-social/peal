import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import ShortLinksApi from "./server/Docker/ShortLinksApi.ts";

/**
 * The short links on Effect Cluster, on your local Docker swarm: Postgres,
 * two runners, and the Api's container in front of them.
 */
export default Alchemy.Stack(
  "PealShortLinks",
  {
    providers: Layer.mergeAll(Docker.providers(), Cluster.providers()),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const api = yield* ShortLinksApi;
    // The port Swarm actually published, as it reports it.
    const url = api.ports.pipe(Output.map((ports) => `http://localhost:${ports[0]?.external ?? "unpublished"}`));
    return { url, service: api.name };
  }),
);
