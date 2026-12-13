import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberInPerson } from "peal-domain-shared/Permission";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { networkAccountOf, workspaceOf } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { authorizeAds } from "../Permissions.ts";
import { BoostsRunning } from "./BoostsRunning.rejection.ts";
import { Ceiling } from "./Ceiling.aggregate.ts";
import { isSpending } from "./CeilingState.ts";
import { SpendingStopped } from "./SpendingStopped.event.ts";
import { StopSpending } from "./StopSpending.command.ts";

/** An owner stopping an account's spending, read with the account and its ceiling. */
export class Revocation extends Domain.Decision(StopSpending, {
  reads: { account: AdAccount, ceiling: Ceiling },
  keyOf: (cmd) => ({ account: cmd.adAccountId, ceiling: networkAccountOf(cmd.adAccountId) }),
  decide: Effect.fn(function* ({ account, ceiling }, cmd) {
    const workspaceId = workspaceOf(cmd.adAccountId);
    yield* memberInPerson(authorizeAds, workspaceId);
    if (account.state._tag !== "Connected")
      return yield* AdAccountNotFound.make({ adAccountId: cmd.adAccountId });
    const spending = ceiling.state.spending;
    if (spending._tag === "Off" || spending.workspaceId !== workspaceId) return [];
    if (isSpending(ceiling.state)) return yield* BoostsRunning.make();

    return [ceiling.record(SpendingStopped.make({ cause: "owner" }))];
  }),
}) {}
