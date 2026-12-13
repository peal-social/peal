import * as Schema from "effect/Schema";
import { awaitsReconnect } from "../Notice/Audience.ts";
import { categoryOf } from "../Notice/Category.ts";
import type { Kind } from "../Notice/Kind.ts";

/**
 * Which notices a person also receives by email, one choice per category,
 * and the weekly digest, which no notice carries.
 */
export const Email = Schema.Struct({
  automations: Schema.Boolean,
  socialAccountReconnect: Schema.Boolean,
  comments: Schema.Boolean,
  feedStopped: Schema.Boolean,
  postFailed: Schema.Boolean,
  postPublished: Schema.Boolean,
  postReview: Schema.Boolean,
  postUnconfirmed: Schema.Boolean,
  recyclingEnded: Schema.Boolean,
  webhookFailing: Schema.Boolean,
  weeklyDigest: Schema.Boolean,
});
export type Email = typeof Email.Type;

/** Some email choices to change; the others stay as they are. */
export const EmailChange = Schema.Struct({
  automations: Schema.optionalKey(Schema.Boolean),
  socialAccountReconnect: Schema.optionalKey(Schema.Boolean),
  comments: Schema.optionalKey(Schema.Boolean),
  feedStopped: Schema.optionalKey(Schema.Boolean),
  postFailed: Schema.optionalKey(Schema.Boolean),
  postPublished: Schema.optionalKey(Schema.Boolean),
  postReview: Schema.optionalKey(Schema.Boolean),
  postUnconfirmed: Schema.optionalKey(Schema.Boolean),
  recyclingEnded: Schema.optionalKey(Schema.Boolean),
  webhookFailing: Schema.optionalKey(Schema.Boolean),
  weeklyDigest: Schema.optionalKey(Schema.Boolean),
});
export type EmailChange = typeof EmailChange.Type;

/**
 * Until a person chooses: email for what needs them (a post that failed or
 * may not have gone out, a social account to reconnect, a review, a rule or feed
 * that stopped what they expect to go on, a webhook endpoint failing), not
 * for posts that went out as planned nor for comments, which the app shows,
 * nor the weekly digest.
 */
export const defaultEmail: Email = {
  automations: true,
  socialAccountReconnect: true,
  comments: false,
  feedStopped: true,
  postFailed: true,
  postPublished: false,
  postReview: true,
  postUnconfirmed: true,
  recyclingEnded: true,
  webhookFailing: true,
  weeklyDigest: false,
};

/** The choices after a change: only what it names moves. */
export const changed = (email: Email, change: EmailChange): Email => ({
  automations: change.automations ?? email.automations,
  socialAccountReconnect: change.socialAccountReconnect ?? email.socialAccountReconnect,
  comments: change.comments ?? email.comments,
  feedStopped: change.feedStopped ?? email.feedStopped,
  postFailed: change.postFailed ?? email.postFailed,
  postPublished: change.postPublished ?? email.postPublished,
  postReview: change.postReview ?? email.postReview,
  postUnconfirmed: change.postUnconfirmed ?? email.postUnconfirmed,
  recyclingEnded: change.recyclingEnded ?? email.recyclingEnded,
  webhookFailing: change.webhookFailing ?? email.webhookFailing,
  weeklyDigest: change.weeklyDigest ?? email.weeklyDigest,
});

/** Whether a person wants the kind by email: always for those no choice covers, never for the app's alone. */
export const wantsEmail = (email: Email, kind: Kind): boolean => {
  const category = categoryOf(kind);
  if (category === "always") return true;
  if (category === "never") return false;
  return email[category];
};

/**
 * Whether a reader is emailed the kind when it is told: as `wantsEmail`
 * says, except a post that awaits a reconnection, for a reader who may
 * reconnect the social account and gets its reconnect emails: the social account's own
 * notice tells them once per break, where one per post would follow for
 * every post the broken social account held.
 */
export const emailedTo = (email: Email, kind: Kind, mayReconnect: boolean): boolean =>
  !(awaitsReconnect(kind) && mayReconnect && email.socialAccountReconnect) &&
  wantsEmail(email, kind);
