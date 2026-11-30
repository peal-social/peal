import * as Domain from "@alchemy.run/domain";
import { Account } from "./Account.aggregate.ts";

/** Removes an account Peal no longer keeps: forgotten, handed over, or of an erased workspace. */
export class DropAccount extends Domain.Rewrite(
  "DropAccount",
  { of: Account, delete: true },
  { description: "Removes a tracked account and everything built from it." },
) {}
