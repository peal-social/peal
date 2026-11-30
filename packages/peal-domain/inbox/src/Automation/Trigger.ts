import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";

/**
 * Where an automation answers: the comments under one post, on every
 * account the post went out on (`Post`), or under every post of one
 * account (`Account`).
 */
export const Scope = Schema.Union([
  Schema.TaggedStruct("Post", { postId: PostId }),
  Schema.TaggedStruct("Account", { accountId: ChannelId }),
]);
export type Scope = typeof Scope.Type;

/** Whether a scope covers a comment under `postId` on `accountId`. */
export const covers = (scope: Scope, postId: string, accountId: string): boolean =>
  scope._tag === "Post" ? scope.postId === postId : scope.accountId === accountId;

/** The most replies one automation writes a UTC day, whatever its comments. */
export const maxRepliesPerDay = 25;
