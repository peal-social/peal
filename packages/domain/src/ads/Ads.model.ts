import * as Domain from "@alchemy.run/domain";
import {
  AdAccountStatus,
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdSpendCeiling,
} from "@peal/shared/Ads";
import { AdAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { system } from "../shared/Actor.ts";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { CurrentActor } from "../shared/CurrentActor.context.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { AdAccount, AdCents } from "./AdAccount.aggregate.ts";
import {
  AdChangeApproved,
  AdChangeProposal,
  AdChangeRollbackRequested,
  ApproveAdChangeDecision,
  MarkAdChangeFailed,
  MarkAdChangeVerified,
} from "./AdChangeProposal.aggregate.ts";
import { AdExecutor } from "./AdExecutor.external.ts";

export { AdExecutionError, AdExecutor } from "./AdExecutor.external.ts";

export class AdChangeExecution extends Domain.Policy("AdChangeExecution", {
  from: AdChangeProposal,
  on: [AdChangeApproved, AdChangeRollbackRequested],
}) {}

export const AdChangeExecutionLive = AdChangeExecution.toLayer(
  Effect.gen(function* () {
    const executor = yield* AdExecutor;
    const proposals = yield* AdChangeProposal;

    return Effect.fn(function* ({ event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          AdChangeApproved: Effect.fn(function* (approved) {
            const outcome = yield* executor
              .applyAndVerify({
                adAccountId: approved.adAccountId,
                field: approved.field,
                kind: approved.kind,
                network: approved.network,
                proposalId: approved.proposalId,
                proposedDailyBudgetCents: approved.proposedDailyBudgetCents,
                proposedValue: approved.proposedValue,
                targetRef: approved.targetRef,
                workspaceId: approved.workspaceId,
              })
              .pipe(Effect.result);

            if (outcome._tag === "Success") {
              yield* proposals
                .send(
                  new MarkAdChangeVerified({
                    liveVerifiedValue: outcome.success.liveVerifiedValue,
                    previousValueSnapshot: outcome.success.previousValueSnapshot,
                    proposalId: approved.proposalId,
                    workspaceId: approved.workspaceId,
                  }),
                )
                .pipe(
                  Effect.provideService(CurrentActor, system("ads-executor")),
                  Effect.catchTags({
                    Forbidden: () => Effect.void,
                    ProposalNotFound: () => Effect.void,
                  }),
                );
            } else {
              yield* proposals
                .send(
                  new MarkAdChangeFailed({
                    errorMessage: outcome.failure.reason,
                    proposalId: approved.proposalId,
                    workspaceId: approved.workspaceId,
                  }),
                )
                .pipe(
                  Effect.provideService(CurrentActor, system("ads-executor")),
                  Effect.catchTags({
                    Forbidden: () => Effect.void,
                    ProposalNotFound: () => Effect.void,
                  }),
                );
            }
          }),
          AdChangeRollbackRequested: (rollback) =>
            executor
              .rollbackChange({
                adAccountId: rollback.adAccountId,
                field: rollback.field,
                network: rollback.network,
                previousValueSnapshot: rollback.previousValueSnapshot,
                proposalId: rollback.proposalId,
                targetRef: rollback.targetRef,
                workspaceId: rollback.workspaceId,
              })
              .pipe(Effect.catchTag("AdExecutionError", () => Effect.void)),
        }),
      );
    });
  }),
);

const AdAccountSummary = Schema.Struct({
  ceiling: AdSpendCeiling,
  committedDailyBudgetCents: Schema.optionalKey(AdCents),
  currentMonthSpendCents: AdCents,
  displayName: Schema.String,
  network: AdNetwork,
  status: AdAccountStatus,
});

const ChangeSheetRow = Schema.Struct({
  adAccountId: AdAccountId,
  currentValue: Schema.String,
  estimatedDailySpendDeltaCents: Schema.optionalKey(Schema.Int),
  field: Schema.String,
  kind: AdChangeKind,
  liveVerifiedValue: Schema.optionalKey(Schema.NullOr(Schema.String)),
  network: AdNetwork,
  previousValueSnapshot: Schema.optionalKey(Schema.NullOr(Schema.String)),
  proposedDailyBudgetCents: Schema.optionalKey(AdCents),
  proposedValue: Schema.String,
  rationale: Schema.String,
  status: AdChangeStatus,
  targetRef: Schema.optionalKey(Schema.String),
});

export class WorkspaceAds extends Domain.View("WorkspaceAds", {
  evolve: {
    AdAccountCommittedSpendUpdated: (view, event) => {
      const existing = view.accounts[event.adAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            accounts: {
              ...view.accounts,
              [event.adAccountId]: {
                ...existing,
                committedDailyBudgetCents: event.committedDailyBudgetCents,
              },
            },
          };
    },
    AdAccountConnected: (view, event) => {
      const existing = view.accounts[event.adAccountId];

      return {
        ...view,
        accounts: {
          ...view.accounts,
          [event.adAccountId]: {
            ceiling: {
              currency: "USD" as const,
              dailyBudgetCapCents: 0,
              monthlySpendCeilingCents: 0,
            },
            ...(existing?.committedDailyBudgetCents !== undefined
              ? { committedDailyBudgetCents: existing.committedDailyBudgetCents }
              : {}),
            currentMonthSpendCents: existing?.currentMonthSpendCents ?? 0,
            displayName: event.displayName,
            network: event.network,
            status: "connectedReadOnly" as const,
          },
        },
      };
    },
    AdAccountDisconnected: (view, event) => {
      const existing = view.accounts[event.adAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            accounts: {
              ...view.accounts,
              [event.adAccountId]: {
                ...existing,
                ceiling: {
                  currency: "USD" as const,
                  dailyBudgetCapCents: 0,
                  monthlySpendCeilingCents: 0,
                },
                status: "disconnected" as const,
              },
            },
          };
    },
    AdAccountMonthSpendSynced: (view, event) => {
      const existing = view.accounts[event.adAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            accounts: {
              ...view.accounts,
              [event.adAccountId]: {
                ...existing,
                ...(event.activeDailyBudgetCents !== undefined
                  ? { committedDailyBudgetCents: event.activeDailyBudgetCents }
                  : {}),
                currentMonthSpendCents: event.currentMonthSpendCents,
              },
            },
          };
    },
    AdAccountWritesConfigured: (view, event) => {
      const existing = view.accounts[event.adAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            accounts: {
              ...view.accounts,
              [event.adAccountId]: {
                ...existing,
                ceiling: event.ceiling,
                status: event.status,
              },
            },
          };
    },
    AdChangeApproved: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : {
            ...view,
            proposals: {
              ...view.proposals,
              [event.proposalId]: { ...existing, status: "approved" as const },
            },
          };
    },
    AdChangeExecutionFailed: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : {
            ...view,
            proposals: {
              ...view.proposals,
              [event.proposalId]: { ...existing, status: "failed" as const },
            },
          };
    },
    AdChangeProposed: (view, event) => ({
      ...view,
      proposals: {
        ...view.proposals,
        [event.proposalId]: {
          adAccountId: event.adAccountId,
          currentValue: event.currentValue,
          estimatedDailySpendDeltaCents: event.estimatedDailySpendDeltaCents,
          field: event.field,
          kind: event.kind,
          liveVerifiedValue: null,
          network: event.network,
          previousValueSnapshot: null,
          proposedDailyBudgetCents: event.proposedDailyBudgetCents,
          proposedValue: event.proposedValue,
          rationale: event.rationale,
          status: "pendingApproval" as const,
          targetRef: event.targetRef,
        },
      },
    }),
    AdChangeRejected: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : {
            ...view,
            proposals: {
              ...view.proposals,
              [event.proposalId]: { ...existing, status: "rejected" as const },
            },
          };
    },
    AdChangeRollbackRequested: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : {
            ...view,
            proposals: {
              ...view.proposals,
              [event.proposalId]: { ...existing, status: "rolledBack" as const },
            },
          };
    },
    AdChangeVerified: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : {
            ...view,
            proposals: {
              ...view.proposals,
              [event.proposalId]: {
                ...existing,
                liveVerifiedValue: event.liveVerifiedValue,
                previousValueSnapshot: event.previousValueSnapshot,
                status: "verified" as const,
              },
            },
          };
    },
  },
  from: [AdAccount, AdChangeProposal],
  initial: { accounts: {}, proposals: {} },
  key: WorkspaceId,
  keyOf: {
    AdAccountCommittedSpendUpdated: ({ event }) => event.workspaceId,
    AdAccountConnected: ({ event }) => event.workspaceId,
    AdAccountDisconnected: ({ event }) => event.workspaceId,
    AdAccountMonthSpendSynced: ({ event }) => event.workspaceId,
    AdAccountWritesConfigured: ({ event }) => event.workspaceId,
    AdChangeApproved: ({ event }) => event.workspaceId,
    AdChangeExecutionFailed: ({ event }) => event.workspaceId,
    AdChangeProposed: ({ event }) => event.workspaceId,
    AdChangeRejected: ({ event }) => event.workspaceId,
    AdChangeRollbackRequested: ({ event }) => event.workspaceId,
    AdChangeVerified: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: Schema.Struct({
    accounts: Schema.Record(Schema.String, AdAccountSummary),
    proposals: Schema.Record(Schema.String, ChangeSheetRow),
  }),
}) {}

export const WorkspaceAdsLive = WorkspaceAds.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "ads:read", "ads:read");
    }),
  ),
);

/** Safety-first Meta & Google Ads control plane: read-only defaults, owner spend caps, Change Sheet approvals, live verification, and 1-click rollback. */
export class Ads extends Domain.Model("Ads", {
  aggregates: [AdAccount, AdChangeProposal],
  decisions: [ApproveAdChangeDecision],
  policies: [AdChangeExecution],
  views: [WorkspaceAds],
}) {}

export const AdsHandlers = Layer.mergeAll(WorkspaceAdsLive, AdChangeExecutionLive);
