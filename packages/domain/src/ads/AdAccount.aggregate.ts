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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  requireHumanOwner,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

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

export class AdAccountConnected extends Domain.Event("AdAccountConnected", {
  adAccountId: AdAccountId,
  currency: Schema.optionalKey(Iso4217Currency),
  defaultAttributionWindow: AttributionWindow,
  displayName: Schema.NonEmptyString,
  externalAccountId: Schema.NonEmptyString,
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

export class ConnectAdAccount extends Domain.Command("ConnectAdAccount", {
  events: [AdAccountConnected],
  input: {
    adAccountId: AdAccountId,
    currency: Schema.optionalKey(Iso4217Currency),
    defaultAttributionWindow: AttributionWindow,
    displayName: Schema.NonEmptyString,
    externalAccountId: Schema.NonEmptyString,
    network: AdNetwork,
    vaultRef: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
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
 * higher of the budget before and after it. It counts instead of what the ad network reported, until
 * a sync that started after the change was over.
 */
export const CommittedTargetBudget = Schema.Struct({
  /** The change that still has to run, or empty. No sync replaces the budget before it is over. */
  changeId: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  dailyBudgetCents: AdCents,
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

interface CommittedBudgets {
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
 * a change waits to run, the campaign may still be on either, so the higher one counts.
 */
export const dailyBudgetOf = (account: CommittedBudgets, targetRef: string): number => {
  const own = account.committedTargetBudgets.find((entry) => entry.targetRef === targetRef);
  const reported =
    account.runningBudgets.find((entry) => entry.targetRef === targetRef)?.dailyBudgetCents ?? 0;

  if (own === undefined) {
    return reported;
  }

  return own.changeId === ""
    ? own.dailyBudgetCents
    : higherDailyBudget(own.dailyBudgetCents, reported);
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

/** The account's daily total once one campaign is given another budget. */
export const totalDailyBudgetWith = (
  account: CommittedBudgets,
  targetRef: string,
  dailyBudgetCents: number,
): number =>
  totalDailyBudget({
    committedTargetBudgets: [
      ...account.committedTargetBudgets.filter((entry) => entry.targetRef !== targetRef),
      { changeId: "", dailyBudgetCents, settledAtMs: 0, started: false, targetRef },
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
  );

/** The account's daily total once a change is over and its campaign counts for this budget. */
export const totalDailyBudgetOnceSettled = (
  account: CommittedBudgets,
  change: { readonly changeId: string; readonly targetRef: string },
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

/** Marks what a change gave a campaign as over, under the campaign's own id. */
export const settleTargetBudget = (
  budgets: readonly CommittedTargetBudget[],
  change: { readonly changeId: string; readonly targetRef: string },
  atMs: number,
): readonly CommittedTargetBudget[] => {
  const settled = budgets.find((entry) => entry.changeId === change.changeId);

  return settled === undefined
    ? budgets
    : [
        ...budgets.filter(
          (entry) => entry.changeId !== change.changeId && entry.targetRef !== change.targetRef,
        ),
        {
          changeId: "",
          dailyBudgetCents: settled.dailyBudgetCents,
          settledAtMs: atMs,
          started: false,
          targetRef: change.targetRef,
        },
      ];
};

/**
 * Whether the end of a change gives a campaign another amount than it counts for now. A change that
 * was replaced by a later one on the same campaign no longer has an amount of its own. If it ran
 * after that later one, the campaign counts for at least what it set.
 */
export const settlesOnAnotherBudget = (
  account: CommittedBudgets,
  change: {
    readonly budgetChanged: boolean | undefined;
    readonly changeId: string;
    readonly targetRef: string;
  },
  dailyBudgetCents: number,
): boolean => {
  const held = account.committedTargetBudgets.find((entry) => entry.changeId === change.changeId);
  if (held !== undefined) {
    return dailyBudgetOf(account, held.targetRef) !== dailyBudgetCents;
  }

  return (
    change.budgetChanged === true &&
    !awaitsChange(account.committedTargetBudgets, change.targetRef) &&
    dailyBudgetCents > dailyBudgetOf(account, change.targetRef)
  );
};

/** Whether a month passes the owner's ceiling when an account spends this much on each day left. */
export const passesMonthlyCeiling = (month: {
  readonly dailyBudgetCents: number;
  readonly monthlySpendCeilingCents: number;
  readonly remainingDays: number;
  readonly spentCents: number;
}): boolean =>
  month.spentCents + month.dailyBudgetCents * month.remainingDays > month.monthlySpendCeilingCents;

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

/** Whether a sync brings the same running budgets again and replaces none of Peal's own. */
export const isSameRead = (
  account: CommittedBudgets,
  wasRead: boolean,
  read: typeof RunningBudgetsRead.Type,
): boolean =>
  wasRead &&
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
  change: DailyBudgetChange,
  max24hBudgetDeltaPct: number,
  nowMs: number,
): number => {
  const confirmed = baselineOver24h(
    recent.filter((earlier) => earlier.confirmed),
    change,
    nowMs,
  );

  return exceedsBudgetChangeLimit(confirmed, change.toDailyBudgetCents, max24hBudgetDeltaPct)
    ? confirmed
    : baselineOver24h(recent, change, nowMs);
};

/** Whether a change, added to every other one in the last 24 hours, moves a budget too far. */
export const exceeds24hBudgetChange = (
  recent: readonly RecentBudgetChange[],
  change: DailyBudgetChange,
  max24hBudgetDeltaPct: number,
  nowMs: number,
): boolean =>
  exceedsBudgetChangeLimit(
    budgetBaselineOver24h(recent, change, max24hBudgetDeltaPct, nowMs),
    change.toDailyBudgetCents,
    max24hBudgetDeltaPct,
  );

export const reachedCampaignCreationLimit = (
  createdAtMs: readonly number[],
  maxCampaignsCreatedPer24h: number,
  nowMs: number,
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
  account.committedTargetBudgets.some((entry) => entry.changeId === change.changeId) ||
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
    displayName: Schema.NonEmptyString,
    externalAccountId: Schema.NonEmptyString,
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
  ],
  decide: {
    AdoptAdAccountChangeLimits: Effect.fn(function* (state, cmd) {
      yield* requireSystem("adopt saved ad change limits");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.changeLimitsChosen) {
        return [];
      }

      return [
        new AdAccountWritesConfigured({
          adAccountId: cmd.adAccountId,
          ceiling: state.ceiling,
          changeLimits: cmd.changeLimits,
          status: state.status,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    AuthorizeAdAccountWrite: Effect.fn(function* (state, cmd) {
      yield* requireSystem("write to an ad network");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status !== "writesApproved") {
        return yield* new AdAccountNotApprovedForWrites();
      }

      if (cmd.dailyBudgetCents > state.ceiling.dailyBudgetCapCents) {
        return yield* new AdSpendCeilingExceeded({
          dailyBudgetCapCents: state.ceiling.dailyBudgetCapCents,
          monthlySpendCeilingCents: state.ceiling.monthlySpendCeilingCents,
          proposedDailyBudgetCents: cmd.dailyBudgetCents,
        });
      }

      return awaitsFirstRun(state.committedTargetBudgets, cmd.changeId)
        ? [
            new AdAccountWriteStarted({
              adAccountId: cmd.adAccountId,
              changeId: cmd.changeId,
              workspaceId: cmd.workspaceId,
            }),
          ]
        : [];
    }),
    ConfigureAdAccountWrites: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(
        cmd.workspaceId,
        "configure ad write approvals and spend caps",
      );

      if (
        cmd.enableWrites &&
        actor._tag === "Member" &&
        actor.entitlements !== undefined &&
        !actor.entitlements.adsWriteApprovalEnabled
      ) {
        return yield* new Forbidden({
          reason: "Ad write approvals require the Pro plan or higher (or self-hosted mode).",
        });
      }

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return yield* new AdAccountDisconnectedError();
      }

      if (cmd.dailyBudgetCapCents > cmd.monthlySpendCeilingCents) {
        return yield* new InvalidSpendCeiling();
      }

      if (cmd.enableWrites && state.currency === undefined) {
        return yield* new AdAccountCurrencyUnknown();
      }

      if (
        cmd.currency !== undefined &&
        state.currency !== undefined &&
        cmd.currency !== state.currency
      ) {
        return yield* new InvalidSpendCeiling();
      }

      const choosesChangeLimits =
        state.changeLimitsChosen ||
        cmd.learningPhaseWarnDeltaPct !== undefined ||
        cmd.max24hBudgetDeltaPct !== undefined ||
        cmd.maxCampaignsCreatedPer24h !== undefined;
      const nextStatus: AdAccountStatus = cmd.enableWrites ? "writesApproved" : "connectedReadOnly";

      return [
        new AdAccountWritesConfigured({
          adAccountId: cmd.adAccountId,
          ceiling: {
            currency: state.currency ?? ("USD" as const),
            dailyBudgetCapCents: cmd.dailyBudgetCapCents,
            monthlySpendCeilingCents: cmd.monthlySpendCeilingCents,
          },
          // A limit the caller leaves out keeps the owner's earlier choice.
          ...(choosesChangeLimits
            ? {
                changeLimits: {
                  learningPhaseWarnDeltaPct:
                    cmd.learningPhaseWarnDeltaPct ?? state.changeLimits.learningPhaseWarnDeltaPct,
                  max24hBudgetDeltaPct:
                    cmd.max24hBudgetDeltaPct ?? state.changeLimits.max24hBudgetDeltaPct,
                  maxCampaignsCreatedPer24h:
                    cmd.maxCampaignsCreatedPer24h ?? state.changeLimits.maxCampaignsCreatedPer24h,
                },
              }
            : {}),
          status: nextStatus,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ConnectAdAccount: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "connections:manage");

      if (state._tag === "Connected" && state.workspaceId !== cmd.workspaceId) {
        return yield* new Forbidden({
          reason: "Ad account belongs to a different workspace.",
        });
      }

      return [
        new AdAccountConnected({
          adAccountId: cmd.adAccountId,
          ...(cmd.currency !== undefined ? { currency: cmd.currency } : {}),
          defaultAttributionWindow: cmd.defaultAttributionWindow,
          displayName: cmd.displayName,
          externalAccountId: cmd.externalAccountId,
          network: cmd.network,
          vaultRef: cmd.vaultRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    DisconnectAdAccount: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "disconnect an ad account");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return [];
      }

      return [
        new AdAccountDisconnected({
          adAccountId: cmd.adAccountId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ReleaseAdAccountCommittedSpend: Effect.fn(function* (state, cmd) {
      yield* requireSystem("release committed ad spend");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      const budgets = committedBudgetsOf(state);
      const currentForTarget = dailyBudgetOf(budgets, cmd.targetRef);

      if (
        awaitsChange(state.committedTargetBudgets, cmd.targetRef) ||
        currentForTarget !== cmd.expectedTargetDailyBudgetCents ||
        currentForTarget === cmd.restoredTargetDailyBudgetCents
      ) {
        return [];
      }

      return [
        new AdAccountCommittedSpendUpdated({
          adAccountId: cmd.adAccountId,
          committedDailyBudgetCents: totalDailyBudgetWith(
            budgets,
            cmd.targetRef,
            cmd.restoredTargetDailyBudgetCents,
          ),
          targetDailyBudgetCents: cmd.restoredTargetDailyBudgetCents,
          targetRef: cmd.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    SettleAdAccountChange: Effect.fn(function* (state, cmd) {
      yield* requireSystem("settle an ad change");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      const budgets = committedBudgetsOf(state);
      const settled = {
        budgetChanged: cmd.budgetChanged,
        changeId: cmd.changeId,
        targetRef: cmd.targetRef,
      };

      return [
        ...(isOpenChange(budgets, state.recentBudgetChanges, settled)
          ? [
              new AdAccountChangeSettled({
                adAccountId: cmd.adAccountId,
                ...(cmd.budgetChanged !== undefined ? { budgetChanged: cmd.budgetChanged } : {}),
                changeId: cmd.changeId,
                targetRef: cmd.targetRef,
                workspaceId: cmd.workspaceId,
              }),
            ]
          : []),
        ...(cmd.dailyBudgetCents !== undefined &&
        settlesOnAnotherBudget(budgets, settled, cmd.dailyBudgetCents)
          ? [
              new AdAccountCommittedSpendUpdated({
                adAccountId: cmd.adAccountId,
                committedDailyBudgetCents: totalDailyBudgetOnceSettled(
                  budgets,
                  settled,
                  cmd.dailyBudgetCents,
                ),
                targetDailyBudgetCents: cmd.dailyBudgetCents,
                targetRef: cmd.targetRef,
                workspaceId: cmd.workspaceId,
              }),
            ]
          : []),
      ];
    }),
    SyncAdAccountMonthSpend: Effect.fn(function* (state, cmd) {
      yield* requireSystem("sync ad account spend");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return yield* new AdAccountDisconnectedError();
      }

      const { running } = cmd;
      const budgets = committedBudgetsOf(state);

      if (
        state.currentMonthSpendCents === cmd.currentMonthSpendCents &&
        (cmd.currency === undefined || state.currency === cmd.currency) &&
        (running === undefined || isSameRead(budgets, state.runningBudgetsRead, running))
      ) {
        return [];
      }

      return [
        new AdAccountMonthSpendSynced({
          ...(running !== undefined
            ? {
                activeDailyBudgetCents: totalDailyBudget({
                  committedTargetBudgets: budgetsNewerThan(
                    budgets.committedTargetBudgets,
                    running.readAtMs,
                  ),
                  runningBudgets: running.budgets,
                }),
                running,
              }
            : {}),
          adAccountId: cmd.adAccountId,
          ...(cmd.currency !== undefined ? { currency: cmd.currency } : {}),
          currentMonthSpendCents: cmd.currentMonthSpendCents,
          workspaceId: cmd.workspaceId,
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
        { changeId: event.changeId, targetRef: event.targetRef },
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
      };
    },
    AdAccountCommittedSpendUpdated: (state, event, { at }) => {
      if (state._tag !== "Connected") {
        return state;
      }

      const nextTargets = [
        ...state.committedTargetBudgets.filter((entry) => entry.targetRef !== event.targetRef),
        {
          changeId: event.changeId ?? "",
          // A change that waits to run doesn't lower what the campaign counted for before.
          dailyBudgetCents:
            event.changeId === undefined
              ? event.targetDailyBudgetCents
              : higherDailyBudget(
                  ownDailyBudgetOf(state.committedTargetBudgets, event.targetRef),
                  event.targetDailyBudgetCents,
                ),
          settledAtMs: DateTime.toEpochMillis(at),
          started: false,
          targetRef: event.targetRef,
        },
      ];

      return {
        ...state,
        committedDailyBudgetCents: coveringTotal(event.committedDailyBudgetCents, nextTargets),
        committedTargetBudgets: nextTargets,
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
        displayName: event.displayName,
        externalAccountId: event.externalAccountId,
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
          : budgetsNewerThan(state.committedTargetBudgets, event.running.readAtMs);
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
  keyOf: (cmd) => cmd.adAccountId,
  reply: {
    ConnectAdAccount: (state) => ({
      adAccountId: state._tag === "Connected" ? state.adAccountId : AdAccountId.make("absent"),
    }),
  },
  state: AdAccountState,
}) {}

/**
 * Removes what the ad network told Peal about a disconnected ad account: every synced spend
 * total, its name, and its external ID. The connection record itself stays, so past Change
 * Sheets keep a valid reference. Only run it on an account whose status is `disconnected`.
 */
export class ScrubDisconnectedAdAccount extends Domain.Rewrite("ScrubDisconnectedAdAccount", {
  events: {
    AdAccountConnected: (event) =>
      event.displayName === "Disconnected ad account" && event.externalAccountId === "removed"
        ? event
        : new AdAccountConnected({
            adAccountId: event.adAccountId,
            ...(event.currency !== undefined ? { currency: event.currency } : {}),
            defaultAttributionWindow: event.defaultAttributionWindow,
            displayName: "Disconnected ad account",
            externalAccountId: "removed",
            network: event.network,
            vaultRef: event.vaultRef,
            workspaceId: event.workspaceId,
          }),
    AdAccountMonthSpendSynced: () => null,
  },
  of: AdAccount,
}) {}
