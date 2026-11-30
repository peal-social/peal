import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import * as Schema from "effect/Schema";

/** It is time for check `check` of the account: `Welcoming` looks at it and sends the welcome if it may. */
export class WelcomeDue extends Domain.Event("WelcomeDue", { check: Schema.Int }) {}

/**
 * The account's next check is due. Scheduled by `WelcomeTiming`; never
 * refused, and records nothing for a check that is not the one waited for.
 */
export class CheckWelcome extends Domain.Command(
  "CheckWelcome",
  { input: { userId: UserId, check: Schema.Int }, events: [WelcomeDue] },
  { description: "Makes a new account's next welcome check due." },
) {}
