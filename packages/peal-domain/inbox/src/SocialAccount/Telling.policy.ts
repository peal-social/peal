import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { MessagesTurnedOff } from "./MessagesTurnedOff.event.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/**
 * Whenever a platform withdraws a social account's grant to its direct
 * messages and the inbox turns them off, tell the members who may act,
 * keyed by the event. A member who turned them off is not told.
 */
export class SwitchTelling extends Domain.Policy(
  "SwitchTelling",
  { from: SocialAccount, on: [MessagesTurnedOff] },
  {
    description:
      "Tells the members who may act that a social account's direct messages were turned off.",
  },
) {}

export const SwitchTellingLive = SwitchTelling.toLayer(
  Effect.gen(function* () {
    const accounts = yield* SocialAccount;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event.reason === "member") return;
      const account = yield* accounts.get(source);
      if (account.workspaceId === null) return;
      yield* announcements.announce({
        _tag: "MessagesTurnedOff",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: account.workspaceId,
        occurredAt: envelope.at,
        socialAccountId: source.id,
      });
    });
  }),
);
