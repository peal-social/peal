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
export const Untracked = Schema.TaggedStruct("Untracked", { ...held, reason: UntrackReason });
export type Tracked = typeof Tracked.Type;
export type Untracked = typeof Untracked.Type;

export const PostState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Tracked,
  Untracked,
  // Its retention ended: removed with its snapshots right after.
  Schema.TaggedStruct("Expired", {}),
]);
export type PostState = typeof PostState.Type;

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

