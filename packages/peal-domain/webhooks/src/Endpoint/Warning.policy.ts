import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Endpoint } from "./Endpoint.aggregate.ts";
import { DeliveriesFailing, EndpointDisabled } from "./ReportAttempt.command.ts";
import { hostOf } from "./Url.ts";

/**
 * Whenever Peal turns an endpoint off, or a delivery to it fails for good
 * (once a day), tell the members who manage webhooks, keyed by the event,
 * naming the endpoint by its host.
 */
export class Warning extends Domain.Policy(
  "Warning",
  { from: Endpoint, on: [EndpointDisabled, DeliveriesFailing] },
  {
    description:
      "Tells the members who manage webhooks that an endpoint was turned off or keeps failing.",
  },
) {}

export const WarningLive = Warning.toLayer(
  Effect.gen(function* () {
    const announcements = yield* Announcements;
    const endpoints = yield* Endpoint;

    return Effect.fn(function* ({ source, event, envelope }) {
      const state = yield* endpoints.get(source);
      const told = {
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: event.workspaceId,
        endpointId: source.id,
        host: state._tag === "Registered" ? hostOf(state.listing.url) : null,
      };
      yield* announcements.announce(
        event._tag === "EndpointDisabled"
          ? { ...told, _tag: "Disabled", reason: event.reason }
          : { ...told, _tag: "DeliveriesFailing", day: event.day },
      );
    });
  }),
);
