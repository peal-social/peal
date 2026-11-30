import * as Domain from "@alchemy.run/domain";
import { Account } from "./Account.aggregate.ts";

/**
 * Removes an account that left its workspace, and every copy views kept of
 * it: its platform id, its profile, its name and its token facts.
 */
export class DropAccount extends Domain.Rewrite(
  "DropAccount",
  { of: Account, delete: true },
  { description: "Removes an account that left its workspace, with its platform id and profile." },
) {}
