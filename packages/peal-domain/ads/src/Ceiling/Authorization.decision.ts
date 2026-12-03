import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberInPerson } from "peal-domain-shared/Permission";
import { AdAccount } from "../AdAccount/AdAccount.aggregate.ts";
import { networkAccountOf, workspaceOf } from "../AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../AdAccount/AdAccountNotFound.rejection.ts";
import { CurrencyMismatch } from "../CurrencyMismatch.rejection.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { spends } from "../Mode.ts";
import { networkOf, traits } from "../Network.ts";
import { authorizeAds } from "../Permissions.ts";
import { single } from "../Single.ts";
import { SpendingUnavailable } from "../SpendingUnavailable.rejection.ts";
import {
  AllowSpending,
  CeilingEmpty,
  HeldElsewhere,
  SpendingAllowed,
} from "./AllowSpending.command.ts";
import { Ceiling } from "./Ceiling.aggregate.ts";

/**
 * An owner's decision to let an account spend, read with the account (its
 * currency, the workspace that has it) and the network account's ceiling
 * (who holds its spending). The ceiling is in the account's currency, or
 * refused: never converted.
 */
export class Authorization extends Domain.Decision(AllowSpending, {
  reads: { account: AdAccount, ceiling: Ceiling },
  keyOf: (cmd) => ({ account: cmd.adAccountId, ceiling: networkAccountOf(cmd.adAccountId) }),
  decide: Effect.fn(function* ({ account, ceiling }, cmd) {
    const workspaceId = workspaceOf(cmd.adAccountId);
    const owner = yield* memberInPerson(authorizeAds, workspaceId);
    const a = account.state;
    if (a._tag !== "Connected")
      return yield* AdAccountNotFound.make({ adAccountId: cmd.adAccountId });
    const network = networkOf(ceiling.id);
    if (!traits[network].spends || !spends(yield* CurrentModes, network)) {
      return yield* SpendingUnavailable.make({ network });
    }
    if (cmd.ceiling.currency !== a.currency) {
      return yield* CurrencyMismatch.make({ expected: a.currency, given: cmd.ceiling.currency });
    }
    if (cmd.ceiling.amount <= 0) return yield* CeilingEmpty.make();
    const spending = ceiling.state.spending;
    if (spending._tag === "On" && spending.workspaceId !== workspaceId)
      return yield* HeldElsewhere.make();
    if (spending._tag === "On" && spending.ceiling.amount === cmd.ceiling.amount) return [];
    return [
      ceiling.record(SpendingAllowed.make({ workspaceId, ceiling: cmd.ceiling, by: owner.userId })),
    ];
  }),
  reply: (states) => {
    const ceiling = single(states.ceiling);
    return { ceiling: ceiling.spending._tag === "On" ? ceiling.spending.ceiling : null };
  },
}) {}
