import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { ReplyId } from "./Reply.id.ts";

// From packages/peal-server/src/engagement/domain/reply.ts and reply-text.ts on main.

/** The longest reply, in characters, whatever the platform; each platform may take less (`Facts.maxLength`). */
export const maxReplyLength = 5_000;

/**
 * Why a reply did not go out. Each means the platform shows nothing:
 *
 * - `socialAccountUnavailable`: the social account was disconnected or turned off.
 * - `reconnectNeeded`: the platform refuses the social account's token.
 * - `rateLimited`: the platform asked the social account to slow down.
 * - `platformUnavailable`: the platform did not answer, or failed, or the
 *   social accounts' gate did not take the call.
 * - `commentGone`: the comment is no longer on the platform.
 * - `reviewGone`: the review is no longer on the platform.
 * - `refused`: the platform refused the reply (its author limited who may
 *   answer, or the text is not allowed there).
 * - `tooLong`: the platform refused it as too long.
 * - `notSent`: its outcome was unknown, and a member found it never went
 *   out (a review's: a read found the location's reply is not it).
 * - `limitReached`: billing has no room for another outbound message.
 * - `stranded`: an hour after it was written its call had not started; it
 *   never will.
 * - `messagesOff`: a message or a private reply, and the social account's
 *   messages were turned off before it set out.
 * - `windowClosed`: the platform's window to answer the person had shut.
 * - `conversationGone`: the conversation is no longer on the platform.
 * - `alreadyAnswered`: the comment had its one private reply already, sent
 *   from somewhere else.
 *
 * Persisted: add, never rename.
 */
export const FailureReason = Schema.Literals([
  "socialAccountUnavailable",
  "reconnectNeeded",
  "rateLimited",
  "platformUnavailable",
  "commentGone",
  "reviewGone",
  "refused",
  "tooLong",
  "notSent",
  "limitReached",
  "stranded",
  "messagesOff",
  "windowClosed",
  "conversationGone",
  "alreadyAnswered",
]);
export type FailureReason = typeof FailureReason.Type;

/** Status of a single-step inbox action (moderation, reaction, pin, or review withdrawal). */
export const ActionStatus = Schema.Union([
  Schema.TaggedStruct("Pending", {}),
  Schema.TaggedStruct("Done", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Failed", { at: Schema.DateTimeUtc, reason: FailureReason }),
]);

/**
 * Why Peal cannot tell whether a reply went out: no answer came back
 * (`noResponse`), the call was cut short and the platform could not say
 * afterwards (`interrupted`), or a bug broke the call after the request may
 * have left (`adapterFailure`). Persisted: add, never rename.
 */
export const Doubt = Schema.Literals(["noResponse", "interrupted", "adapterFailure"]);
type Doubt = typeof Doubt.Type;

/**
 * Whether a reply, a private reply or a message that failed for `reason`
 * may have a claim its refund gives back. Billing refused the claim of one
 * that failed `limitReached`, and its run never claims again: nothing to
 * give back. Any other may hold one, a `stranded` one's run included,
 * claimed already or still to claim: `Allowance.release` gives back only
 * what its claim counted, whichever comes first.
 */
export const refundsOnFailure = (reason: FailureReason): boolean => reason !== "limitReached";

/** How a call to send a reply ended, as the platform's adapter tells it. */
export const Outcome = Schema.Union([
  Schema.TaggedStruct("Sent", {
    platformReplyId: Schema.String,
    permalink: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
  Schema.TaggedStruct("Unconfirmed", { reason: Doubt }),
]);
export type Outcome = typeof Outcome.Type;

/**
 * Where a reply stands:
 *
 * - `Pending`: written, on its way. `attemptedAt` is when a run set out to
 *   call the platform, recorded before the call: from then on the call may
 *   have left, so a later run looks the reply up and never sends it again.
 * - `Sent`: on the platform (`platformReplyId` null when a member confirmed
 *   it by hand).
 * - `Failed`: never went out.
 * - `Unconfirmed`: may be on the platform; never sent again, a member checks.
 */
export const ReplyStatus = Schema.Union([
  Schema.TaggedStruct("Pending", { attemptedAt: Schema.NullOr(Schema.DateTimeUtc) }),
  Schema.TaggedStruct("Sent", {
    at: Schema.DateTimeUtc,
    platformReplyId: Schema.NullOr(Schema.String),
    permalink: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Failed", { at: Schema.DateTimeUtc, reason: FailureReason }),
  Schema.TaggedStruct("Unconfirmed", { at: Schema.DateTimeUtc, reason: Doubt }),
]);
export type ReplyStatus = typeof ReplyStatus.Type;

/**
 * A public answer to a comment, sent as the social account. Its text is what a
 * member or an automation wrote, the workspace's own words; the comment it
 * answers is never copied here.
 */
export const Reply = Schema.Struct({
  replyId: ReplyId,
  text: Schema.String,
  /** The member who wrote it, or who started the automation; null for an API key's. */
  authorId: Schema.NullOr(UserId),
  automationId: Schema.NullOr(AutomationId),
  /** Optional follow-up public comment reply template queued once an `after_dm` private reply succeeds. */
  followUpReplyText: Schema.optionalKey(Schema.String),
  writtenAt: Schema.DateTimeUtc,
  status: ReplyStatus,
});
export type Reply = typeof Reply.Type;

/** Whether a reply is on its way or in doubt: then no other reply to its comment may start. */
export const blocks = (reply: Reply): boolean =>
  reply.status._tag === "Pending" || reply.status._tag === "Unconfirmed";

/** A web address, or null: a platform's permalink is kept only when it is one. */
export const webAddress = (value: string | null): string | null =>
  value !== null && /^https?:\/\/[^\s]+$/u.test(value) ? value : null;
