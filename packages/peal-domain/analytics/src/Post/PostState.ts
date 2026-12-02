import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { UntrackReason } from "./UntrackPost.command.ts";

const held = {
  workspaceId: WorkspaceId,
  postId: PostId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformPostId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  // When its metrics were last counted: the due time of that turn.
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
};

export const Tracked = Schema.TaggedStruct("Tracked", { ...held, next: Schema.DateTimeUtc });
// Set once it settled, for `Settling` to drop it; whatever it records after clears it, and it settles again later.
const settled = { settled: Schema.optionalKey(Schema.Boolean) };

export const Untracked = Schema.TaggedStruct("Untracked", { ...held, reason: UntrackReason, ...settled });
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
export const isRemoved = (s: PostState): boolean => s._tag === "Removed" || (s._tag === "Untracked" && s.reason === "removed");

/** Whether the post settled and nothing changed it since: `Settling` drops only such a post. */
export const isSettled = (s: PostState): boolean => (s._tag === "Untracked" || s._tag === "Removed") && s.settled === true;

export const isHeld = (s: PostState): s is Tracked | Untracked => s._tag === "Tracked" || s._tag === "Untracked";

export const fieldsOf = (s: Tracked | Untracked) => ({
  workspaceId: s.workspaceId,
  postId: s.postId,
  socialAccountId: s.socialAccountId,
  platform: s.platform,
  platformPostId: s.platformPostId,
  permalink: s.permalink,
  publishedAt: s.publishedAt,
  refreshedAt: s.refreshedAt,
});

