import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { registeredIn, Endpoint } from "../Endpoint/Endpoint.aggregate.ts";
import { EndpointNotEnabled } from "../Endpoint/EndpointNotEnabled.rejection.ts";
import { manageWebhooks } from "../Permissions.ts";
import { Event } from "./Event.aggregate.ts";
import { EventPublished } from "./PublishEvent.command.ts";
import { sampleOf } from "./Samples.ts";
import { EventTaken, SendTest } from "./SendTest.command.ts";

/** Publish a test event to the one endpoint asked, while it is enabled. */
export class Trial extends Domain.Decision(SendTest, {
  reads: { event: Event, endpoint: Endpoint },
  keyOf: (cmd) => ({ event: cmd.eventId, endpoint: cmd.endpointId }),
  decide: Effect.fn(function* ({ event, endpoint }, cmd, { now }) {
    yield* memberWith(manageWebhooks, cmd.workspaceId);
    const target = registeredIn(endpoint.state, cmd.endpointId, cmd.workspaceId);
    if (target._tag !== "Registered") return yield* target;
    if (target.listing.status._tag !== "Enabled")
      return yield* EndpointNotEnabled.make({ endpointId: cmd.endpointId });
    if (event.state._tag !== "Absent") return yield* EventTaken.make();

    return [
      event.record(
        EventPublished.make({
          workspaceId: cmd.workspaceId,
          occurredAt: now,
          resourceId: cmd.endpointId,
          payload:
            cmd.type === undefined
              ? { type: "webhook.test", data: { endpointId: cmd.endpointId } }
              : sampleOf(cmd.type, now),
          sample: cmd.type !== undefined,
          endpointIds: [cmd.endpointId],
        }),
      ),
    ];
  }),
}) {}
