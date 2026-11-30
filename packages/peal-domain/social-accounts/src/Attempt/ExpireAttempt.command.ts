import * as Domain from "@alchemy.run/domain";
import { AttemptId } from "./Attempt.id.ts";

/** The member did not come back in time: the sign-in can no longer be finished, and is removed. */
export class AttemptExpired extends Domain.Event("AttemptExpired", {}) {}

/**
 * The deadline of a sign-in, armed by `AttemptLifetime` at its expiry.
 * Never refused; one finished meanwhile records nothing.
 */
export class ExpireAttempt extends Domain.Command(
  "ExpireAttempt",
  {
    input: { attemptId: AttemptId },
    events: [AttemptExpired],
  },
  { description: "Ends a sign-in its member did not finish in time." },
) {}
