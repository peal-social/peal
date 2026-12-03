import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * How a social account's turn ended: `counted` (its metrics, saved), `empty` (the
 * platform told nothing: no empty day is kept), `paused` (turned off,
 * needs reconnecting, does not allow reading, or left and not yet
 * announced), `unpaid` (no room in a billed platform's allowance), each
 * refreshed again a day later; `putOff`, an hour later; `unsupported`
 * (Peal reads nothing on it), a week later, as a later release may.
 */
export const SocialAccountResult = Schema.Literals([
  "counted",
  "empty",
  "paused",
  "unpaid",
  "putOff",
  "unsupported",
]);
export type SocialAccountResult = typeof SocialAccountResult.Type;

/** A social account's turn due at `due` ended as `result`; refreshed next at `next`. */
export class SocialAccountRefreshed extends Domain.Event("SocialAccountRefreshed", {
  due: Schema.DateTimeUtc,
  result: SocialAccountResult,
  next: Schema.DateTimeUtc,
}) {}

/**
 * Record how a social account's turn due at `due` ended. `SocialAccountRefresh` sends
 * it, and saves the metrics only when the reply says this turn counted and
 * the social account is still in its workspace.
 */
export class RecordSocialAccountRefresh extends Domain.Command(
  "RecordSocialAccountRefresh",
  {
    input: {
      socialAccountId: SocialAccountId,
      due: Schema.DateTimeUtc,
      result: SocialAccountResult,
    },
    events: [SocialAccountRefreshed],
    reply: { refreshedAt: Schema.NullOr(Schema.DateTimeUtc), tracked: Schema.Boolean },
  },
  { description: "Records how a social account's refresh ended, and when it is refreshed next." },
) {}
