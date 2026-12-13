import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Delivery } from "../Delivery/Delivery.aggregate.ts";
import { DeliveryIndex } from "../Delivery/DeliveryIndex.ts";
import { DropDelivery } from "../Delivery/DropDelivery.rewrite.ts";
import { DropEvent } from "../Event/DropEvent.rewrite.ts";
import { Event } from "../Event/Event.aggregate.ts";
import { Secrets } from "../Secrets.external.ts";
import { DropEndpoint } from "./DropEndpoint.rewrite.ts";
import { DropRoster } from "./DropRoster.rewrite.ts";
import { Endpoint } from "./Endpoint.aggregate.ts";
import { EndpointId } from "./Endpoint.id.ts";
import { Roster } from "./Roster.aggregate.ts";

/**
 * Removes what an erased workspace had of webhooks, step by step:
 *
 * 1. `endpoint/<id>`, for each endpoint it had: the endpoint's history,
 *    then its secrets and header values.
 * 2. `deliveries`: every delivery in its log and the event each carried,
 *    rows included.
 * 3. `roster`: the roster, and with it the list members read.
 *
 * Nothing of it names a person: event data holds ids, states, codes,
 * instants and permalinks. A delivery still running finds itself gone at
 * its next attempt and stops.
 */
export class Erase extends Domain.Saga(
  "Erase",
  { key: WorkspaceId, input: { endpointIds: Schema.Array(EndpointId) } },
  { description: "Removes an erased workspace's endpoints, secrets, deliveries and events." },
) {}

export const EraseLive = Erase.toLayer(
  Effect.gen(function* () {
    const endpoints = yield* Endpoint;
    const rosters = yield* Roster;
    const deliveries = yield* Delivery;
    const events = yield* Event;
    const index = yield* DeliveryIndex;
    const secrets = yield* Secrets;

    return Effect.fn(function* ({ key, endpointIds }) {
      for (const endpointId of endpointIds) {
        yield* Activity.make({
          name: `endpoint/${endpointId}`,
          execute: Effect.gen(function* () {
            const endpointRewrite = yield* endpoints.rewrite(endpointId, DropEndpoint.make());
            yield* endpoints.rewritten(endpointRewrite);
            yield* secrets.discard({ endpointId });
          }).pipe(Effect.orDie),
        });
      }
      yield* Activity.make({
        name: "deliveries",
        execute: Effect.gen(function* () {
          const all = yield* index.ofWorkspace(key);
          for (const eventId of new Set(all.map((one) => one.eventId))) {
            const eventRewrite = yield* events.rewrite(eventId, DropEvent.make());
            yield* events.rewritten(eventRewrite);
          }
          for (const { deliveryId } of all) {
            const deliveryRewrite = yield* deliveries.rewrite(deliveryId, DropDelivery.make());
            yield* deliveries.rewritten(deliveryRewrite);
          }
        }).pipe(Effect.orDie),
      });
      yield* Activity.make({
        name: "roster",
        execute: Effect.gen(function* () {
          const rosterRewrite = yield* rosters.rewrite(key, DropRoster.make());
          yield* rosters.rewritten(rosterRewrite);
        }).pipe(Effect.orDie),
      });
    });
  }),
);
