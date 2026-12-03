import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { FingerprintKept } from "../Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../Duplicates/Fingerprints.aggregate.ts";
import { Link } from "../Review/Link.aggregate.ts";
import { LinkId } from "../Review/Link.id.ts";
import type { LinkMade } from "../Review/MakeLink.command.ts";

export const PostTracesState = Schema.Struct({
  links: Schema.Array(LinkId),
  fingerprints: Schema.Array(SocialAccountId),
});
export type PostTracesState = typeof PostTracesState.Type;

const added = <A>(list: ReadonlyArray<A>, id: A): ReadonlyArray<A> =>
  list.includes(id) ? list : [...list, id];

/**
 * What a post left beside its own history, by id, ended links too: its
 * review links, and the social accounts whose fingerprints hold what it
 * sent. What a workspace's erasure removes with the post. Internal.
 */
export class PostTraces extends Domain.View(
  "PostTraces",
  {
    from: [Link, Fingerprints],
    key: PostId,
    keyOf: {
      LinkMade: ({ event }) => event.postId,
      FingerprintKept: ({ event }) => event.postId,
    },
    state: PostTracesState,
    initial: { links: [], fingerprints: [] },
    evolve: {
      LinkMade: (s, _: LinkMade, { source }) => ({
        ...s,
        links: added(s.links, LinkId.make(source.id)),
      }),
      FingerprintKept: (s, _: FingerprintKept, { source }) => ({
        ...s,
        fingerprints: added(s.fingerprints, SocialAccountId.make(source.id)),
      }),
    },
  },
  {
    description:
      "Each post's review links and the social accounts whose fingerprints hold it: what its workspace's erasure removes.",
  },
) {}
