import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Approval } from "../Approval/Change.ts";

/**
 * A conversation: whose it is (one person in one workspace, theirs alone),
 * its title and whether a person named it, its star, how many messages it
 * holds and when the last came, and the approvals it asked for. What the
 * agent answered is not here: the session keeps its own transcript.
 */
export const Open = Schema.TaggedStruct("Open", {
  workspaceId: WorkspaceId,
  userId: UserId,
  title: Schema.NullOr(Schema.String),
  named: Schema.Boolean,
  starred: Schema.Boolean,
  messages: Schema.Int,
  startedAt: Schema.DateTimeUtc,
  lastMessageAt: Schema.NullOr(Schema.DateTimeUtc),
  approvals: Schema.Record(Schema.String, Approval),
});
export type Open = typeof Open.Type;

export const ConversationState = Schema.Union([
  Schema.TaggedStruct("Unstarted", {}),
  Open,
  Schema.TaggedStruct("Ended", { workspaceId: WorkspaceId, userId: UserId }),
]);
export type ConversationState = typeof ConversationState.Type;
