import * as Domain from "@alchemy.run/domain";
import {
  AdAccountStatus,
  AdNetwork,
  AdSpendCeiling,
  AttributionWindow,
  Iso4217Currency,
} from "@peal/shared/Ads";
import { AdAccountId, WorkspaceId } from "@peal/shared/Ids";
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

export const AdAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Connected", {
    adAccountId: AdAccountId,
    ceiling: AdSpendCeiling,
    committedDailyBudgetCents: AdCents,
    committedTargetBudgets: Schema.Array(CommittedTargetBudget),
    currency: Schema.optionalKey(Iso4217Currency),
    currentMonthSpendCents: AdCents,
    defaultAttributionWindow: AttributionWindow,
    displayName: Schema.NonEmptyString,
    externalAccountId: Schema.NonEmptyString,
    network: AdNetwork,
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
  ],
  decide: {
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

      const nextStatus: AdAccountStatus = cmd.enableWrites ? "writesApproved" : "connectedReadOnly";

      return [
        new AdAccountWritesConfigured({
          adAccountId: cmd.adAccountId,
          ceiling: {
            currency: state.currency ?? ("USD" as const),
            dailyBudgetCapCents: cmd.dailyBudgetCapCents,
            monthlySpendCeilingCents: cmd.monthlySpendCeilingCents,
          },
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
    AdAccountCommittedSpendUpdated: (state, event) => {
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
      };
    },
    AdAccountConnected: (state, event) => {
      const preservedCurrency =
        state._tag === "Connected" && state.workspaceId === event.workspaceId
          ? state.currency
          : undefined;
      const resolvedCurrency = event.currency ?? preservedCurrency;

      return {
        _tag: "Connected" as const,
        adAccountId: event.adAccountId,
        // Safety-first default: every newly connected ad account starts read-only with 0 spend cap!
        // Preserve accumulated month-to-date spend & committed daily budgets across reconnects
        // so disconnecting and reconnecting cannot reset monthly spend ceiling enforcement.
        ceiling: {
          currency: resolvedCurrency ?? ("USD" as const),
          dailyBudgetCapCents: 0,
          monthlySpendCeilingCents: 0,
        },
        committedDailyBudgetCents:
          state._tag === "Connected" && state.workspaceId === event.workspaceId
            ? state.committedDailyBudgetCents
            : 0,
        committedTargetBudgets:
          state._tag === "Connected" && state.workspaceId === event.workspaceId
            ? state.committedTargetBudgets
            : [],
        ...(resolvedCurrency !== undefined ? { currency: resolvedCurrency } : {}),
        currentMonthSpendCents:
          state._tag === "Connected" && state.workspaceId === event.workspaceId
            ? state.currentMonthSpendCents
            : 0,
        defaultAttributionWindow: event.defaultAttributionWindow,
        displayName: event.displayName,
        externalAccountId: event.externalAccountId,
        network: event.network,
        status: "connectedReadOnly" as const,
        vaultRef: event.vaultRef,
        workspaceId: event.workspaceId,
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
        ? { ...state, ceiling: event.ceiling, status: event.status }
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
