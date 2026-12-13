import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { LinkCreated } from "./CreateLink.command.ts";
import { DropLink } from "./DropLink.rewrite.ts";
import { ExpireLink, LinkExpired } from "./ExpireLink.command.ts";
import { ForgetLink, LinkForgotten } from "./ForgetLink.command.ts";
import { LinkSlots } from "./LinkSlots.aggregate.ts";
import { LinkCompleted } from "./RecordLinkConnection.command.ts";
import { ReleaseLinkSlot } from "./ReleaseLinkSlot.command.ts";
import { LinkRevoked } from "./RevokeLink.command.ts";
import { retention } from "./Rules.ts";

/**
 * A link's deadlines, with no cron: whenever one is made, arm its expiry;
 * whenever one is over (used up, taken back or run out), free its place
 * and arm its removal 30 days later; when that comes, remove it. Ids name
 * the link, so a redelivered event does each once.
 */
export class LinkLifetime extends Domain.Policy(
  "LinkLifetime",
  { from: ConnectLink, on: [LinkCreated, LinkCompleted, LinkRevoked, LinkExpired, LinkForgotten] },
  {
    description:
      "Expires connect links, frees the place of those over, and removes them 30 days later.",
  },
) {}

export const LinkLifetimeLive = LinkLifetime.toLayer(
  Effect.gen(function* () {
    const links = yield* ConnectLink;
    const slots = yield* LinkSlots;

    return Effect.fn(function* ({ source, event }) {
      const linkId = source.id;
      yield* Match.value(event).pipe(
        Match.tag("LinkCreated", (created) =>
          links.schedule(ExpireLink.make({ linkId }), {
            at: created.expiresAt,
            commandId: `expire:${linkId}`,
          }),
        ),
        Match.tag("LinkForgotten", () =>
          links
            .rewrite(source, DropLink.make(), { rewriteId: `drop:${linkId}` })
            .pipe(Effect.orDie),
        ),
        Match.tag("LinkCompleted", "LinkRevoked", "LinkExpired", (ended) =>
          slots.send(ReleaseLinkSlot.make({ workspaceId: ended.workspaceId, linkId })).pipe(
            Effect.flatMap(() =>
              links.schedule(ForgetLink.make({ linkId }), {
                after: retention,
                commandId: `forget:${linkId}`,
              }),
            ),
          ),
        ),
        Match.exhaustive,
      );
    });
  }),
);
