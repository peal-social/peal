import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import {
  AdAccount,
  awaitsChange,
  changesWaitingAfter,
  changesWaitingBefore,
  dailyBudgetOf,
  isSameSpending,
  isBudgetProven,
  isConfirmedBudget,
  isOpenChange,
  isOverlapping,
  isSameRead,
  lastWaitingChange,
  mayHaveStarted,
  overlapsAnother,
  rememberBudgetChange,
  rememberCampaignCreated,
  reportConfirmedBudget,
  settleBudgetChange,
  settlesOnAnotherBudget,
  staysConfirmed,
  totalDailyBudget,
  totalDailyBudgetOnceSettled,
  totalDailyBudgetWith,
  wasRecordedEarlier,
  withoutChange,
} from "../src/ads/AdAccount.aggregate.ts";
import { holdsFor, onlyCommands } from "./proof.ts";

/**
 * The two commands with the most paths take about 85% of the time all nine need. Each has its own
 * test file, so that they are proved at the same time.
 */
const provedOnTheirOwn = ["SettleAdAccountChange", "SyncAdAccountMonthSpend"] as const;

/** Every other command. A new command lands here, so none is left without a proof. */
export const otherAdAccountCommands: readonly string[] = AdAccount.definition.commands
  .map((command) => command.tag)
  .filter((tag) => !provedOnTheirOwn.some((own) => own === tag));

/** What is wrong with these commands of an ad account: nothing, when they keep every rule. */
export const adAccountProblems = (commands: readonly string[]) =>
  Effect.gen(function* () {
    const report = yield* Prove.report(onlyCommands(AdAccount, commands), {
      // The rules hold whatever these return: the total never drops below what Peal committed.
      opaque: [
        awaitsChange,
        changesWaitingAfter,
        changesWaitingBefore,
        dailyBudgetOf,
        isSameSpending,
        isBudgetProven,
        isConfirmedBudget,
        isOpenChange,
        isOverlapping,
        isSameRead,
        lastWaitingChange,
        mayHaveStarted,
        overlapsAnother,
        rememberBudgetChange,
        rememberCampaignCreated,
        reportConfirmedBudget,
        settleBudgetChange,
        settlesOnAnotherBudget,
        staysConfirmed,
        totalDailyBudget,
        totalDailyBudgetOnceSettled,
        totalDailyBudgetWith,
        wasRecordedEarlier,
        withoutChange,
      ],
      source: new URL("../src/ads/AdAccount.aggregate.ts", import.meta.url),
      // A suggested invariant is for a person to read. No test looks at it.
      suggest: false,
    });

    return holdsFor(
      report,
      [
        "CommittedSpendCoversTrackedTargets",
        "DailyCapNeverExceedsMonthlyCeiling",
        "DisconnectedAccountDropsVaultAndCaps",
      ],
      commands,
    );
  }).pipe(Effect.provide(NodeServices.layer));
