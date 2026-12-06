import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostSourceAddedLater } from "../Metrics.ts";
import { Platform } from "../Platform.ts";
import { UntrackReason } from "./UntrackPost.command.ts";

const held = {
  workspaceId: WorkspaceId,
  postId: Schema.NullOr(PostId),
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformPostId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  source: PostSourceAddedLater,
  // When its metrics were last counted: the due time of that turn.
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
};

/**
 * How many reads in a row must find a post missing before it is removed: a
 * platform can answer missing for a post still settling after it went
 * live, or for a permission it lacks for a while.
 */
export const missingReadsToRemove = 3;

export const Tracked = Schema.TaggedStruct("Tracked", {
  ...held,
  next: Schema.DateTimeUtc,
  // How many of its last reads in a row found it missing; none once a read finds anything else.
  missing: Schema.optionalKey(Schema.Int),
});
// `settled`: set once it settled, for `Settling` to drop it; terminal until dropped so a late move or
// removal cannot revive a post that `Settling` is about to delete. `since`: the event that untracked it,
// which only its own settle deadline names.
const settled = {
  settled: Schema.optionalKey(Schema.Boolean),
  since: Schema.optionalKey(Schema.Int),
};

export const Untracked = Schema.TaggedStruct("Untracked", {
  ...held,
  reason: UntrackReason,
  ...settled,
});
export type Tracked = typeof Tracked.Type;
export type Untracked = typeof Untracked.Type;

export const PostState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Tracked,
  Untracked,
  // Removed from its platform before it was tracked: never tracked, until it settles past any window it had.
  Schema.TaggedStruct("Removed", settled),
]);
export type PostState = typeof PostState.Type;

/** Whether the post is gone from its platform: it is never tracked again. */
export const isRemoved = (s: PostState): boolean =>
  s._tag === "Removed" || (s._tag === "Untracked" && s.reason === "removed");

/** Whether the post settled and is ready for `Settling` to drop it: terminal until dropped. */
export const isSettled = (s: PostState): boolean =>
  (s._tag === "Untracked" || s._tag === "Removed") && s.settled === true;

export const isHeld = (s: PostState): s is Tracked | Untracked =>
  s._tag === "Tracked" || s._tag === "Untracked";

export const fieldsOf = (s: Tracked | Untracked) => ({
  workspaceId: s.workspaceId,
  postId: s.postId,
  socialAccountId: s.socialAccountId,
  platform: s.platform,
  platformPostId: s.platformPostId,
  permalink: s.permalink,
  publishedAt: s.publishedAt,
  source: s.source,
  refreshedAt: s.refreshedAt,
});
