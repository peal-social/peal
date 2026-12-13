import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Erase } from "./Erase.saga.ts";
import { WebhooksErased } from "./EraseWebhooks.command.ts";
import { Roster } from "./Roster.aggregate.ts";

/** Whenever a workspace's webhooks are erased, start removing them. One run per workspace. */
export class Erasure extends Domain.Policy(
  "Erasure",
  { from: Roster, on: [WebhooksErased] },
  { description: "Starts removing an erased workspace's endpoints, deliveries and events." },
) {}

export const ErasureLive = Erasure.toLayer(
  Effect.gen(function* () {
    const runs = yield* Erase;

    return Effect.fn(function* ({ source, event }) {
      yield* runs.start(source.id, { endpointIds: event.endpointIds });
    });
  }),
);
