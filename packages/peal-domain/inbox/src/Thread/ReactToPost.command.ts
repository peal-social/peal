import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ThreadNotFound } from "../Comment/Comments.query.ts";
import { ReactionPending } from "../Comment/ReactionPending.rejection.ts";
import { ReactionUnavailable } from "../Comment/ReactionUnavailable.rejection.ts";
import { ReactionAction } from "../Platform.ts";
import { ThreadId } from "./Thread.id.ts";
import { ThreadLookup } from "./ThreadLookup.middleware.ts";

/** A member asked the social account to like or unlike a post. */
export class PostReactionRequested extends Domain.Event("PostReactionRequested", {
  action: ReactionAction,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
}) {}

/**
 * Like or unlike a post where the platform lets an app do so (Facebook,
 * Instagram via Facebook Login, X, LinkedIn, Bluesky).
 * Idempotent: asking for the state already reached records nothing.
 */
export class ReactToPost extends Domain.Command(
  "ReactToPost",
  {
    middleware: [Session, Audited, ThreadLookup],
    input: { threadId: ThreadId, action: ReactionAction },
    events: [PostReactionRequested],
    rejects: [MissingPermission, ThreadNotFound, ReactionUnavailable, ReactionPending],
  },
  {
    description:
      "Likes or unlikes a post on a supported platform (Facebook, Instagram via Facebook Login, X, LinkedIn, Bluesky). Needs inbox:reply.",
  },
) {}
