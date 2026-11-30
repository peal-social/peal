import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Endpoint } from "./Endpoint.aggregate.ts";
import { DeliveriesFailing, EndpointDisabled } from "./ReportAttempt.command.ts";

/**
 * Whenever Peal turns an endpoint off, or a delivery to it fails for good
 * (once a day), tell the members who manage webhooks, keyed by the event.
 */
export class Warning extends Domain.Policy(
  "Warning",
  { from: Endpoint, on: [EndpointDisabled, DeliveriesFailing] },
  { description: "Tells the members who manage webhooks that an endpoint was turned off or keeps failing." },
) {}

export const WarningLive = Warning.toLayer(
  Effect.gen(function* () {
    const announcements = yield* Announcements;
    return Effect.fn(function* ({ source, event, envelope }) {
      const told = { eventId: `${envelope.stream}:${envelope.seq}`, workspaceId: event.workspaceId, endpointId: source.id };
      yield* announcements.announce(
        event._tag === "EndpointDisabled"
          ? { ...told, _tag: "Disabled", reason: event.reason }
          : { ...told, _tag: "DeliveriesFailing", day: event.day },
      );
    });
  }),
);
