import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** The account is gone for long enough that every model heard it: it is removed next. */
export class AccountForgotten extends Domain.Event("AccountForgotten", {}) {}

/**
 * The deadline of an account that left or was turned away, a day after:
 * long enough for every other model to have heard it go. Never refused; an
 * account still connected, or connected again under this id, records
 * nothing.
 */
export class ForgetAccount extends Domain.Command(
  "ForgetAccount",
  {
    input: { accountId: SocialAccountId },
    events: [AccountForgotten],
  },
  {
    description:
      "Marks an account that left its workspace a day ago as forgotten, so it is removed.",
  },
) {}
