import * as Schema from "effect/Schema";

/**
 * An invitation's id, drawn by whoever sends it: what its link carries, and
 * what cancelling and accepting it take.
 */
export const InvitationId = Schema.String.check(
  Schema.isPattern(/^inv_[A-Za-z0-9_-]{8,64}$/u),
).pipe(Schema.brand("InvitationId"));
export type InvitationId = typeof InvitationId.Type;

/** An email address: one at sign, a dot in its domain, no space, 254 characters at most. */
export const Email = Schema.Trim.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u),
);

/** An address as an invitation keeps and compares it: in lower case. */
export const normalized = (email: string) => email.trim().toLowerCase();
