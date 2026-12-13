import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropEvent } from "./DropEvent.rewrite.ts";
import { Event } from "./Event.aggregate.ts";
import { EventExpired } from "./ExpireEvent.command.ts";

/** Whenever an event expires, remove it. The rewrite id names it, so a redelivered event rewrites once. */
export class EventRemoval extends Domain.Policy(
  "EventRemoval",
  { from: Event, on: [EventExpired] },
  { description: "Removes an event once it has expired." },
) {}

export const EventRemovalLive = EventRemoval.toLayer(
  Effect.gen(function* () {
    const events = yield* Event;

    return Effect.fn(function* ({ source }) {
      yield* events
        .rewrite(source, DropEvent.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
