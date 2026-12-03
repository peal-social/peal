import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { approvePosts } from "../Permissions.ts";
import { Access } from "./Access.ts";
import { LinkId } from "./Link.id.ts";
import { LinkPage } from "./LinkPage.view.ts";

/**
 * One review link of a post, as its workspace's members see it: what it
 * lets its holders do, who made it, when it ends, and whether it was
 * revoked or ran out (`closed`; null while it works, though a link past
 * `expiresAt` works no more whether or not its end was recorded).
 */
export const LinkEntry = Schema.Struct({
  linkId: LinkId,
  access: Access,
  madeBy: UserId,
  expiresAt: Schema.DateTimeUtc,
  closed: Schema.NullOr(Schema.Literals(["expired", "revoked"])),
});
export type LinkEntry = typeof LinkEntry.Type;

/**
 * A post's review links, oldest first, the ended ones too. A link's id is
 * the digest of its token, which a visitor's request names: whoever reads
 * it could act through the link, so only a member who may make and revoke
 * links reads them (post:approve). A post with no link reads empty.
 */
export class PostLinkList extends Domain.View(
  "PostLinkList",
  {
    from: [LinkPage],
    key: PostId,
    keyOf: {
      LinkPage: ({ state }) =>
        state === null || state._tag === "Absent" ? undefined : state.postId,
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({
      workspaceId: Schema.NullOr(WorkspaceId),
      links: Schema.Array(LinkEntry),
    }),
    initial: { workspaceId: null, links: [] },
    evolve: {
      LinkPage: (v, _, { source, state, at }) => {
        if (state === null || state._tag === "Absent") return v;
        const linkId = LinkId.make(source.id);
        const before = v.links.find((link) => link.linkId === linkId);
        const entry: LinkEntry =
          state._tag === "Open"
            ? {
                linkId,
                access: state.access,
                madeBy: state.madeBy,
                expiresAt: state.expiresAt,
                closed: null,
              }
            : {
                linkId,
                access: state.access,
                madeBy: state.madeBy,
                // A link is made before it ends: `at` only for a history that lost its start.
                expiresAt: before?.expiresAt ?? at,
                closed: state.reason,
              };
        return {
          workspaceId: state.workspaceId,
          links:
            before === undefined
              ? [...v.links, entry]
              : v.links.map((link) => (link.linkId === linkId ? entry : link)),
        };
      },
    },
  },
  {
    description:
      "A post's review links, oldest first: what each lets its holders do, who made it, when it ends, and whether it was revoked or ran out. Needs post:approve.",
  },
) {}

/** A member of the post's workspace with post:approve; a post with no link reads empty. */
export const PostLinkListLive = PostLinkList.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      if (state === null || state.workspaceId === null) return;
      yield* memberWith(approvePosts, state.workspaceId);
    }),
  ),
);
