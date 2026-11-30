import * as Domain from "@alchemy.run/domain";
import { AccountStatus } from "./AccountStatus.ts";
import { AdAccountId } from "./AdAccount.id.ts";
import { AccountName } from "./ConnectAdAccount.command.ts";

/** The network described the account anew: its name or its status changed. */
export class AccountFactsRecorded extends Domain.Event("AccountFactsRecorded", {
  name: AccountName,
  status: AccountStatus,
}) {}

/**
 * Record what the network says of the account now, from a read or the check
 * before a boost runs. It reports a fact, so it never rejects, and records
 * nothing when nothing changed or the account is not connected.
 */
export class RecordAccountFacts extends Domain.Command(
  "RecordAccountFacts",
  {
    input: { adAccountId: AdAccountId, name: AccountName, status: AccountStatus },
    events: [AccountFactsRecorded],
  },
  { description: "Records the name and status the network gives an ad account now." },
) {}
