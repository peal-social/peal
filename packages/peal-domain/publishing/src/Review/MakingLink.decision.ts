import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { isApplication, isImpersonated } from "../Approval/Admission.ts";
import { approvePosts } from "../Permissions.ts";
import { found, Post } from "../Post/Post.aggregate.ts";
import { lifetimeOf, maxOpenLinksPerPost } from "./Access.ts";
import { Link, type LinkState } from "./Link.aggregate.ts";
import {
  ApprovalNeedsPerson,
  LinkCounted,
  LinkExists,
  LinkMade,
  MakeLink,
  PostNotReviewable,
  TooManyLinks,
} from "./MakeLink.command.ts";
import { openAt, PostLinks } from "./PostLinks.aggregate.ts";
import { reviewable } from "./Reviewable.ts";

const expiryOf = (s: LinkState | ReadonlyArray<LinkState>) => {
  const link = "_tag" in s ? s : s[0];
  return { expiresAt: link?._tag === "Open" ? link.expiresAt : DateTime.makeUnsafe(0) };
};

/**
 * Make a link as one decision across the link, its post and the post's
 * working links: whoever makes it may approve the post in person (staff
 * acting as a member never do), an application never makes one that
 * approves, the post may still be reviewed, and it has fewer working links
 * than its limit.
 */
export class MakingLink extends Domain.Decision(MakeLink, {
  reads: { link: Link, post: Post, links: PostLinks },
  keyOf: (cmd) => ({ link: cmd.linkId, post: cmd.postId, links: cmd.postId }),
  decide: Effect.fn(function* ({ link, post, links }, cmd, { now }) {
    const written = found(post.state, cmd.postId);
    if (written._tag !== "Created") return yield* written;
    const actor = yield* memberWith(approvePosts, written.workspaceId);
    if (isImpersonated(actor.via))
      return yield* MissingPermission.make({ permission: approvePosts });
    if (cmd.access === "approve" && isApplication(actor.via))
      return yield* ApprovalNeedsPerson.make({ postId: cmd.postId });
    if (!reviewable(written))
      return yield* PostNotReviewable.make({ postId: cmd.postId, status: written.status._tag });
    if (link.state._tag !== "Absent") return yield* LinkExists.make();
    if (openAt(links.state, now) >= maxOpenLinksPerPost)
      return yield* TooManyLinks.make({ maximum: maxOpenLinksPerPost });

    const expiresAt = DateTime.addDuration(now, lifetimeOf(cmd.lifetimeHours));
    return [
      link.record(
        LinkMade.make({
          workspaceId: written.workspaceId,
          postId: cmd.postId,
          access: cmd.access,
          madeBy: actor.userId,
          expiresAt,
        }),
      ),
      links.record(LinkCounted.make({ linkId: cmd.linkId, expiresAt })),
    ];
  }),
  reply: ({ link }) => expiryOf(link),
}) {}
