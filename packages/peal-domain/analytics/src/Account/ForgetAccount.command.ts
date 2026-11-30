import * as Domain from "@alchemy.run/domain";
import { ChannelId } from "peal-domain-shared/Channel.id";

/** The account that left is forgotten: it, its days and its posts go (`AccountRemoval`). */
export class AccountForgotten extends Domain.Event("AccountForgotten", {}) {}

/**
 * The deadline of an account that left, scheduled by `Departure` under
 * `forget:<accountId>`: a week after it left, at once for a data deletion
 * or an erasure. Records nothing for an account handed over or gone.
 */
export class ForgetAccount extends Domain.Command(
  "ForgetAccount",
  {
    input: { accountId: ChannelId },
    events: [AccountForgotten],
  },
  { description: "An account that left is forgotten." },
) {}
