import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { ReplyId } from "./Reply.id.ts";

/**
 * A reply to a comment is written and on its way: `Delivery` sends it,
 * once. The first event of a comment's history carries where the comment
 * lives, so the comment knows its workspace without its text.
 */
export class ReplyWritten extends Domain.Event("ReplyWritten", {
  replyId: ReplyId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
  text: Schema.String,
  authorId: Schema.NullOr(UserId),
  automationId: Schema.NullOr(AutomationId),
  attachmentUrl: Schema.optionalKey(Schema.String),
}) {}
