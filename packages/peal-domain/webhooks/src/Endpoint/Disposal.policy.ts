import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Secrets } from "../Secrets.external.ts";
import { EndpointDeleted } from "./DeleteEndpoint.command.ts";
import { Endpoint } from "./Endpoint.aggregate.ts";

/** Whenever an endpoint is deleted, discard its secrets and header values. Discarding twice does nothing. */
export class Disposal extends Domain.Policy(
  "Disposal",
  { from: Endpoint, on: [EndpointDeleted] },
  { description: "Discards a deleted endpoint's signing secrets and header values." },
) {}

export const DisposalLive = Disposal.toLayer(
  Effect.gen(function* () {
    const secrets = yield* Secrets;

    return Effect.fn(function* ({ source }) {
      yield* secrets.discard({ endpointId: source.id });
    });
  }),
);
