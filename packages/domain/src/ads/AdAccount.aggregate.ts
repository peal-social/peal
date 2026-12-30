import * as Domain from "@alchemy.run/domain";
import {
  AdAccountStatus,
  AdChangeLimits,
  AdNetwork,
  AdSpendCeiling,
  AttributionWindow,
  DEFAULT_AD_CHANGE_LIMITS,
  exceedsBudgetChangeLimit,
  Iso4217Currency,
} from "@peal/shared/Ads";
import { AdAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { requireHumanOwner, requireSystem } from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { WorkspaceListFull } from "../shared/WorkspaceListLimits.ts";
import { cleanedUpAdAccountName, isCleanedUpAdAccount } from "./WorkspaceAdsLimit.ts";

export const AdCents = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export class AdAccountNotFound extends Domain.Rejection("AdAccountNotFound") {}
export class AdAccountDisconnectedError extends Domain.Rejection("AdAccountDisconnectedError") {}
export class AdAccountCurrencyUnknown extends Domain.Rejection("AdAccountCurrencyUnknown") {}
/** No sync has read which daily budgets run, so nobody knows how much room is left. */
export class AdRunningBudgetsUnread extends Domain.Rejection("AdRunningBudgetsUnread") {}
export class InvalidSpendCeiling extends Domain.Rejection("InvalidSpendCeiling") {}
export class AdAccountNotApprovedForWrites extends Domain.Rejection(
  "AdAccountNotApprovedForWrites",
) {}

export class AdSpendCeilingExceeded extends Domain.Rejection("AdSpendCeilingExceeded", {
  dailyBudgetCapCents: AdCents,
  monthlySpendCeilingCents: AdCents,
  proposedDailyBudgetCents: AdCents,
}) {}

/**
 * The manager account and the conversion action of a Google Ads account. Empty when there is none,
 * and in events from before they were kept.
 */
const GoogleAdsDetail = Schema.String.check(Schema.isMaxLength(1000)).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed("")),
  Schema.withConstructorDefault(Effect.succeed("")),
);

export class AdAccountConnected extends Domain.Event("AdAccountConnected", {
  adAccountId: AdAccountId,
  currency: Schema.optionalKey(Iso4217Currency),
  defaultAttributionWindow: AttributionWindow,
  defaultConversionAction: GoogleAdsDetail,
  displayName: Schema.NonEmptyString,
  externalAccountId: Schema.NonEmptyString,
  loginCustomerId: GoogleAdsDetail,
  network: AdNetwork,
  vaultRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class AdAccountWritesConfigured extends Domain.Event("AdAccountWritesConfigured", {
  adAccountId: AdAccountId,
  ceiling: AdSpendCeiling,
  /** Absent while the owner never chose any: the defaults apply. */
  changeLimits: Schema.optionalKey(AdChangeLimits),
  status: AdAccountStatus,
  workspaceId: WorkspaceId,
}) {}

/** One daily budget the ad network spends now. */
export const RunningDailyBudget = Schema.Struct({
  dailyBudgetCents: AdCents,
  /** The campaign, or the budget itself when several campaigns spend from it. */
  targetRef: Schema.NonEmptyString,
});
export type RunningDailyBudget = typeof RunningDailyBudget.Type;

/** Every daily budget that ran when the ad network was asked at `readAtMs`. */
const RunningBudgetsRead = Schema.Struct({
  budgets: Schema.Array(RunningDailyBudget),
  readAtMs: Schema.Int,
});

export class AdAccountMonthSpendSynced extends Domain.Event("AdAccountMonthSpendSynced", {
  /** The account's committed daily total after this sync. */
  activeDailyBudgetCents: Schema.optionalKey(AdCents),
  adAccountId: AdAccountId,
  currency: Schema.optionalKey(Iso4217Currency),
  currentMonthSpendCents: AdCents,
  running: Schema.optionalKey(RunningBudgetsRead),
  workspaceId: WorkspaceId,
}) {}

export class AdAccountCommittedSpendUpdated extends Domain.Event("AdAccountCommittedSpendUpdated", {
  adAccountId: AdAccountId,
  /** Set when the update changes a budget: which one, and what it was. */
  budgetChange: Schema.optionalKey(
    Schema.Struct({ budgetRef: Schema.NonEmptyString, previousDailyBudgetCents: AdCents }),
  ),
  /** Set when the update is for a campaign Peal creates. */
  campaignCreated: Schema.optionalKey(Schema.Literal(true)),
  /**
   * The approval or rollback that still has to run. The campaign then counts for at least what it
   * did before. Absent when nothing is under way.
   */
  changeId: Schema.optionalKey(Schema.NonEmptyString),
  committedDailyBudgetCents: AdCents,
  targetDailyBudgetCents: AdCents,
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

/** A change that had to run on the ad network is over. */
export class AdAccountChangeSettled extends Domain.Event("AdAccountChangeSettled", {
  adAccountId: AdAccountId,
  /** Whether the budget was changed. Absent when the ad network left it unclear. */
  budgetChanged: Schema.optionalKey(Schema.Boolean),
  changeId: Schema.NonEmptyString,
  /** Set when the change was over for a while already. A sync may have read a newer budget since. */
  recordedEarlier: Schema.optionalKey(Schema.Literal(true)),
  /** What the budget counts under from now on: a campaign Peal created has its own id by then. */
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

/** The first run of a change is about to write to the ad network. A later run can't tell what it did. */
export class AdAccountWriteStarted extends Domain.Event("AdAccountWriteStarted", {
  adAccountId: AdAccountId,
  changeId: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class AdAccountDisconnected extends Domain.Event("AdAccountDisconnected", {
  adAccountId: AdAccountId,
  workspaceId: WorkspaceId,
}) {}

/** Nothing the ad network said about a disconnected account is left. What Peal knows by itself is here. */
export class AdAccountCleanedUp extends Domain.Event("AdAccountCleanedUp", {
  adAccountId: AdAccountId,
  committedDailyBudgetCents: AdCents,
  currency: Schema.optionalKey(Iso4217Currency),
  workspaceId: WorkspaceId,
}) {}

// The workspace's list of ad accounts holds these.
const AdAccountTextInput = Schema.NonEmptyString.check(Schema.isMaxLength(1000));

export class ConnectAdAccount extends Domain.Command("ConnectAdAccount", {
  events: [AdAccountConnected],
  input: {
    adAccountId: AdAccountId,
    currency: Schema.optionalKey(Iso4217Currency),
    defaultAttributionWindow: AttributionWindow,
    defaultConversionAction: GoogleAdsDetail,
    displayName: AdAccountTextInput,
    externalAccountId: AdAccountTextInput,
    loginCustomerId: GoogleAdsDetail,
    network: AdNetwork,
    vaultRef: AdAccountTextInput,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceListFull],
  reply: { adAccountId: AdAccountId },
}) {}

export class ConfigureAdAccountWrites extends Domain.Command("ConfigureAdAccountWrites", {
  events: [AdAccountWritesConfigured],
  input: {
    adAccountId: AdAccountId,
    currency: Schema.optionalKey(Iso4217Currency),
    dailyBudgetCapCents: AdCents,
    enableWrites: Schema.Boolean,
    learningPhaseWarnDeltaPct: Schema.optionalKey(AdChangeLimits.fields.learningPhaseWarnDeltaPct),
    max24hBudgetDeltaPct: Schema.optionalKey(AdChangeLimits.fields.max24hBudgetDeltaPct),
    maxCampaignsCreatedPer24h: Schema.optionalKey(AdChangeLimits.fields.maxCampaignsCreatedPer24h),
    monthlySpendCeilingCents: AdCents,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    AdAccountNotFound,
    AdAccountDisconnectedError,
    AdAccountCurrencyUnknown,
    InvalidSpendCeiling,
  ],
}) {}

export class SyncAdAccountMonthSpend extends Domain.Command("SyncAdAccountMonthSpend", {
  events: [AdAccountMonthSpendSynced],
  input: {
    adAccountId: AdAccountId,
    currency: Schema.optionalKey(Iso4217Currency),
    currentMonthSpendCents: AdCents,
    /** Left out when the running budgets could not be read: what was known stays. */
    running: Schema.optionalKey(RunningBudgetsRead),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, AdAccountNotFound, AdAccountDisconnectedError],
}) {}

export class DisconnectAdAccount extends Domain.Command("DisconnectAdAccount", {
  events: [AdAccountDisconnected],
  input: {
    adAccountId: AdAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, AdAccountNotFound],
}) {}

/**
 * Tells `WorkspaceAds` that `ScrubDisconnectedAdAccount` ran. The rewrite alone doesn't reach it: the
 * list keeps no log of what it was told, so what was changed there can't be told again.
 */
export class RecordAdAccountCleanup extends Domain.Command("RecordAdAccountCleanup", {
  events: [AdAccountCleanedUp],
  input: {
    adAccountId: AdAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
}) {}

export class ReleaseAdAccountCommittedSpend extends Domain.Command(
  "ReleaseAdAccountCommittedSpend",
  {
    events: [AdAccountCommittedSpendUpdated],
    input: {
      adAccountId: AdAccountId,
      expectedTargetDailyBudgetCents: AdCents,
      restoredTargetDailyBudgetCents: AdCents,
      targetRef: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    middleware: [Session],
    rejects: [Forbidden, AdAccountNotFound],
  },
) {}

/** Sent by the ads executor once an approved change or a rollback ran or failed. */
export class SettleAdAccountChange extends Domain.Command("SettleAdAccountChange", {
  events: [AdAccountChangeSettled, AdAccountCommittedSpendUpdated],
  input: {
    adAccountId: AdAccountId,
    budgetChanged: Schema.optionalKey(Schema.Boolean),
    changeId: Schema.NonEmptyString,
    /** What the campaign counts for from now on. Left out, it keeps what it counted for. */
    dailyBudgetCents: Schema.optionalKey(AdCents),
    /** Set when an earlier run recorded how the change ended, and this one only tells the account. */
    recordedEarlier: Schema.optionalKey(Schema.Literal(true)),
    targetRef: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, AdAccountNotFound],
}) {}

/**
 * Checked by the ads executor right before it writes to the ad network: an approval only counts
 * while the owner still allows writes and the budget still fits the daily cap.
 */
export class AuthorizeAdAccountWrite extends Domain.Command("AuthorizeAdAccountWrite", {
  events: [AdAccountWriteStarted],
  input: {
    adAccountId: AdAccountId,
    changeId: Schema.NonEmptyString,
    dailyBudgetCents: AdCents,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, AdAccountNotFound, AdAccountNotApprovedForWrites, AdSpendCeilingExceeded],
}) {}

/**
 * Takes over change limits an owner saved before the account enforced them itself. Does nothing
 * once the account has limits of its own.
 */
export class AdoptAdAccountChangeLimits extends Domain.Command("AdoptAdAccountChangeLimits", {
  events: [AdAccountWritesConfigured],
  input: {
    adAccountId: AdAccountId,
    changeLimits: AdChangeLimits,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, AdAccountNotFound],
}) {}

/**
 * The daily budget a campaign counts for because of Peal. While a change waits to run, that is the
 * higher of the budget before and after it. It is kept until a sync that started after the change was
 * over.
 */
export const CommittedTargetBudget = Schema.Struct({
  /** The change that still has to run, or empty. No sync replaces the budget before it is over. */
  changeId: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  /**
   * Whether the ad network has this budget because the change ran. Until then, a sync may know of a
   * higher one, so the budget never counts for less than what was reported.
   */
  confirmed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  dailyBudgetCents: AdCents,
  /** Earlier changes to the campaign that `changeId` replaced before they were over. */
  earlierChangeIds: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /**
   * Whether several changes waited at once. They can run in any order, so the campaign counts for
   * the highest of their budgets until a sync that started after all of them were over.
   */
  overlapped: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * Whether the change was over for a while when the account settled it. A sync that read a newer
   * budget meanwhile may still arrive, so `confirmed` only holds until the next one does.
   */
  recordedEarlier: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** Whether a sync read what runs after that change may have been written to the ad network. */
  readSinceStarted: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  settledAtMs: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  /** Whether a run of that change may have written to the ad network already. */
  started: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  targetRef: Schema.NonEmptyString,
});
export type CommittedTargetBudget = typeof CommittedTargetBudget.Type;

export const sumCommittedTargetBudgets = (budgets: readonly CommittedTargetBudget[]): number => {
  let total = 0;

  for (const entry of budgets) {
    total += entry.dailyBudgetCents;
  }

  return total;
};

/** What a campaign counts for while a change to it waits to run. */
export const higherDailyBudget = (before: number, after: number): number => Math.max(before, after);

/** The committed total, which is never less than what Peal's own budgets add up to. */
const coveringTotal = (total: number, budgets: readonly CommittedTargetBudget[]): number => {
  const own = sumCommittedTargetBudgets(budgets);

  return total < own ? own : total;
};

export interface CommittedBudgets {
  readonly committedTargetBudgets: readonly CommittedTargetBudget[];
  readonly runningBudgets: readonly RunningDailyBudget[];
}

/** Only the lists, so a proof doesn't go through the rest of the account. */
export const committedBudgetsOf = (account: CommittedBudgets): CommittedBudgets => ({
  committedTargetBudgets: account.committedTargetBudgets,
  runningBudgets: account.runningBudgets,
});

/** What Peal gave a campaign last, or `0` when it is only known from a sync. */
export const ownDailyBudgetOf = (
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): number => {
  let own = 0;

  for (const entry of budgets) {
    if (entry.targetRef === targetRef) {
      own = entry.dailyBudgetCents;
    }
  }

  return own;
};

/**
 * What one campaign spends a day: what Peal last gave it, or else what the last sync reported. While
 * a change waits to run, and after it failed, the campaign may be on either, so the higher one counts.
 */
export const dailyBudgetOf = (account: CommittedBudgets, targetRef: string): number => {
  const own = account.committedTargetBudgets.find((entry) => entry.targetRef === targetRef);
  if (own?.confirmed === true) {
    return own.dailyBudgetCents;
  }

  const reported = account.runningBudgets.find((entry) => entry.targetRef === targetRef);

  return higherDailyBudget(own?.dailyBudgetCents ?? 0, reported?.dailyBudgetCents ?? 0);
};

/**
 * Adds up what an account spends a day: what Peal gave its campaigns, and every other budget the
 * last sync saw running.
 */
export const totalDailyBudget = (account: CommittedBudgets): number => {
  let total = 0;

  for (const entry of account.committedTargetBudgets) {
    total += dailyBudgetOf(account, entry.targetRef);
  }

  for (const budget of account.runningBudgets) {
    if (!account.committedTargetBudgets.some((entry) => entry.targetRef === budget.targetRef)) {
      total += budget.dailyBudgetCents;
    }
  }

  return total;
};

/** The account's daily total once one campaign is given another budget, `confirmed` when it ran. */
export const totalDailyBudgetWith = (
  account: CommittedBudgets,
  targetRef: string,
  dailyBudgetCents: number,
  confirmed: boolean,
): number =>
  totalDailyBudget({
    committedTargetBudgets: [
      ...account.committedTargetBudgets.filter((entry) => entry.targetRef !== targetRef),
      {
        changeId: "",
        confirmed,
        dailyBudgetCents,
        earlierChangeIds: [],
        overlapped: false,
        readSinceStarted: false,
        recordedEarlier: false,
        settledAtMs: 0,
        started: false,
        targetRef,
      },
    ],
    runningBudgets: account.runningBudgets,
  });

/** The account's daily total while a change to a campaign waits to run. */
export const totalDailyBudgetWhile = (
  account: CommittedBudgets,
  targetRef: string,
  dailyBudgetCents: number,
): number =>
  totalDailyBudgetWith(
    account,
    targetRef,
    higherDailyBudget(dailyBudgetOf(account, targetRef), dailyBudgetCents),
    false,
  );

interface SettledChange {
  /** Whether the ad network was changed, or `undefined` when it left that unclear. */
  readonly budgetChanged: boolean | undefined;
  readonly changeId: string;
  /** Whether the end was recorded by an earlier run, some time before the account hears about it. */
  readonly recordedEarlier: boolean;
  readonly targetRef: string;
}

/**
 * What the account counts already for the campaign a change turns out to be about. A new campaign is
 * counted under its proposal until its creation is settled, and another change to it can be approved
 * before that.
 */
const otherBudgetOf = (
  budgets: readonly CommittedTargetBudget[],
  change: SettledChange,
): CommittedTargetBudget | undefined =>
  budgets.find(
    (entry) => entry.targetRef === change.targetRef && entry.changeId !== change.changeId,
  );

/** Whether another change to the same campaign waited while this one did. */
export const overlapsAnother = (
  budgets: readonly CommittedTargetBudget[],
  change: SettledChange,
): boolean =>
  otherBudgetOf(budgets, change) !== undefined ||
  budgets.some((entry) => entry.changeId === change.changeId && entry.overlapped);

/**
 * Whether the ad network has the budget a change ended on. Changes that waited at the same time ran
 * in any order. And a sync that read the budget after the change ran knows better than the record of
 * that run: someone may have moved it in between.
 */
export const isBudgetProven = (
  budgets: readonly CommittedTargetBudget[],
  change: SettledChange,
): boolean =>
  change.budgetChanged === true &&
  !overlapsAnother(budgets, change) &&
  !(
    change.recordedEarlier &&
    budgets.some((entry) => entry.changeId === change.changeId && entry.readSinceStarted)
  );

/** The account's daily total once a change is over and its campaign counts for this budget. */
export const totalDailyBudgetOnceSettled = (
  account: CommittedBudgets,
  change: SettledChange,
  dailyBudgetCents: number,
): number =>
  totalDailyBudgetWith(
    {
      committedTargetBudgets: account.committedTargetBudgets.filter(
        (entry) => entry.changeId !== change.changeId,
      ),
      runningBudgets: account.runningBudgets,
    },
    change.targetRef,
    dailyBudgetCents,
    isBudgetProven(account.committedTargetBudgets, change),
  );

/** The budgets a sync doesn't replace: their change was not over when the ad network was read. */
export const budgetsNewerThan = (
  budgets: readonly CommittedTargetBudget[],
  readAtMs: number,
): readonly CommittedTargetBudget[] =>
  budgets.filter((entry) => entry.changeId !== "" || entry.settledAtMs >= readAtMs);

/** Whether a campaign's budget is from a change that still has to run. */
export const awaitsChange = (
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): boolean => budgets.some((entry) => entry.targetRef === targetRef && entry.changeId !== "");

/** Whether a change still waits for its first run, so the ad network can't know about it yet. */
export const awaitsFirstRun = (
  budgets: readonly CommittedTargetBudget[],
  changeId: string,
): boolean => budgets.some((entry) => entry.changeId === changeId && !entry.started);

/** Remembers that a change may have been written to the ad network. */
export const startTargetBudget = (
  budgets: readonly CommittedTargetBudget[],
  changeId: string,
): readonly CommittedTargetBudget[] =>
  budgets.map((entry) => (entry.changeId === changeId ? { ...entry, started: true } : entry));

/** Whether a sync that doesn't replace a budget leaves no doubt that the ad network has it. */
export const staysConfirmed = (budget: CommittedTargetBudget, readAtMs: number): boolean =>
  budget.confirmed && !budget.recordedEarlier && budget.settledAtMs > readAtMs;

/** What a sync leaves of the budgets Peal gave, and which changes may have run before it. */
export const budgetsAfterRead = (
  budgets: readonly CommittedTargetBudget[],
  readAtMs: number,
): readonly CommittedTargetBudget[] =>
  budgetsNewerThan(budgets, readAtMs).map((entry) => ({
    ...entry,
    confirmed: staysConfirmed(entry, readAtMs),
    readSinceStarted: entry.started,
  }));

/** The changes to a campaign that still wait when a new one is approved, oldest first. */
export const changesWaitingBefore = (
  budgets: readonly CommittedTargetBudget[],
  change: { readonly changeId: string; readonly targetRef: string },
): readonly string[] => {
  const previous = budgets.find((entry) => entry.targetRef === change.targetRef);

  return previous === undefined || previous.changeId === "" || change.changeId === ""
    ? []
    : withoutChange([...previous.earlierChangeIds, previous.changeId], change.changeId);
};

export const withoutChange = (changeIds: readonly string[], changeId: string): readonly string[] =>
  changeIds.filter((id) => id !== changeId);

export const isOverlapping = (earlierChangeIds: readonly string[]): boolean =>
  Array.isReadonlyArrayNonEmpty(earlierChangeIds);

/** The change a campaign goes on counting for once a later one is over, or empty. */
export const lastWaitingChange = (changeIds: readonly string[]): string => changeIds.at(-1) ?? "";

/** The changes to a campaign that go on waiting once one of them is over, oldest first. */
export const changesWaitingAfter = (
  budgets: readonly CommittedTargetBudget[],
  change: SettledChange,
): readonly string[] => {
  const settled = budgets.find((entry) => entry.changeId === change.changeId);
  const other = otherBudgetOf(budgets, change);

  return withoutChange(
    [
      ...(settled?.earlierChangeIds ?? []),
      ...(other?.earlierChangeIds ?? []),
      other?.changeId ?? "",
    ],
    "",
  );
};

/** Whether a change that still waits may have run. That isn't known of one that another replaced. */
export const mayHaveStarted = (
  budgets: readonly CommittedTargetBudget[],
  changeId: string,
): boolean => changeId !== "" && !awaitsFirstRun(budgets, changeId);

/**
 * Marks what a change gave a campaign as over, under the campaign's own id. While another change to
 * it still waits, the campaign goes on counting for that one, and for the higher of their budgets.
 */
export const settleTargetBudget = (
  budgets: readonly CommittedTargetBudget[],
  change: SettledChange,
  atMs: number,
): readonly CommittedTargetBudget[] => {
  const settled = budgets.find((entry) => entry.changeId === change.changeId);
  if (settled === undefined) {
    return budgets.map((entry) => ({
      ...entry,
      earlierChangeIds: withoutChange(entry.earlierChangeIds, change.changeId),
    }));
  }

  const waiting = changesWaitingAfter(budgets, change);
  const changeId = lastWaitingChange(waiting);

  return [
    ...budgets.filter(
      (entry) => entry.changeId !== change.changeId && entry.targetRef !== change.targetRef,
    ),
    {
      changeId,
      confirmed: isBudgetProven(budgets, change),
      dailyBudgetCents: higherDailyBudget(
        settled.dailyBudgetCents,
        ownDailyBudgetOf(budgets, change.targetRef),
      ),
      earlierChangeIds: withoutChange(waiting, changeId),
      overlapped: overlapsAnother(budgets, change),
      readSinceStarted: settled.readSinceStarted,
      recordedEarlier: change.recordedEarlier,
      settledAtMs: atMs,
      started: mayHaveStarted(budgets, changeId),
      targetRef: change.targetRef,
    },
  ];
};

/** Whether the ad network has what Peal last gave a campaign, because the change ran. */
export const isConfirmedBudget = (
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): boolean => budgets.some((entry) => entry.targetRef === targetRef && entry.confirmed);

/** Whether a sync may still bring a newer budget than what Peal last gave a campaign. */
export const wasRecordedEarlier = (
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): boolean => budgets.some((entry) => entry.targetRef === targetRef && entry.recordedEarlier);

/** Replaces what the last sync reported for a campaign once a change to it ran. */
export const reportConfirmedBudget = (
  account: CommittedBudgets,
  targetRef: string,
): readonly RunningDailyBudget[] => {
  const confirmed = account.committedTargetBudgets.find(
    (entry) => entry.targetRef === targetRef && entry.confirmed,
  );

  return confirmed === undefined
    ? account.runningBudgets
    : account.runningBudgets.map((budget) =>
        budget.targetRef === targetRef
          ? { ...budget, dailyBudgetCents: confirmed.dailyBudgetCents }
          : budget,
      );
};

/**
 * Whether the end of a change gives a campaign another amount than it counts for now. Changes that
 * waited at the same time leave it on the highest budget of them all. An approval from before the
 * account kept track of changes has nothing held for it, and can only raise what counts. One that is
 * settled already has nothing held either, but its budget may have been replaced since.
 */
export const settlesOnAnotherBudget = (
  account: CommittedBudgets,
  change: SettledChange,
  dailyBudgetCents: number,
): boolean => {
  const held = account.committedTargetBudgets.find((entry) => entry.changeId === change.changeId);
  if (held !== undefined) {
    if (overlapsAnother(account.committedTargetBudgets, change)) {
      return false;
    }

    // The campaign keeps `held` when nothing else is recorded, so that one has to be right too.
    return (
      held.dailyBudgetCents !== dailyBudgetCents ||
      totalDailyBudget(account) !== totalDailyBudgetOnceSettled(account, change, dailyBudgetCents)
    );
  }

  return (
    change.budgetChanged === true &&
    !change.recordedEarlier &&
    !awaitsChange(account.committedTargetBudgets, change.targetRef) &&
    dailyBudgetCents > dailyBudgetOf(account, change.targetRef)
  );
};

/** Whether several of the campaigns the last sync saw running spend from this budget. */
export const isSharedBudget = (account: CommittedBudgets, budgetRef: string): boolean =>
  account.runningBudgets.some((entry) => entry.targetRef === budgetRef);

/** Whether what a campaign runs on counts under a budget it shares, and not under the campaign. */
export const spendsSharedBudget = (
  account: CommittedBudgets,
  campaign: { readonly budgetRef: string; readonly targetRef: string },
): boolean =>
  campaign.budgetRef !== campaign.targetRef && isSharedBudget(account, campaign.budgetRef);

/** What a campaign counts for again when a change to it fails. */
export const dailyBudgetBefore = (
  account: CommittedBudgets,
  commitmentRef: string,
  runningDailyBudgetCents: number,
): number => Math.max(dailyBudgetOf(account, commitmentRef), runningDailyBudgetCents);

/** Whether a sync brings the same running budgets again and tells nothing new about Peal's own. */
export const isSameRead = (
  account: CommittedBudgets,
  wasRead: boolean,
  read: typeof RunningBudgetsRead.Type,
): boolean =>
  wasRead &&
  !account.committedTargetBudgets.some((entry) => entry.started && !entry.readSinceStarted) &&
  budgetsNewerThan(account.committedTargetBudgets, read.readAtMs).length ===
    account.committedTargetBudgets.length &&
  account.runningBudgets.length === read.budgets.length &&
  account.runningBudgets.every((budget, index) => {
    const again = read.budgets[index];

    return (
      budget.dailyBudgetCents === again?.dailyBudgetCents && budget.targetRef === again.targetRef
    );
  });

const DAY_MS = 86_400_000;

export const RecentBudgetChange = Schema.Struct({
  atMs: Schema.Int,
  budgetRef: Schema.NonEmptyString,
  changeId: Schema.String,
  /** Whether the change ran, so `previousDailyBudgetCents` is what the ad network really had. */
  confirmed: Schema.Boolean,
  previousDailyBudgetCents: AdCents,
});
export type RecentBudgetChange = typeof RecentBudgetChange.Type;

export interface DailyBudgetChange {
  readonly budgetRef: string;
  readonly fromDailyBudgetCents: number;
  readonly toDailyBudgetCents: number;
}

/** What a budget was before its first change in the last 24 hours, or what it is now. */
const baselineOver24h = (
  recent: readonly RecentBudgetChange[],
  change: DailyBudgetChange,
  nowMs: number,
): number =>
  recent.find((earlier) => earlier.budgetRef === change.budgetRef && earlier.atMs > nowMs - DAY_MS)
    ?.previousDailyBudgetCents ?? change.fromDailyBudgetCents;

/**
 * The budget a change is measured from: what it was 24 hours ago. A change that never ran may name a
 * budget the campaign didn't have any more. It can't make room for another change, so the limit
 * holds with and without it, and this is the first one that is passed.
 */
export const budgetBaselineOver24h = (
  recent: readonly RecentBudgetChange[],
  {
    change,
    max24hBudgetDeltaPct,
    nowMs,
  }: {
    readonly change: DailyBudgetChange;
    readonly max24hBudgetDeltaPct: number;
    readonly nowMs: number;
  },
): number => {
  const confirmed = baselineOver24h(
    recent.filter((earlier) => earlier.confirmed),
    change,
    nowMs,
  );

  return exceedsBudgetChangeLimit({
    baselineMinorUnits: confirmed,
    maxDeltaPct: max24hBudgetDeltaPct,
    proposedMinorUnits: change.toDailyBudgetCents,
  })
    ? confirmed
    : baselineOver24h(recent, change, nowMs);
};

/** Whether a change, added to every other one in the last 24 hours, moves a budget too far. */
export const exceeds24hBudgetChange = (
  recent: readonly RecentBudgetChange[],
  {
    change,
    max24hBudgetDeltaPct,
    nowMs,
  }: {
    readonly change: DailyBudgetChange;
    readonly max24hBudgetDeltaPct: number;
    readonly nowMs: number;
  },
): boolean =>
  exceedsBudgetChangeLimit({
    baselineMinorUnits: budgetBaselineOver24h(recent, { change, max24hBudgetDeltaPct, nowMs }),
    maxDeltaPct: max24hBudgetDeltaPct,
    proposedMinorUnits: change.toDailyBudgetCents,
  });

/**
 * Whether a daily budget is above the owner's daily cap. The cap holds for whatever Peal writes, so
 * lowering a budget to an amount that is still above it is refused too.
 */
export const exceedsDailyCap = (
  dailyBudgetCents: number,
  ceiling: Pick<AdSpendCeiling, "dailyBudgetCapCents">,
): boolean => dailyBudgetCents > ceiling.dailyBudgetCapCents;

export const reachedCampaignCreationLimit = (
  createdAtMs: readonly number[],
  {
    maxCampaignsCreatedPer24h,
    nowMs,
  }: { readonly maxCampaignsCreatedPer24h: number; readonly nowMs: number },
): boolean =>
  createdAtMs.filter((atMs) => atMs > nowMs - DAY_MS).length >= maxCampaignsCreatedPer24h;

/** Adds a budget change that still has to run and forgets the ones older than 24 hours. */
export const rememberBudgetChange = (
  recent: readonly RecentBudgetChange[],
  change: Pick<RecentBudgetChange, "budgetRef" | "changeId" | "previousDailyBudgetCents">,
  atMs: number,
): readonly RecentBudgetChange[] => [
  ...recent.filter((earlier) => earlier.atMs > atMs - DAY_MS),
  {
    atMs,
    budgetRef: change.budgetRef,
    changeId: change.changeId,
    confirmed: false,
    previousDailyBudgetCents: change.previousDailyBudgetCents,
  },
];

/**
 * Confirms a budget change that ran, and forgets one that didn't. A rollback can be tried again under
 * the same id. Only the last try is forgotten then: an earlier one may have run without an answer.
 */
export const settleBudgetChange = (
  recent: readonly RecentBudgetChange[],
  changeId: string,
  budgetChanged: boolean | undefined,
): readonly RecentBudgetChange[] => {
  if (budgetChanged === undefined) {
    return recent;
  }

  if (budgetChanged) {
    return recent.map((change) =>
      change.changeId === changeId ? { ...change, confirmed: true } : change,
    );
  }

  const last = recent.findLastIndex((change) => change.changeId === changeId && !change.confirmed);

  return recent.filter((_, index) => index !== last);
};

/** Whether the account still waits to hear how a change ended. */
export const isOpenChange = (
  account: CommittedBudgets,
  recent: readonly RecentBudgetChange[],
  change: { readonly budgetChanged: boolean | undefined; readonly changeId: string },
): boolean =>
  account.committedTargetBudgets.some(
    (entry) =>
      entry.changeId === change.changeId || entry.earlierChangeIds.includes(change.changeId),
  ) ||
  (change.budgetChanged !== undefined &&
    recent.some((earlier) => earlier.changeId === change.changeId && !earlier.confirmed));

/** Adds a campaign creation and forgets the ones older than 24 hours. */
export const rememberCampaignCreated = (
  createdAtMs: readonly number[],
  atMs: number,
): readonly number[] => [...createdAtMs.filter((earlier) => earlier > atMs - DAY_MS), atMs];

export const AdAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Connected", {
    adAccountId: AdAccountId,
    ceiling: AdSpendCeiling,
    campaignsCreatedAtMs: Schema.Array(Schema.Int).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
    // Accounts saved before these existed decode with the defaults and no recent activity.
    changeLimits: AdChangeLimits.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(DEFAULT_AD_CHANGE_LIMITS)),
    ),
    changeLimitsChosen: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    committedDailyBudgetCents: AdCents,
    committedTargetBudgets: Schema.Array(CommittedTargetBudget),
    currency: Schema.optionalKey(Iso4217Currency),
    currentMonthSpendCents: AdCents,
    defaultAttributionWindow: AttributionWindow,
    defaultConversionAction: GoogleAdsDetail,
    displayName: Schema.NonEmptyString,
    externalAccountId: Schema.NonEmptyString,
    loginCustomerId: GoogleAdsDetail,
    network: AdNetwork,
    recentBudgetChanges: Schema.Array(RecentBudgetChange).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
    /** The daily budgets the last sync saw running, Peal's own and the ones started elsewhere. */
    runningBudgets: Schema.Array(RunningDailyBudget).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
    /** Whether a sync read `runningBudgets` since the account was connected. */
    runningBudgetsRead: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    status: AdAccountStatus,
    vaultRef: Schema.NullOr(Schema.NonEmptyString),
    workspaceId: WorkspaceId,
  }),
]);
export type AdAccountState = typeof AdAccountState.Type;

/**
 * The 24-hour limits once the owner saved new ones, or nothing while they never chose any. A limit
 * the caller leaves out keeps the owner's earlier choice.
 */
const changeLimitsAfter = (
  account: { readonly changeLimits: AdChangeLimits; readonly changeLimitsChosen: boolean },
  chosen: { readonly [Limit in keyof AdChangeLimits]?: AdChangeLimits[Limit] | undefined },
): { readonly changeLimits?: AdChangeLimits } => {
  const { learningPhaseWarnDeltaPct, max24hBudgetDeltaPct, maxCampaignsCreatedPer24h } = chosen;
  const choosesChangeLimits =
    account.changeLimitsChosen ||
    learningPhaseWarnDeltaPct !== undefined ||
    max24hBudgetDeltaPct !== undefined ||
    maxCampaignsCreatedPer24h !== undefined;

  return choosesChangeLimits
    ? {
        changeLimits: {
          learningPhaseWarnDeltaPct:
            learningPhaseWarnDeltaPct ?? account.changeLimits.learningPhaseWarnDeltaPct,
          max24hBudgetDeltaPct: max24hBudgetDeltaPct ?? account.changeLimits.max24hBudgetDeltaPct,
          maxCampaignsCreatedPer24h:
            maxCampaignsCreatedPer24h ?? account.changeLimits.maxCampaignsCreatedPer24h,
        },
      }
    : {};
};

/** Whether the settings an owner saves are the ones the account has. */
export const isSameSpending = (
  current: Pick<AdAccountWritesConfigured, "ceiling" | "changeLimits">,
  next: Pick<AdAccountWritesConfigured, "ceiling" | "changeLimits">,
): boolean =>
  Equal.equals(current.ceiling, next.ceiling) &&
  Equal.equals(current.changeLimits, next.changeLimits);

/** What the external ID of an ad account is replaced with once the account is cleaned up. */
const cleanedUpExternalAccountId = "removed";

export class AdAccount extends Domain.Aggregate("AdAccount", {
  commands: [
    ConnectAdAccount,
    ConfigureAdAccountWrites,
    SyncAdAccountMonthSpend,
    ReleaseAdAccountCommittedSpend,
    DisconnectAdAccount,
    AuthorizeAdAccountWrite,
    AdoptAdAccountChangeLimits,
    SettleAdAccountChange,
    RecordAdAccountCleanup,
  ],
  decide: {
    AdoptAdAccountChangeLimits: Effect.fn(function* (state, command) {
      yield* requireSystem("adopt saved ad change limits");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.changeLimitsChosen) {
        return [];
      }

      return [
        new AdAccountWritesConfigured({
          adAccountId: command.adAccountId,
          ceiling: state.ceiling,
          changeLimits: command.changeLimits,
          status: state.status,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    AuthorizeAdAccountWrite: Effect.fn(function* (state, command) {
      yield* requireSystem("write to an ad network");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status !== "writesApproved") {
        return yield* new AdAccountNotApprovedForWrites();
      }

      if (exceedsDailyCap(command.dailyBudgetCents, state.ceiling)) {
        return yield* new AdSpendCeilingExceeded({
          dailyBudgetCapCents: state.ceiling.dailyBudgetCapCents,
          monthlySpendCeilingCents: state.ceiling.monthlySpendCeilingCents,
          proposedDailyBudgetCents: command.dailyBudgetCents,
        });
      }

      return awaitsFirstRun(state.committedTargetBudgets, command.changeId)
        ? [
            new AdAccountWriteStarted({
              adAccountId: command.adAccountId,
              changeId: command.changeId,
              workspaceId: command.workspaceId,
            }),
          ]
        : [];
    }),
    ConfigureAdAccountWrites: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "configure ad write approvals and spend caps");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return yield* new AdAccountDisconnectedError();
      }

      if (command.dailyBudgetCapCents > command.monthlySpendCeilingCents) {
        return yield* new InvalidSpendCeiling();
      }

      if (command.enableWrites && state.currency === undefined) {
        return yield* new AdAccountCurrencyUnknown();
      }

      if (
        command.currency !== undefined &&
        state.currency !== undefined &&
        command.currency !== state.currency
      ) {
        return yield* new InvalidSpendCeiling();
      }

      const nextStatus: AdAccountStatus = command.enableWrites
        ? "writesApproved"
        : "connectedReadOnly";
      const { ceiling, changeLimits, changeLimitsChosen } = state;
      const spending = {
        ceiling: {
          currency: state.currency ?? ("USD" as const),
          dailyBudgetCapCents: command.dailyBudgetCapCents,
          monthlySpendCeilingCents: command.monthlySpendCeilingCents,
        },
        ...changeLimitsAfter(state, command),
      };

      if (
        state.status === nextStatus &&
        isSameSpending({ ceiling, ...(changeLimitsChosen ? { changeLimits } : {}) }, spending)
      ) {
        return [];
      }

      return [
        new AdAccountWritesConfigured({
          adAccountId: command.adAccountId,
          ...spending,
          status: nextStatus,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ConnectAdAccount: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "connect an ad account");

      if (state._tag === "Connected" && state.workspaceId !== command.workspaceId) {
        return yield* new Forbidden({
          reason: "Ad account belongs to a different workspace.",
        });
      }

      const connection: { readonly [K in keyof ConnectAdAccount]: ConnectAdAccount[K] } = command;

      return [new AdAccountConnected({ ...connection, _tag: "AdAccountConnected" })];
    }),
    DisconnectAdAccount: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "disconnect an ad account");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return [];
      }

      return [
        new AdAccountDisconnected({
          adAccountId: command.adAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RecordAdAccountCleanup: Effect.fn(function* (state, command) {
      yield* requireSystem("record that an ad account was cleaned up");

      // Connected again since, or not cleaned up yet: the list keeps it as it is for the next sweep.
      return state._tag === "Connected" &&
        state.workspaceId === command.workspaceId &&
        state.externalAccountId === cleanedUpExternalAccountId &&
        isCleanedUpAdAccount(state)
        ? [
            new AdAccountCleanedUp({
              adAccountId: command.adAccountId,
              committedDailyBudgetCents: state.committedDailyBudgetCents,
              ...(state.currency !== undefined ? { currency: state.currency } : {}),
              workspaceId: command.workspaceId,
            }),
          ]
        : [];
    }),
    ReleaseAdAccountCommittedSpend: Effect.fn(function* (state, command) {
      yield* requireSystem("release committed ad spend");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      const budgets = committedBudgetsOf(state);
      const currentForTarget = dailyBudgetOf(budgets, command.targetRef);

      if (
        awaitsChange(state.committedTargetBudgets, command.targetRef) ||
        currentForTarget !== command.expectedTargetDailyBudgetCents ||
        currentForTarget === command.restoredTargetDailyBudgetCents
      ) {
        return [];
      }

      return [
        new AdAccountCommittedSpendUpdated({
          adAccountId: command.adAccountId,
          committedDailyBudgetCents: totalDailyBudgetWith(
            budgets,
            command.targetRef,
            command.restoredTargetDailyBudgetCents,
            false,
          ),
          targetDailyBudgetCents: command.restoredTargetDailyBudgetCents,
          targetRef: command.targetRef,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    SettleAdAccountChange: Effect.fn(function* (state, command) {
      yield* requireSystem("settle an ad change");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      const budgets = committedBudgetsOf(state);
      const settled = {
        budgetChanged: command.budgetChanged,
        changeId: command.changeId,
        recordedEarlier: command.recordedEarlier === true,
        targetRef: command.targetRef,
      };

      return [
        ...(isOpenChange(budgets, state.recentBudgetChanges, settled)
          ? [
              new AdAccountChangeSettled({
                adAccountId: command.adAccountId,
                ...(command.budgetChanged !== undefined
                  ? { budgetChanged: command.budgetChanged }
                  : {}),
                changeId: command.changeId,
                ...(command.recordedEarlier === true ? { recordedEarlier: true as const } : {}),
                targetRef: command.targetRef,
                workspaceId: command.workspaceId,
              }),
            ]
          : []),
        ...(command.dailyBudgetCents !== undefined &&
        settlesOnAnotherBudget(budgets, settled, command.dailyBudgetCents)
          ? [
              new AdAccountCommittedSpendUpdated({
                adAccountId: command.adAccountId,
                committedDailyBudgetCents: totalDailyBudgetOnceSettled(
                  budgets,
                  settled,
                  command.dailyBudgetCents,
                ),
                targetDailyBudgetCents: command.dailyBudgetCents,
                targetRef: command.targetRef,
                workspaceId: command.workspaceId,
              }),
            ]
          : []),
      ];
    }),
    SyncAdAccountMonthSpend: Effect.fn(function* (state, command) {
      yield* requireSystem("sync ad account spend");

      if (state._tag !== "Connected" || state.workspaceId !== command.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return yield* new AdAccountDisconnectedError();
      }

      const { running } = command;
      const budgets = committedBudgetsOf(state);

      if (
        state.currentMonthSpendCents === command.currentMonthSpendCents &&
        (command.currency === undefined || state.currency === command.currency) &&
        (running === undefined || isSameRead(budgets, state.runningBudgetsRead, running))
      ) {
        return [];
      }

      return [
        new AdAccountMonthSpendSynced({
          ...(running !== undefined
            ? {
                activeDailyBudgetCents: totalDailyBudget({
                  committedTargetBudgets: budgetsAfterRead(
                    budgets.committedTargetBudgets,
                    running.readAtMs,
                  ),
                  runningBudgets: running.budgets,
                }),
                running,
              }
            : {}),
          adAccountId: command.adAccountId,
          ...(command.currency !== undefined ? { currency: command.currency } : {}),
          currentMonthSpendCents: command.currentMonthSpendCents,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
  },
  events: [AdAccountCommittedSpendUpdated],
  evolve: {
    AdAccountChangeSettled: (state, event, { at }) => {
      if (state._tag !== "Connected") {
        return state;
      }

      const nextTargets = settleTargetBudget(
        state.committedTargetBudgets,
        {
          budgetChanged: event.budgetChanged,
          changeId: event.changeId,
          recordedEarlier: event.recordedEarlier === true,
          targetRef: event.targetRef,
        },
        DateTime.toEpochMillis(at),
      );

      return {
        ...state,
        committedDailyBudgetCents: coveringTotal(state.committedDailyBudgetCents, nextTargets),
        committedTargetBudgets: nextTargets,
        recentBudgetChanges: settleBudgetChange(
          state.recentBudgetChanges,
          event.changeId,
          event.budgetChanged,
        ),
        runningBudgets: reportConfirmedBudget(
          { committedTargetBudgets: nextTargets, runningBudgets: state.runningBudgets },
          event.targetRef,
        ),
      };
    },
    AdAccountCleanedUp: (state) => state,
    AdAccountCommittedSpendUpdated: (state, event, { at }) => {
      if (state._tag !== "Connected") {
        return state;
      }

      const { changeId = "", targetRef } = event;
      const earlierChangeIds = changesWaitingBefore(state.committedTargetBudgets, {
        changeId,
        targetRef,
      });
      const nextTargets = [
        ...state.committedTargetBudgets.filter((entry) => entry.targetRef !== event.targetRef),
        {
          changeId,
          // The amount a change ended on follows the event that says whether it ran.
          confirmed:
            event.changeId === undefined &&
            isConfirmedBudget(state.committedTargetBudgets, targetRef),
          // A change that waits to run doesn't lower what the campaign counted for before.
          dailyBudgetCents:
            event.changeId === undefined
              ? event.targetDailyBudgetCents
              : higherDailyBudget(
                  ownDailyBudgetOf(state.committedTargetBudgets, event.targetRef),
                  event.targetDailyBudgetCents,
                ),
          earlierChangeIds,
          overlapped: isOverlapping(earlierChangeIds),
          readSinceStarted: false,
          recordedEarlier:
            event.changeId === undefined &&
            wasRecordedEarlier(state.committedTargetBudgets, targetRef),
          settledAtMs: DateTime.toEpochMillis(at),
          started: false,
          targetRef: event.targetRef,
        },
      ];

      return {
        ...state,
        committedDailyBudgetCents: coveringTotal(event.committedDailyBudgetCents, nextTargets),
        committedTargetBudgets: nextTargets,
        runningBudgets: reportConfirmedBudget(
          { committedTargetBudgets: nextTargets, runningBudgets: state.runningBudgets },
          event.targetRef,
        ),
        ...(event.budgetChange !== undefined
          ? {
              recentBudgetChanges: rememberBudgetChange(
                state.recentBudgetChanges,
                {
                  budgetRef: event.budgetChange.budgetRef,
                  changeId: event.changeId ?? "",
                  previousDailyBudgetCents: event.budgetChange.previousDailyBudgetCents,
                },
                DateTime.toEpochMillis(at),
              ),
            }
          : {}),
        ...(event.campaignCreated === true
          ? {
              campaignsCreatedAtMs: rememberCampaignCreated(
                state.campaignsCreatedAtMs,
                DateTime.toEpochMillis(at),
              ),
            }
          : {}),
      };
    },
    AdAccountConnected: (state, event) => {
      const connection = {
        _tag: "Connected" as const,
        adAccountId: event.adAccountId,
        defaultAttributionWindow: event.defaultAttributionWindow,
        defaultConversionAction: event.defaultConversionAction,
        displayName: event.displayName,
        externalAccountId: event.externalAccountId,
        loginCustomerId: event.loginCustomerId,
        network: event.network,
        status: "connectedReadOnly" as const,
        vaultRef: event.vaultRef,
        workspaceId: event.workspaceId,
      };

      if (state._tag === "Connected" && state.workspaceId === event.workspaceId) {
        const resolvedCurrency = event.currency ?? state.currency;

        // Keep month-to-date spend, committed daily budgets, the owner's change limits and the last
        // 24 hours of changes, so reconnecting can't reset any spending limit.
        return {
          ...state,
          ...connection,
          ceiling: {
            currency: resolvedCurrency ?? ("USD" as const),
            dailyBudgetCapCents: 0,
            monthlySpendCeilingCents: 0,
          },
          ...(resolvedCurrency !== undefined ? { currency: resolvedCurrency } : {}),
          // Nothing was read while the account was disconnected.
          runningBudgetsRead: false,
        };
      }

      return {
        ...connection,
        // Safety-first default: every newly connected ad account starts read-only with 0 spend cap!
        ceiling: {
          currency: event.currency ?? ("USD" as const),
          dailyBudgetCapCents: 0,
          monthlySpendCeilingCents: 0,
        },
        campaignsCreatedAtMs: [],
        changeLimits: DEFAULT_AD_CHANGE_LIMITS,
        changeLimitsChosen: false,
        committedDailyBudgetCents: 0,
        committedTargetBudgets: [],
        ...(event.currency !== undefined ? { currency: event.currency } : {}),
        currentMonthSpendCents: 0,
        recentBudgetChanges: [],
        runningBudgets: [],
        runningBudgetsRead: false,
      };
    },
    AdAccountDisconnected: (state) =>
      state._tag === "Connected"
        ? {
            ...state,
            ceiling: {
              currency: state.currency ?? ("USD" as const),
              dailyBudgetCapCents: 0,
              monthlySpendCeilingCents: 0,
            },
            status: "disconnected" as const,
            vaultRef: null,
          }
        : state,
    AdAccountMonthSpendSynced: (state, event) => {
      if (state._tag !== "Connected") {
        return state;
      }

      const nextTargets =
        event.running === undefined
          ? state.committedTargetBudgets
          : budgetsAfterRead(state.committedTargetBudgets, event.running.readAtMs);
      const nextTotal =
        event.running === undefined
          ? (event.activeDailyBudgetCents ?? state.committedDailyBudgetCents)
          : totalDailyBudget({
              committedTargetBudgets: nextTargets,
              runningBudgets: event.running.budgets,
            });

      return {
        ...state,
        ...(event.currency !== undefined
          ? {
              ceiling: {
                ...state.ceiling,
                currency: event.currency,
              },
              currency: event.currency,
            }
          : {}),
        committedDailyBudgetCents: coveringTotal(nextTotal, nextTargets),
        committedTargetBudgets: nextTargets,
        currentMonthSpendCents: event.currentMonthSpendCents,
        runningBudgets: event.running?.budgets ?? state.runningBudgets,
        runningBudgetsRead: event.running === undefined ? state.runningBudgetsRead : true,
      };
    },
    AdAccountWriteStarted: (state, event) => {
      if (state._tag !== "Connected") {
        return state;
      }

      const nextTargets = startTargetBudget(state.committedTargetBudgets, event.changeId);

      return {
        ...state,
        committedDailyBudgetCents: coveringTotal(state.committedDailyBudgetCents, nextTargets),
        committedTargetBudgets: nextTargets,
      };
    },
    AdAccountWritesConfigured: (state, event) =>
      state._tag === "Connected"
        ? {
            ...state,
            ceiling: event.ceiling,
            changeLimits: event.changeLimits ?? state.changeLimits,
            changeLimitsChosen: state.changeLimitsChosen || event.changeLimits !== undefined,
            status: event.status,
          }
        : state,
  },
  id: AdAccountId,
  initial: { _tag: "Absent" },
  invariants: {
    CommittedSpendCoversTrackedTargets: (state) =>
      state._tag !== "Connected" ||
      (state.committedDailyBudgetCents >= 0 &&
        state.committedDailyBudgetCents >= sumCommittedTargetBudgets(state.committedTargetBudgets)),
    DailyCapNeverExceedsMonthlyCeiling: (state) =>
      state._tag !== "Connected" ||
      state.ceiling.dailyBudgetCapCents <= state.ceiling.monthlySpendCeilingCents,
    DisconnectedAccountDropsVaultAndCaps: (state) =>
      state._tag !== "Connected" ||
      state.status !== "disconnected" ||
      (state.vaultRef === null &&
        state.ceiling.dailyBudgetCapCents === 0 &&
        state.ceiling.monthlySpendCeilingCents === 0),
  },
  keyOf: (command) => command.adAccountId,
  reply: {
    ConnectAdAccount: (state) => ({
      adAccountId: state._tag === "Connected" ? state.adAccountId : AdAccountId.make("absent"),
    }),
  },
  state: AdAccountState,
}) {}

/**
 * Removes what the ad network told Peal about a disconnected ad account: every synced spend
 * total, its name, its external and manager account IDs, and its conversion action. The connection
 * record itself stays, so past Change Sheets keep a valid reference. Only run it on an account whose status is `disconnected`, and send
 * `RecordAdAccountCleanup` afterwards: the PostgreSQL runtime keeps no log in `WorkspaceAds`, so
 * the list doesn't follow by itself.
 */
export class ScrubDisconnectedAdAccount extends Domain.Rewrite("ScrubDisconnectedAdAccount", {
  events: {
    AdAccountConnected: (event) =>
      event.displayName === cleanedUpAdAccountName &&
      event.externalAccountId === cleanedUpExternalAccountId &&
      event.loginCustomerId === "" &&
      event.defaultConversionAction === ""
        ? event
        : new AdAccountConnected({
            adAccountId: event.adAccountId,
            ...(event.currency !== undefined ? { currency: event.currency } : {}),
            defaultAttributionWindow: event.defaultAttributionWindow,
            displayName: cleanedUpAdAccountName,
            externalAccountId: cleanedUpExternalAccountId,
            network: event.network,
            vaultRef: event.vaultRef,
            workspaceId: event.workspaceId,
          }),
    AdAccountMonthSpendSynced: () => null,
  },
  of: AdAccount,
}) {}
