import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { Access, maxLifetimeHours, minLifetimeHours } from "./Access.ts";
import { LinkId } from "./Link.id.ts";

/** A link made for a post: who made it, what it lets its holders do, and when it ends. */
export class LinkMade extends Domain.Event("LinkMade", {
  workspaceId: WorkspaceId,
  postId: PostId,
  access: Access,
  madeBy: UserId,
  expiresAt: Schema.DateTimeUtc,
}) {}

/** A link was counted among the post's working links. */
export class LinkCounted extends Domain.Event("LinkCounted", {
  linkId: LinkId,
  expiresAt: Schema.DateTimeUtc,
}) {}

/** A link already has this token. */
export class LinkExists extends Domain.Rejection(
  "LinkExists",
  {},
  { httpApiStatus: 409, description: "A link already has this token: make another." },
) {}

/** The post has as many working links as it may. */
export class TooManyLinks extends Domain.Rejection(
  "TooManyLinks",
  { maximum: Schema.Int },
  {
    httpApiStatus: 409,
    description: "The post has as many working links as it may: revoke one first.",
  },
) {}

/**
 * Only a person makes a link that approves: an application's would hand it
 * the approval of the posts it scheduled.
 */
export class ApprovalNeedsPerson extends Domain.Rejection(
  "ApprovalNeedsPerson",
  { postId: PostId },
  { httpApiStatus: 403, description: "Only a member in person makes a link that approves." },
) {}

/** The post went out, or was cancelled: there is nothing left to review. */
export class PostNotReviewable extends Domain.Rejection(
  "PostNotReviewable",
  { postId: PostId, status: Schema.String },
  {
    httpApiStatus: 409,
    description: "The post went out or was cancelled: there is nothing left to review.",
  },
) {}

/**
 * Make a link to one post for someone without a social account. The server
 * makes the token (256 random bits), names the link by its SHA-256
 * (`linkIdOf`), and hands the token out once, in the address's fragment:
 * the token itself never reaches the model.
 */
export class MakeLink extends Domain.Command(
  "MakeLink",
  {
    middleware: [Session, Audited],
    input: {
      linkId: LinkId,
      postId: PostId,
      access: Access,
      // Hours the link works: 14 days when null, between an hour and 90 days.
      lifetimeHours: Schema.NullOr(
        Schema.Int.check(
          Schema.isBetween({ minimum: minLifetimeHours, maximum: maxLifetimeHours }),
        ),
      ),
    },
    events: [LinkMade, LinkCounted],
    rejects: [
      MissingPermission,
      PostNotFound,
      PostNotReviewable,
      ApprovalNeedsPerson,
      TooManyLinks,
      LinkExists,
    ],
    reply: { expiresAt: Schema.DateTimeUtc },
  },
  {
    description:
      "Makes a link to one post for someone without a social account: to see it, comment, or approve it. It works 14 days unless asked otherwise, an hour to 90 days. A post has 20 working links at most. Only a member in person makes one that approves. Needs post:approve.",
  },
) {}
