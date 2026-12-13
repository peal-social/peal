import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Connection } from "./Connection.aggregate.ts";
import { ReconnectNeeded } from "./RejectToken.command.ts";

/** Whenever a network refuses a person's sign-in, tell that person, keyed by the event. */
export class ReconnectTelling extends Domain.Policy(
  "ReconnectTelling",
  { from: Connection, on: [ReconnectNeeded] },
  { description: "Tells the person whose sign-in an ad network refused to sign in again." },
) {}

export const ReconnectTellingLive = ReconnectTelling.toLayer(
  Effect.gen(function* () {
    const connections = yield* Connection;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, envelope }) {
      const connection = yield* connections.get(source);
      if (connection._tag !== "SignedIn") return;
      yield* announcements.announce({
        _tag: "ReconnectNeeded",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: connection.workspaceId,
        occurredAt: envelope.at,
        network: connection.network,
        userId: connection.userId,
      });
    });
  }),
);
