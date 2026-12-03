import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * Where an automation answers: the comments under one post, on every
 * social account the post went out on (`Post`), or under every post of one
 * social account (`SocialAccount`).
 */
export const Scope = Schema.Union([
  Schema.TaggedStruct("Post", { postId: PostId }),
  Schema.TaggedStruct("SocialAccount", { socialAccountId: SocialAccountId }),
]);
export type Scope = typeof Scope.Type;

/** Whether a scope covers a comment under `postId` on `socialAccountId`. */
export const covers = (scope: Scope, postId: string | null, socialAccountId: string): boolean =>
  scope._tag === "Post"
    ? postId !== null && scope.postId === postId
    : scope.socialAccountId === socialAccountId;

/** The most replies one automation writes a UTC day, whatever its comments. */
export const maxRepliesPerDay = 25;
