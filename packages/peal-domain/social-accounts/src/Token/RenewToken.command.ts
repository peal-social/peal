import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Generation } from "./Generation.ts";

/** The token set `generation` is due to be renewed unasked: `Renewal` asks the `Tokens` store. */
export class RenewalDue extends Domain.Event("RenewalDue", { generation: Generation }) {}

/**
 * The renewal deadline of a renewable token set, armed by `TokenDeadlines`
 * at its `renewAt`, and again by `Renewal` when the platform did not
 * answer. Never refused; it records nothing once another set replaced
 * `generation`, or the account needs reconnecting or is gone.
 */
export class RenewToken extends Domain.Command(
  "RenewToken",
  {
    input: { accountId: SocialAccountId, generation: Generation },
    events: [RenewalDue],
  },
  { description: "Marks an account's renewable token as due to be renewed without a member." },
) {}
