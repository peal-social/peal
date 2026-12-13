import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements, type Fact } from "../Announcements.ts";
import { TokenExpired } from "../Token/ExpireToken.command.ts";
import { TokenRejected } from "../Token/RejectToken.command.ts";
import { ExpiryApproaching } from "../Token/WarnExpiry.command.ts";
import { Account } from "./Account.aggregate.ts";
import { AccountConnected } from "./AdmitAccount.command.ts";
import { AccountDisabled } from "./DisableAccount.command.ts";
import { AccountDisconnected } from "./DisconnectAccount.command.ts";
import { AccountEnabled } from "./EnableAccount.command.ts";
import { AccountMovedIn } from "./MoveAccount.command.ts";
import { AccountReconnected } from "./ReconnectAccount.command.ts";

/**
 * Whenever a social account joins, leaves, is turned off or on, needs a
 * reconnect or nears its token's end, tell the models that hear of it,
 * keyed by the event, so a second run acts once. A social account moved in
 * from another workspace is connected here; the one it was is
 * disconnected there.
 */
export class Announcing extends Domain.Policy(
  "Announcing",
  {
    from: Account,
    on: [
      AccountConnected,
      AccountMovedIn,
      AccountReconnected,
      AccountDisconnected,
      AccountDisabled,
      AccountEnabled,
      TokenRejected,
      TokenExpired,
      ExpiryApproaching,
    ],
  },
  {
    description:
      "Tells the webhooks, notifications, the inbox and analytics what became of a social account.",
  },
) {}

export const AnnouncingLive = Announcing.toLayer(
  Effect.gen(function* () {
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const told = {
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: event.workspaceId,
        occurredAt: envelope.at,
        socialAccountId: source.id,
        platform: event.platform,
      };
      const fact = ((): Fact => {
        switch (event._tag) {
          case "AccountConnected":
          case "AccountMovedIn":
            return { ...told, _tag: "Connected", reconnected: false, claim: event.claim };
          case "AccountReconnected":
            return { ...told, _tag: "Connected", reconnected: true, claim: event.claim };
          case "AccountDisconnected":
            return { ...told, _tag: "Disconnected", cause: event.cause };
          case "AccountDisabled":
            return { ...told, _tag: "Disabled" };
          case "AccountEnabled":
            return { ...told, _tag: "Enabled" };
          case "TokenRejected":
            return { ...told, _tag: "ReconnectNeeded", cause: event.cause };
          case "TokenExpired":
            return { ...told, _tag: "ReconnectNeeded", cause: "expired" };
          case "ExpiryApproaching":
            return { ...told, _tag: "Expiring", expiresAt: event.expiresAt };
        }
      })();
      yield* announcements.announce(fact);
    });
  }),
);
