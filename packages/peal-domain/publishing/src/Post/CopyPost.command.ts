import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostCreated, PostExists } from "./CreatePost.command.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";

/** The target a copy has on one social account: one per copy and social account. */
export const copiedTargetOf = (postId: PostId, socialAccountId: SocialAccountId): PostTargetId =>
  PostTargetId.make(`${postId}/${socialAccountId}`);

/**
 * Make a draft of one of the workspace's posts, whatever became of it:
 * what it says (each part, its files, its own text on some social accounts,
 * its poll) and the social accounts it goes to, with their options, but
 * those dropped from it. The copy is a new draft, written by whoever asks,
 * with no time, approval or tag; it is checked as a draft is.
 */
export class CopyPost extends Domain.Command(
  "CopyPost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, fromPostId: PostId, workspaceId: WorkspaceId },
    events: [PostCreated],
    rejects: [MissingPermission, PostNotFound, PostExists],
    reply: Standing,
  },
  {
    description:
      "Makes a draft of one of the workspace's posts under a new id: its content and social accounts, with their options, but those dropped from it; no time, approval or tag. Needs post:read and post:create.",
  },
) {}
