import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { PostUntracked } from "./UntrackPost.command.ts";

/**
 * A post's refresh is due: `PostRefresh` reads it through its social account's
 * gate. It carries what the read needs, ids only.
 */
export class PostRefreshDue extends Domain.Event("PostRefreshDue", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformPostId: Schema.String,
  due: Schema.DateTimeUtc,
}) {}

/**
 * The deadline of a post's next refresh, scheduled by `PostDeadlines` under
 * `refresh:<targetId>`, so each new one replaces the last. It records
 * nothing unless the post is still tracked and this is its refresh due
 * now; one so late past the post's window ends the tracking instead.
 */
export class RefreshPost extends Domain.Command(
  "RefreshPost",
  {
    input: { targetId: PostTargetId, due: Schema.DateTimeUtc },
    events: [PostRefreshDue, PostUntracked],
  },
  { description: "A post's refresh is due." },
) {}
