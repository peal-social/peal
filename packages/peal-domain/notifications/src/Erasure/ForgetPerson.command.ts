import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";

/** The person's account was closed: everything this model kept of them goes. */
export class PersonForgotten extends Domain.Event("PersonForgotten", {}) {}

/**
 * Forget a person whose account was closed or erased: their notices'
 * rows, what they read, their choices, their emails' outbox and their
 * welcome, and every deadline of theirs. The access model's closure sends
 * it, with the command id `forget:<userId>`. Never refused; a second one
 * records nothing until the person shows up again.
 */
export class ForgetPerson extends Domain.Command(
  "ForgetPerson",
  { input: { userId: UserId }, events: [PersonForgotten] },
  {
    description:
      "Forgets a closed account: its notices, what it read, its choices, its emails and its welcome.",
  },
) {}
