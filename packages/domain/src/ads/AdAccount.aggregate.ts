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

export class AdAccountMonthSpendSynced extends Domain.Event("AdAccountMonthSpendSynced", {
  activeDailyBudgetCents: Schema.optionalKey(AdCents),
  adAccountId: AdAccountId,
  currency: Schema.optionalKey(Iso4217Currency),
  currentMonthSpendCents: AdCents,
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
  committedDailyBudgetCents: AdCents,
  targetDailyBudgetCents: AdCents,
  targetRef: Schema.NonEmptyString,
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
    activeDailyBudgetCents: Schema.optionalKey(AdCents),
    adAccountId: AdAccountId,
    currency: Schema.optionalKey(Iso4217Currency),
    currentMonthSpendCents: AdCents,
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

/**
 * Checked by the ads executor right before it writes to the ad network: an approval only counts
 * while the owner still allows writes and the budget still fits the daily cap.
 */
export class AuthorizeAdAccountWrite extends Domain.Command("AuthorizeAdAccountWrite", {
  events: [],
  input: {
    adAccountId: AdAccountId,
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

export const CommittedTargetBudget = Schema.Struct({
  dailyBudgetCents: AdCents,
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

export const sumOtherCommittedTargetBudgets = (
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): number => {
  let total = 0;

  for (const entry of budgets) {
    if (entry.targetRef !== targetRef) {
      total += entry.dailyBudgetCents;
    }
  }

  return total;
};

export const lookupCommittedTargetBudget = (
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): number => {
  const found = budgets.find((entry) => entry.targetRef === targetRef);
  return found !== undefined ? found.dailyBudgetCents : 0;
};

export const computeOtherTargetsCommittedDailyBudget = (
  existingCommitted: number,
  budgets: readonly CommittedTargetBudget[],
  targetRef: string,
): number => {
  const previousForTarget = lookupCommittedTargetBudget(budgets, targetRef);
  const adjustedCommitted =
    existingCommitted > previousForTarget ? existingCommitted - previousForTarget : 0;
  const trackedOtherTargets = sumOtherCommittedTargetBudgets(budgets, targetRef);

  return Math.max(adjustedCommitted, trackedOtherTargets);
};

export interface CommittedBudgetSplit {
  readonly others: number;
  readonly target: number;
}

/**
 * Splits what an account has committed between one campaign and the others. `runningDailyBudgetCents`
 * is what the network already spends on that campaign, which the synced total includes. A campaign
 * Peal never changed before therefore still counts once.
 */
export const splitCommittedBudget = (
  account: {
    readonly committedDailyBudgetCents: number;
    readonly committedTargetBudgets: readonly CommittedTargetBudget[];
  },
  targetRef: string,
  runningDailyBudgetCents: number,
): CommittedBudgetSplit => {
  const tracked = lookupCommittedTargetBudget(account.committedTargetBudgets, targetRef);
  const trackedOthers = sumOtherCommittedTargetBudgets(account.committedTargetBudgets, targetRef);
  const target = Math.max(tracked, runningDailyBudgetCents);
  // Budgets of running campaigns the network reported and Peal does not track.
  const untrackedOthers = account.committedDailyBudgetCents - trackedOthers - target;

  return { others: trackedOthers + Math.max(0, untrackedOthers), target };
};

const DAY_MS = 86_400_000;

export const RecentBudgetChange = Schema.Struct({
  atMs: Schema.Int,
  budgetRef: Schema.NonEmptyString,
  previousDailyBudgetCents: AdCents,
});
export type RecentBudgetChange = typeof RecentBudgetChange.Type;

export interface DailyBudgetChange {
  readonly budgetRef: string;
  readonly fromDailyBudgetCents: number;
  readonly toDailyBudgetCents: number;
}

/** What a budget was before its first change in the last 24 hours, or what it is now. */
export const budgetBaselineOver24h = (
  recent: readonly RecentBudgetChange[],
  change: DailyBudgetChange,
  nowMs: number,
): number =>
  recent.find((earlier) => earlier.budgetRef === change.budgetRef && earlier.atMs > nowMs - DAY_MS)
    ?.previousDailyBudgetCents ?? change.fromDailyBudgetCents;

/** Whether a change, added to every other one in the last 24 hours, moves a budget too far. */
export const exceeds24hBudgetChange = (
  recent: readonly RecentBudgetChange[],
  change: DailyBudgetChange,
  max24hBudgetDeltaPct: number,
  nowMs: number,
): boolean =>
  exceedsBudgetChangeLimit(
    budgetBaselineOver24h(recent, change, nowMs),
    change.toDailyBudgetCents,
    max24hBudgetDeltaPct,
  );

export const reachedCampaignCreationLimit = (
  createdAtMs: readonly number[],
  maxCampaignsCreatedPer24h: number,
  nowMs: number,
): boolean =>
  createdAtMs.filter((atMs) => atMs > nowMs - DAY_MS).length >= maxCampaignsCreatedPer24h;

/** Adds a budget change and forgets the ones older than 24 hours. */
export const rememberBudgetChange = (
  recent: readonly RecentBudgetChange[],
  change: Omit<RecentBudgetChange, "atMs">,
  atMs: number,
): readonly RecentBudgetChange[] => [
  ...recent.filter((earlier) => earlier.atMs > atMs - DAY_MS),
  { ...change, atMs },
];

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

      return [];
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

      const currentForTarget = lookupCommittedTargetBudget(
        state.committedTargetBudgets,
        cmd.targetRef,
      );

      if (
        currentForTarget !== cmd.expectedTargetDailyBudgetCents ||
        currentForTarget === cmd.restoredTargetDailyBudgetCents
      ) {
        return [];
      }

      const otherTargetsCommitted = computeOtherTargetsCommittedDailyBudget(
        state.committedDailyBudgetCents,
        state.committedTargetBudgets,
        cmd.targetRef,
      );

      return [
        new AdAccountCommittedSpendUpdated({
          adAccountId: cmd.adAccountId,
          committedDailyBudgetCents: otherTargetsCommitted + cmd.restoredTargetDailyBudgetCents,
          targetDailyBudgetCents: cmd.restoredTargetDailyBudgetCents,
          targetRef: cmd.targetRef,
          workspaceId: cmd.workspaceId,
        }),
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

      const nextCommittedDailyBudgetCents =
        cmd.activeDailyBudgetCents !== undefined
          ? Math.max(
              cmd.activeDailyBudgetCents,
              sumCommittedTargetBudgets(state.committedTargetBudgets),
            )
          : state.committedDailyBudgetCents;

      const currencyChanged = cmd.currency !== undefined && state.currency !== cmd.currency;

      if (
        state.currentMonthSpendCents === cmd.currentMonthSpendCents &&
        state.committedDailyBudgetCents === nextCommittedDailyBudgetCents &&
        !currencyChanged
      ) {
        return [];
      }

      return [
        new AdAccountMonthSpendSynced({
          ...(cmd.activeDailyBudgetCents !== undefined
            ? { activeDailyBudgetCents: nextCommittedDailyBudgetCents }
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
    AdAccountCommittedSpendUpdated: (state, event, { at }) => {
      if (state._tag !== "Connected") {
        return state;
      }

      const otherTargets = state.committedTargetBudgets.filter(
        (entry) => entry.targetRef !== event.targetRef,
      );
      const nextTargets =
        event.targetDailyBudgetCents > 0
          ? [
              ...otherTargets,
              {
                dailyBudgetCents: event.targetDailyBudgetCents,
                targetRef: event.targetRef,
              },
            ]
          : otherTargets;

      return {
        ...state,
        committedDailyBudgetCents: Math.max(
          event.committedDailyBudgetCents,
          sumCommittedTargetBudgets(nextTargets),
        ),
        committedTargetBudgets: nextTargets,
        ...(event.budgetChange !== undefined
          ? {
              recentBudgetChanges: rememberBudgetChange(
                state.recentBudgetChanges,
                event.budgetChange,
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
    AdAccountMonthSpendSynced: (state, event) =>
      state._tag === "Connected"
        ? {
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
            ...(event.activeDailyBudgetCents !== undefined
              ? {
                  committedDailyBudgetCents: Math.max(
                    event.activeDailyBudgetCents,
                    sumCommittedTargetBudgets(state.committedTargetBudgets),
                  ),
                }
              : {}),
            currentMonthSpendCents: event.currentMonthSpendCents,
          }
        : state,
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
