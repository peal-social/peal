import * as Domain from "@alchemy.run/domain";
import { AdAccountStatus, AdNetwork, AdSpendCeiling, AttributionWindow } from "@peal/shared/Ads";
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
export class InvalidSpendCeiling extends Domain.Rejection("InvalidSpendCeiling") {}

export class AdAccountConnected extends Domain.Event("AdAccountConnected", {
  adAccountId: AdAccountId,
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
    InvalidSpendCeiling,
  ],
}) {}

export class SyncAdAccountMonthSpend extends Domain.Command("SyncAdAccountMonthSpend", {
  events: [AdAccountMonthSpendSynced],
  input: {
    activeDailyBudgetCents: Schema.optionalKey(AdCents),
    adAccountId: AdAccountId,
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

export const CommittedTargetBudget = Schema.Struct({
  dailyBudgetCents: AdCents,
  targetRef: Schema.NonEmptyString,
});
export type CommittedTargetBudget = typeof CommittedTargetBudget.Type;

export const lookupCommittedTargetBudget = (
  budgets: readonly CommittedTargetBudget[] | undefined,
  targetRef: string,
): number => {
  if (budgets === undefined) return 0;
  const found = budgets.find((entry) => entry.targetRef === targetRef);
  return found !== undefined ? found.dailyBudgetCents : 0;
};

export const computeOtherTargetsCommittedDailyBudget = (
  existingCommitted: number | undefined,
  budgets: readonly CommittedTargetBudget[] | undefined,
  targetRef: string,
): number => {
  const total = existingCommitted ?? 0;
  const previousForTarget = lookupCommittedTargetBudget(budgets, targetRef);
  return total > previousForTarget ? total - previousForTarget : 0;
};

export const computeNextTargetDailyBudget = (
  kind: string,
  budgets: readonly CommittedTargetBudget[] | undefined,
  targetRef: string,
  proposedDailyBudgetCents: number,
): number => {
  if (kind === "pauseCampaign") return 0;
  if (kind === "addNegativeKeyword") return lookupCommittedTargetBudget(budgets, targetRef);
  return proposedDailyBudgetCents;
};

export const computeNextTotalCommittedDailyBudget = (
  kind: string,
  existingCommitted: number | undefined,
  budgets: readonly CommittedTargetBudget[] | undefined,
  targetRef: string,
  proposedDailyBudgetCents: number,
): number => {
  const total = existingCommitted ?? 0;
  if (kind === "addNegativeKeyword") return total;
  const otherTargets = computeOtherTargetsCommittedDailyBudget(total, budgets, targetRef);
  if (kind === "pauseCampaign") return otherTargets;
  return otherTargets + proposedDailyBudgetCents;
};

export const AdAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Connected", {
    adAccountId: AdAccountId,
    ceiling: AdSpendCeiling,
    committedDailyBudgetCents: Schema.optionalKey(AdCents),
    committedTargetBudgets: Schema.optionalKey(Schema.Array(CommittedTargetBudget)),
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

      const nextStatus: AdAccountStatus = cmd.enableWrites ? "writesApproved" : "connectedReadOnly";

      return [
        new AdAccountWritesConfigured({
          adAccountId: cmd.adAccountId,
          ceiling: {
            currency: "USD",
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
    SyncAdAccountMonthSpend: Effect.fn(function* (state, cmd) {
      yield* requireSystem("sync ad account spend");

      if (state._tag !== "Connected" || state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (state.status === "disconnected") {
        return yield* new AdAccountDisconnectedError();
      }

      return [
        new AdAccountMonthSpendSynced({
          ...(cmd.activeDailyBudgetCents !== undefined
            ? { activeDailyBudgetCents: cmd.activeDailyBudgetCents }
            : {}),
          adAccountId: cmd.adAccountId,
          currentMonthSpendCents: cmd.currentMonthSpendCents,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  events: [AdAccountCommittedSpendUpdated],
  evolve: {
    AdAccountCommittedSpendUpdated: (state, event) =>
      state._tag === "Connected"
        ? {
            ...state,
            committedDailyBudgetCents: event.committedDailyBudgetCents,
            committedTargetBudgets: [
              ...(state.committedTargetBudgets ?? []).filter(
                (entry) => entry.targetRef !== event.targetRef,
              ),
              {
                dailyBudgetCents: event.targetDailyBudgetCents,
                targetRef: event.targetRef,
              },
            ],
          }
        : state,
    AdAccountConnected: (state, event) => ({
      _tag: "Connected" as const,
      adAccountId: event.adAccountId,
      // Safety-first default: every newly connected ad account starts read-only with $0 spend cap!
      // Preserve accumulated month-to-date spend & committed daily budgets across reconnects
      // so disconnecting and reconnecting cannot reset monthly spend ceiling enforcement.
      ceiling: {
        currency: "USD" as const,
        dailyBudgetCapCents: 0,
        monthlySpendCeilingCents: 0,
      },
      committedDailyBudgetCents:
        state._tag === "Connected" && state.workspaceId === event.workspaceId
          ? (state.committedDailyBudgetCents ?? 0)
          : 0,
      committedTargetBudgets:
        state._tag === "Connected" && state.workspaceId === event.workspaceId
          ? (state.committedTargetBudgets ?? [])
          : [],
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
    }),
    AdAccountDisconnected: (state) =>
      state._tag === "Connected"
        ? {
            ...state,
            ceiling: {
              currency: "USD" as const,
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
            ...(event.activeDailyBudgetCents !== undefined
              ? { committedDailyBudgetCents: event.activeDailyBudgetCents }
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
