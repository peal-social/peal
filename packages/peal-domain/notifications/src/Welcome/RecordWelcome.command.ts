import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";

/**
 * The wait before each check of a new account, the first counted from its
 * start and each other from the check before: about four days and seven
 * hours in all, then the welcome is given up.
 */
export const checks: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.hours(1),
  Duration.hours(6),
  Duration.hours(24),
  Duration.hours(72),
];

/** Why no welcome goes: the account is gone, the server sends none, or the transport refused it for good. */
export const SkipReason = Schema.Literals(["readerGone", "off", "refused"]);

/** How one check ended: the welcome went, there is none to send, or it waits for the next check. */
export const WelcomeOutcome = Schema.Union([
  Schema.TaggedStruct("Sent", {}),
  Schema.TaggedStruct("Skipped", { reason: SkipReason }),
  Schema.TaggedStruct("Wait", {}),
]);
export type WelcomeOutcome = typeof WelcomeOutcome.Type;

/** The transport took the welcome. */
export class WelcomeSent extends Domain.Event("WelcomeSent", { check: Schema.Int }) {}

/** No welcome goes, and why. */
export class WelcomeSkipped extends Domain.Event("WelcomeSkipped", {
  check: Schema.Int,
  reason: SkipReason,
}) {}

/** The address is not confirmed yet, or the refusal may be put right: check `check` comes next. */
export class WelcomePostponed extends Domain.Event("WelcomePostponed", { check: Schema.Int }) {}

/** The last check passed without a welcome: none goes. */
export class WelcomeExpired extends Domain.Event("WelcomeExpired", {}) {}

/** Report how a check ended. Sent by `Welcoming`; never refused, recorded once per check. */
export class RecordWelcome extends Domain.Command(
  "RecordWelcome",
  {
    input: { userId: UserId, check: Schema.Int, outcome: WelcomeOutcome },
    events: [WelcomeSent, WelcomeSkipped, WelcomePostponed, WelcomeExpired],
  },
  { description: "Records how a check of a new account's welcome ended." },
) {}
