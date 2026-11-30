import * as Domain from "@alchemy.run/domain";
import { Account } from "./Account.aggregate.ts";

/** Removes what the inbox kept of an account of an erased workspace. */
export class DropAccount extends Domain.Rewrite(
  "DropAccount",
  { of: Account, delete: true },
  { description: "Removes what the inbox kept of an account: its threads' ids, its automations' ids and its day's count." },
) {}
