import * as Domain from "@alchemy.run/domain";
import {
  AdAccountStatus,
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdSpendCeiling,
  Iso4217Currency,
} from "@peal/shared/Ads";
import { AdAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { system } from "../shared/Actor.ts";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { CurrentActor } from "../shared/CurrentActor.context.ts";
import { policyRetrySchedule } from "../shared/PolicyRetry.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import {
  AdAccount,
  AdCents,
  ReleaseAdAccountCommittedSpend,
  ScrubDisconnectedAdAccount,
} from "./AdAccount.aggregate.ts";
import {
  AdChangeApproved,
  AdChangeExecutionFailed,
  AdChangeProposal,
  AdChangeRollbackRequested,
  ApproveAdChangeDecision,
  MarkAdChangeFailed,
  MarkAdChangeRollbackFailed,
  MarkAdChangeRolledBack,
  MarkAdChangeVerified,
} from "./AdChangeProposal.aggregate.ts";
import { AdChangeWebhooks, AdChangeWebhooksLive } from "./AdChangeWebhooks.policy.ts";
import { AdExecutor } from "./AdExecutor.external.ts";

export { AdExecutionError, AdExecutor } from "./AdExecutor.external.ts";

export class AdChangeExecution extends Domain.Policy("AdChangeExecution", {
  from: AdChangeProposal,
  on: [AdChangeApproved, AdChangeExecutionFailed, AdChangeRollbackRequested],
}) {}

export const AdChangeExecutionLive = AdChangeExecution.toLayer(
  Effect.gen(function* () {
    const accounts = yield* AdAccount;
    const executor = yield* AdExecutor;
    const proposals = yield* AdChangeProposal;

    const releaseCommittedSpend = (args: {
      readonly adAccountId: AdAccountId;
      readonly expectedTargetDailyBudgetCents: number;
      readonly restoredTargetDailyBudgetCents: number;
      readonly targetRef: string;
      readonly workspaceId: WorkspaceId;
    }) =>
      accounts
        .send(
          new ReleaseAdAccountCommittedSpend({
            adAccountId: args.adAccountId,
            expectedTargetDailyBudgetCents: args.expectedTargetDailyBudgetCents,
            restoredTargetDailyBudgetCents: args.restoredTargetDailyBudgetCents,
            targetRef: args.targetRef,
            workspaceId: args.workspaceId,
          }),
        )
        .pipe(
          Effect.asVoid,
          Effect.provideService(CurrentActor, system("ads-executor")),
          Effect.catchTags({
            AdAccountNotFound: () => Effect.void,
            Forbidden: (error) =>
              Effect.logWarning("AdChangeExecution.releaseCommittedSpend rejected").pipe(
                Effect.annotateLogs({
                  adAccountId: args.adAccountId,
                  reason: error.reason,
                  workspaceId: args.workspaceId,
                }),
              ),
          }),
        );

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
                    Forbidden: (error) =>
                      Effect.logWarning("AdChangeExecution.markVerified rejected").pipe(
                        Effect.annotateLogs({
                          proposalId: approved.proposalId,
                          reason: error.reason,
                          workspaceId: approved.workspaceId,
                        }),
                      ),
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
                    Forbidden: (error) =>
                      Effect.logWarning("AdChangeExecution.markFailed rejected").pipe(
                        Effect.annotateLogs({
                          proposalId: approved.proposalId,
                          reason: error.reason,
                          workspaceId: approved.workspaceId,
                        }),
                      ),
                    ProposalNotFound: () => Effect.void,
                  }),
                );
            }
          }),
          AdChangeExecutionFailed: Effect.fn(function* (failed) {
            if (
              failed.kind === "addNegativeKeyword" ||
              failed.adAccountId === undefined ||
              failed.targetRef === undefined ||
              failed.expectedTargetDailyBudgetCents === undefined
            ) {
              return;
            }

            if (failed.previousTargetDailyBudgetCents === undefined) {
              yield* Effect.logWarning(
                "AdChangeExecution.releaseCommittedSpend skipped: missing previousTargetDailyBudgetCents on pre-upgrade proposal",
              ).pipe(
                Effect.annotateLogs({
                  adAccountId: failed.adAccountId,
                  proposalId: failed.proposalId,
                  workspaceId: failed.workspaceId,
                }),
              );
              return;
            }

            yield* releaseCommittedSpend({
              adAccountId: failed.adAccountId,
              expectedTargetDailyBudgetCents: failed.expectedTargetDailyBudgetCents,
              restoredTargetDailyBudgetCents: failed.previousTargetDailyBudgetCents,
              targetRef: failed.targetRef,
              workspaceId: failed.workspaceId,
            });
          }),
          AdChangeRollbackRequested: Effect.fn(function* (rollback) {
            const outcome = yield* executor
              .rollbackChange({
                adAccountId: rollback.adAccountId,
                field: rollback.field,
                network: rollback.network,
                previousValueSnapshot: rollback.previousValueSnapshot,
                proposalId: rollback.proposalId,
                targetRef: rollback.targetRef,
                workspaceId: rollback.workspaceId,
              })
              .pipe(Effect.retry(policyRetrySchedule), Effect.result);

            if (outcome._tag === "Failure") {
              yield* Effect.logWarning(
                "AdChangeExecution.rollbackChange failed after bounded retries; returning proposal to verified for retry",
              ).pipe(
                Effect.annotateLogs({
                  adAccountId: rollback.adAccountId,
                  errorTag: outcome.failure._tag,
                  proposalId: rollback.proposalId,
                  reason: outcome.failure.reason,
                  workspaceId: rollback.workspaceId,
                }),
              );
              yield* proposals
                .send(
                  new MarkAdChangeRollbackFailed({
                    errorMessage: outcome.failure.reason,
                    proposalId: rollback.proposalId,
                    workspaceId: rollback.workspaceId,
                  }),
                )
                .pipe(
                  Effect.provideService(CurrentActor, system("ads-executor")),
                  Effect.catchTags({
                    Forbidden: (error) =>
                      Effect.logWarning("AdChangeExecution.markRollbackFailed rejected").pipe(
                        Effect.annotateLogs({
                          proposalId: rollback.proposalId,
                          reason: error.reason,
                          workspaceId: rollback.workspaceId,
                        }),
                      ),
                    ProposalNotFound: () => Effect.void,
                  }),
                );
              return;
            }

            yield* proposals
              .send(
                new MarkAdChangeRolledBack({
                  proposalId: rollback.proposalId,
                  workspaceId: rollback.workspaceId,
                }),
              )
              .pipe(
                Effect.provideService(CurrentActor, system("ads-executor")),
                Effect.catchTags({
                  Forbidden: (error) =>
                    Effect.logWarning("AdChangeExecution.markRolledBack rejected").pipe(
                      Effect.annotateLogs({
                        proposalId: rollback.proposalId,
                        reason: error.reason,
                        workspaceId: rollback.workspaceId,
                      }),
                    ),
                  ProposalNotFound: () => Effect.void,
                }),
              );

            if (
              rollback.kind !== "addNegativeKeyword" &&
              rollback.expectedTargetDailyBudgetCents !== undefined
            ) {
              if (rollback.previousTargetDailyBudgetCents === undefined) {
                yield* Effect.logWarning(
                  "AdChangeExecution.releaseCommittedSpend skipped: missing previousTargetDailyBudgetCents on pre-upgrade proposal",
                ).pipe(
                  Effect.annotateLogs({
                    adAccountId: rollback.adAccountId,
                    proposalId: rollback.proposalId,
                    workspaceId: rollback.workspaceId,
                  }),
                );
                return;
              }

              yield* releaseCommittedSpend({
                adAccountId: rollback.adAccountId,
                expectedTargetDailyBudgetCents: rollback.expectedTargetDailyBudgetCents,
                restoredTargetDailyBudgetCents: rollback.previousTargetDailyBudgetCents,
                targetRef: rollback.targetRef,
                workspaceId: rollback.workspaceId,
              });
            }
          }),
        }),
      );
    });
  }),
);

const AdAccountSummary = Schema.Struct({
  ceiling: AdSpendCeiling,
  committedDailyBudgetCents: Schema.optionalKey(AdCents),
  currency: Schema.optionalKey(Iso4217Currency),
  currentMonthSpendCents: AdCents,
  displayName: Schema.String,
  network: AdNetwork,
  status: AdAccountStatus,
});

const ChangeSheetRow = Schema.Struct({
  adAccountId: AdAccountId,
  approvedBy: Schema.optionalKey(Schema.NullOr(UserId)),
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
      const resolvedCurrency = event.currency ?? existing?.currency;

      return {
        ...view,
        accounts: {
          ...view.accounts,
          [event.adAccountId]: {
            ceiling: {
              currency: resolvedCurrency ?? ("USD" as const),
              dailyBudgetCapCents: 0,
              monthlySpendCeilingCents: 0,
            },
            ...(existing?.committedDailyBudgetCents !== undefined
              ? { committedDailyBudgetCents: existing.committedDailyBudgetCents }
              : {}),
            ...(resolvedCurrency !== undefined ? { currency: resolvedCurrency } : {}),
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
                  currency: existing.currency ?? ("USD" as const),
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
                ...(event.currency !== undefined
                  ? {
                      ceiling: {
                        ...existing.ceiling,
                        currency: event.currency,
                      },
                      currency: event.currency,
                    }
                  : {}),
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
              [event.proposalId]: {
                ...existing,
                approvedBy: event.approvedBy,
                status: "approved" as const,
              },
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
    AdChangeRollbackFailed: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : {
            ...view,
            proposals: {
              ...view.proposals,
              [event.proposalId]: { ...existing, status: "verified" as const },
            },
          };
    },
    AdChangeRollbackRequested: (view, event) => {
      const existing = view.proposals[event.proposalId];
      if (existing === undefined) {
        return view;
      }

      return {
        ...view,
        proposals: {
          ...view.proposals,
          [event.proposalId]: {
            ...existing,
            status: event.twoPhase === true ? ("executing" as const) : ("rolledBack" as const),
          },
        },
      };
    },
    AdChangeRolledBack: (view, event) => {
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
    AdChangeRollbackFailed: ({ event }) => event.workspaceId,
    AdChangeRollbackRequested: ({ event }) => event.workspaceId,
    AdChangeRolledBack: ({ event }) => event.workspaceId,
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
  policies: [AdChangeExecution, AdChangeWebhooks],
  rewrites: [ScrubDisconnectedAdAccount],
  views: [WorkspaceAds],
}) {}

export const AdsHandlers = Layer.mergeAll(
  WorkspaceAdsLive,
  AdChangeExecutionLive,
  AdChangeWebhooksLive,
);
