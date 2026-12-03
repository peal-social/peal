import * as Schema from "effect/Schema";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { Kind } from "./Terms.ts";

/**
 * A follow-up, `<targetId>/<kind>`: one comment and one repost at most a
 * target, whatever rules act on it, so a post is never followed up twice
 * the same way.
 */
export const FollowUpId = Schema.String.pipe(Schema.brand("FollowUpId"));
export type FollowUpId = typeof FollowUpId.Type;

export const followUpIdOf = (targetId: PostTargetId, kind: Kind): FollowUpId =>
  FollowUpId.make(`${targetId}/${kind}`);

/** One time a follow-up became due, `<followUpId>#<attempt>`: one run of `SendFollowUp` each. */
export const AttemptId = Schema.String.pipe(Schema.brand("AttemptId"));
export type AttemptId = typeof AttemptId.Type;

export const attemptIdOf = (followUpId: FollowUpId, attempt: number): AttemptId =>
  AttemptId.make(`${followUpId}#${attempt}`);

/** A social account's UTC day, `<socialAccountId>@<YYYY-MM-DD>`: the follow-ups it carried out that day. */
export const SocialAccountDayId = Schema.String.pipe(Schema.brand("SocialAccountDayId"));
export type SocialAccountDayId = typeof SocialAccountDayId.Type;

export const socialAccountDayIdOf = (socialAccountId: string, day: string): SocialAccountDayId =>
  SocialAccountDayId.make(`${socialAccountId}@${day}`);

/** The UTC day a social account's day is, `YYYY-MM-DD`. */
export const dayOfSocialAccountDay = (id: SocialAccountDayId): string =>
  id.slice(id.lastIndexOf("@") + 1);
