import * as Domain from "@alchemy.run/domain";
import { AccountState } from "./AccountState.ts";

/** Everything an account was, in one event: what stands in for its history once it compacts (`Condense`). */
export class AccountBroughtForward extends Domain.Event("AccountBroughtForward", { state: AccountState }) {}
