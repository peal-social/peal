import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ExpireLink, LinkExpired } from "./ExpireLink.command.ts";
import { Link } from "./Link.aggregate.ts";
import type { LinkId } from "./Link.id.ts";
import { LinkMade } from "./MakeLink.command.ts";
import { PostLinks, UncountLink } from "./PostLinks.aggregate.ts";
import { LinkRevoked } from "./RevokeLink.command.ts";

/** The command id of a link's deadline: one per link. */
export const expiryOf = (linkId: LinkId): string => `expire:${linkId}`;

/**
 * Whenever a link is made, arm its end at its time; whenever it ends,
 * revoked or expired, disarm the deadline and stop counting it among its
 * post's working links. No cron scans for links past their time.
 */
export class Expiry extends Domain.Policy(
  "Expiry",
  { from: Link, on: [LinkMade, LinkRevoked, LinkExpired] },
  { description: "Ends a link when its time runs out, and stops counting a link that ended." },
) {}

export const ExpiryLive = Expiry.toLayer(
  Effect.gen(function* () {
    const links = yield* Link;
    const counts = yield* PostLinks;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "LinkMade") {
        yield* links.schedule(ExpireLink.make({ linkId: source.id }), {
          at: event.expiresAt,
          commandId: expiryOf(source.id),
        });
        return;
      }
      if (event._tag === "LinkRevoked") {
        yield* links
          .unschedule(source.id, expiryOf(source.id))
          .pipe(
            Effect.catchTag(
              ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
              () => Effect.void,
            ),
          );
      }
      const link = yield* links.get(source);
      if (link._tag === "Absent") return;
      yield* counts.send(UncountLink.make({ postId: link.postId, linkId: source.id }));
    });
  }),
);
