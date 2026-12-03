import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { LinkId } from "./Link.id.ts";
import { LinkCounted } from "./MakeLink.command.ts";

/** A link ended: it no longer counts among the post's working links. */
export class LinkUncounted extends Domain.Event("LinkUncounted", { linkId: LinkId }) {}

/** Stop counting a link that ended. Sent by `Expiry`; one not counted changes nothing. */
export class UncountLink extends Domain.Command(
  "UncountLink",
  { input: { postId: PostId, linkId: LinkId }, events: [LinkUncounted] },
  { description: "Stops counting a link that ended among its post's working links." },
) {}

export const PostLinksState = Schema.Struct({
  links: Schema.Array(Schema.Struct({ linkId: LinkId, expiresAt: Schema.DateTimeUtc })),
});
export type PostLinksState = typeof PostLinksState.Type;

/**
 * A post's working links, each with when it ends: every decision that makes
 * a link for the post reads it, so the post never has more than its limit
 * working at once, however many members make one at the same moment. A
 * link past its time counts no more, whether or not its end was recorded.
 */
export class PostLinks extends Domain.Aggregate(
  "PostLinks",
  {
    id: PostId,
    state: PostLinksState,
    initial: { links: [] },
    events: [LinkCounted],
    commands: [UncountLink],
    keyOf: (command) => command.postId,
    decide: {
      UncountLink: (s, cmd) =>
        s.links.some((link) => link.linkId === cmd.linkId)
          ? [LinkUncounted.make({ linkId: cmd.linkId })]
          : [],
    },
    evolve: {
      LinkCounted: (s, e, { at }) => ({
        links: [
          ...s.links.filter((link) => DateTime.isLessThan(at, link.expiresAt)),
          { linkId: e.linkId, expiresAt: e.expiresAt },
        ],
      }),
      LinkUncounted: (s, e) => ({ links: s.links.filter((link) => link.linkId !== e.linkId) }),
    },
  },
  { description: "A post's working review links, and when each ends." },
) {}

/** How many of the post's links still work at `now`. */
export const openAt = (s: PostLinksState, now: DateTime.Utc): number =>
  s.links.filter((link) => DateTime.isLessThan(now, link.expiresAt)).length;
