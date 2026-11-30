import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";

/**
 * How an account's turn ended: `counted` (its metrics, saved), `empty` (the
 * platform told nothing: no empty day is kept), `paused` (turned off,
 * needs reconnecting, does not allow reading, or left and not yet
 * announced), `unpaid` (no room in a billed platform's allowance), each
 * refreshed again a day later; `putOff`, an hour later; `unsupported`
 * (Peal reads nothing on it), a week later, as a later release may.
 */
export const AccountResult = Schema.Literals(["counted", "empty", "paused", "unpaid", "putOff", "unsupported"]);
export type AccountResult = typeof AccountResult.Type;

/** An account's turn due at `due` ended as `result`; refreshed next at `next`. */
export class AccountRefreshed extends Domain.Event("AccountRefreshed", {
  due: Schema.DateTimeUtc,
  result: AccountResult,
  next: Schema.DateTimeUtc,
}) {}

/**
 * Record how an account's turn due at `due` ended. `AccountRefresh` sends
 * it, and saves the metrics only when the reply says this turn counted and
 * the account is still in its workspace.
 */
export class RecordAccountRefresh extends Domain.Command(
  "RecordAccountRefresh",
  {
    input: { accountId: ChannelId, due: Schema.DateTimeUtc, result: AccountResult },
    events: [AccountRefreshed],
    reply: { refreshedAt: Schema.NullOr(Schema.DateTimeUtc), tracked: Schema.Boolean },
  },
  { description: "Records how an account's refresh ended, and when it is refreshed next." },
) {}
