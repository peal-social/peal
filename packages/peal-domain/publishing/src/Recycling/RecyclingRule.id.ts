import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/** A recycling rule: it makes a source post repeat. */
export const RecyclingRuleId = Schema.String.pipe(Schema.brand("RecyclingRuleId"));
export type RecyclingRuleId = typeof RecyclingRuleId.Type;

/** The command id an occurrence is sent under: a second run answers the first post and makes no other. */
export const occurrenceCommandOf = (ruleId: RecyclingRuleId, occurrence: number): string =>
  `recycle:${ruleId}:${occurrence}`;

/** The post an occurrence makes, `<ruleId>/occurrence/<n>`, derived so a second run names the same one. */
export const occurrencePostOf = (ruleId: RecyclingRuleId, occurrence: number): PostId =>
  PostId.make(`${ruleId}/occurrence/${occurrence}`);

/** Whether a post is an occurrence a rule made: such a post repeats no further. */
export const isOccurrence = (postId: PostId): boolean => postId.includes("/occurrence/");

/** The target an occurrence has on its source's `index`-th social account. */
export const occurrenceTargetOf = (postId: PostId, index: number): PostTargetId =>
  PostTargetId.make(`${postId}/target/${index}`);

/** The command id of a rule's deadline: one per rule, so arming it again replaces it. */
export const deadlineOf = (ruleId: RecyclingRuleId): string => `recycle:${ruleId}`;
