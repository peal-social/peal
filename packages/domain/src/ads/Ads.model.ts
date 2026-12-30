import * as Domain from "@alchemy.run/domain";
import {
  AdAccountStatus,
  AdBudgetLevel,
  AdChangeKind,
  AdChangeLimits,
  AdChangeStatus,
  AdNetwork,
  AdProposalActorKind,
  AdSpendCeiling,
  AttributionWindow,
  computeAuthoritativeDailySpendDeltaCents,
  describeAdChange,
  Iso4217Currency,
} from "@peal/shared/Ads";
import { AdAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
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
  AuthorizeAdAccountWrite,
  awaitsFirstRun,
  higherDailyBudget,
  ReleaseAdAccountCommittedSpend,
  ScrubDisconnectedAdAccount,
  SettleAdAccountChange,
} from "./AdAccount.aggregate.ts";
import {
  AdChangeApproved,
  AdChangeExecutionFailed,
  AdChangeOutcomeResolved,
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRollbackRequested,
  ApproveAdChangeDecision,
  commitmentRefOf,
  MarkAdChangeFailed,
  MarkAdChangeRollbackFailed,
  MarkAdChangeRolledBack,
  MarkAdChangeVerified,
  RecordAdChangeCurrentBudget,
  RollbackAdChangeDecision,
  rollbackChangeId,
} from "./AdChangeProposal.aggregate.ts";
import type { AdChangeProposalState } from "./AdChangeProposal.aggregate.ts";
import { AdChangeWebhooks, AdChangeWebhooksLive } from "./AdChangeWebhooks.policy.ts";
import { AdExecutionError, AdExecutor } from "./AdExecutor.external.ts";
import {
  cleanedUpAdAccountName,
  fitAdAccounts,
  fitAdProposals,
  maxAdFailureReasonLength,
} from "./WorkspaceAdsLimit.ts";

export { AdExecutionError, AdExecutor } from "./AdExecutor.external.ts";

export class AdChangeExecution extends Domain.Policy("AdChangeExecution", {
  from: AdChangeProposal,
  on: [
    AdChangeProposed,
    AdChangeApproved,
    AdChangeExecutionFailed,
    AdChangeOutcomeResolved,
    AdChangeRollbackRequested,
  ],
}) {}

/** The reason of a failure, as long as a list of ad changes keeps it. */
const listedReason = (reason: string): string => reason.slice(0, maxAdFailureReasonLength);

/** The kinds that act on a campaign the ad network already has. */
const actsOnExistingCampaign = (kind: AdChangeKind): boolean =>
  kind === "updateBudget" || kind === "pauseCampaign" || kind === "resumeCampaign";

/**
 * Whether the ad network was changed. `undefined` when that isn't certain: a change can be delivered
 * again after it was interrupted, and then an earlier run may have written before this one failed.
 */
const networkChangedBy = <A>(
  outcome: Result.Result<A, AdExecutionError>,
  isFirstRun: boolean,
): boolean | undefined => {
  if (Result.isSuccess(outcome)) {
    return true;
  }

  return isFirstRun && outcome.failure.nothingWritten === true ? false : undefined;
};

/**
 * What the recorded end of an approval proves about the ad network. Only a change that was verified
 * is rolled back, so those ran too. A failure doesn't say whether something was written.
 */
const recordedApproval = (proposal: AdChangeProposalState) => {
  if (proposal._tag !== "Existing") {
    return { networkChanged: undefined, previousValueSnapshot: null };
  }

  const { previousValueSnapshot, status } = proposal;
  const ran = status === "verified" || status === "executing" || status === "rolledBack";

  return { networkChanged: ran ? true : undefined, previousValueSnapshot };
};

/** Whether a rollback is recorded as done. One that failed leaves the change verified. */
const rollbackRan = (proposal: AdChangeProposalState): true | undefined =>
  proposal._tag === "Existing" && proposal.status === "rolledBack" ? true : undefined;

const isRollbackInFlight = (proposal: AdChangeProposalState): boolean =>
  proposal._tag === "Existing" && proposal.rollbackInFlight;

/**
 * Whether the owner asked for the rollback again since. That is only possible once this request
 * failed, and the account counts the campaign for the new one then.
 */
const isReplacedRollback = (proposal: AdChangeProposalState, requestSeq: number): boolean =>
  proposal._tag === "Existing" && proposal.rollbackRequestSeq > requestSeq;

/** What the campaign counts for once an approval ran or failed. */
const dailyBudgetAfter = (
  approved: AdChangeApproved,
  networkChanged: boolean | undefined,
): number | undefined => {
  if (approved.kind === "addNegativeKeyword") {
    return undefined;
  }
  if (networkChanged === true) {
    return approved.kind === "pauseCampaign" ? 0 : approved.proposedDailyBudgetCents;
  }

  if (networkChanged === false || !actsOnExistingCampaign(approved.kind)) {
    // A new campaign starts paused, so it spends nothing even if it was created.
    return approved.previousTargetDailyBudgetCents;
  }

  // Until a sync tells which one runs, the campaign counts for the higher budget.
  return higherDailyBudget(
    approved.previousTargetDailyBudgetCents ?? 0,
    approved.kind === "pauseCampaign" ? 0 : approved.proposedDailyBudgetCents,
  );
};

/**
 * A change can run again when it is delivered again. Each run sends its commands under its own id, or
 * the account would only repeat its answer to the first run.
 */
const commandIdOfRun = (step: "authorize" | "resolve" | "settle", changeId: string) =>
  Clock.currentTimeMillis.pipe(Effect.map((nowMs) => `${step}:${changeId}:${String(nowMs)}`));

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

    /** Tells the account that a change ran or failed, and what its campaign counts for now. */
    const settleChange = Effect.fn(function* (args: {
      readonly adAccountId: AdAccountId;
      readonly budgetChanged: boolean | undefined;
      readonly changeId: string;
      readonly dailyBudgetCents: number | undefined;
      readonly recordedEarlier: boolean;
      /** An owner can resolve a change that was settled already, so that needs an id of its own. */
      readonly step?: "resolve";
      readonly targetRef: string;
      readonly workspaceId: WorkspaceId;
    }) {
      yield* accounts
        .send(
          new SettleAdAccountChange({
            adAccountId: args.adAccountId,
            ...(args.budgetChanged !== undefined ? { budgetChanged: args.budgetChanged } : {}),
            changeId: args.changeId,
            ...(args.dailyBudgetCents !== undefined
              ? { dailyBudgetCents: args.dailyBudgetCents }
              : {}),
            ...(args.recordedEarlier ? { recordedEarlier: true as const } : {}),
            targetRef: args.targetRef,
            workspaceId: args.workspaceId,
          }),
          { commandId: yield* commandIdOfRun(args.step ?? "settle", args.changeId) },
        )
        .pipe(
          Effect.asVoid,
          Effect.provideService(CurrentActor, system("ads-executor")),
          Effect.catchTags({
            AdAccountNotFound: () => Effect.void,
            CommandIdReused: Effect.die,
            Forbidden: (error) =>
              Effect.logWarning("AdChangeExecution.settleChange rejected").pipe(
                Effect.annotateLogs({
                  adAccountId: args.adAccountId,
                  reason: error.reason,
                  workspaceId: args.workspaceId,
                }),
              ),
          }),
        );
    });

    /** Refuses a rollback that would raise a budget from another amount than the limits were checked on. */
    const requireRollbackStart = (rollback: AdChangeRollbackRequested) => {
      const expected = rollback.currentDailyBudgetCents;

      return expected === undefined
        ? Effect.void
        : executor
            .readCampaignBudget({
              adAccountId: rollback.adAccountId,
              network: rollback.network,
              proposalId: rollback.proposalId,
              targetRef: rollback.targetRef,
              workspaceId: rollback.workspaceId,
            })
            .pipe(
              Effect.retry(policyRetrySchedule),
              Effect.mapError(
                (error) => new AdExecutionError({ nothingWritten: true, reason: error.reason }),
              ),
              Effect.flatMap((campaign) =>
                campaign.dailyBudgetCents === expected ||
                (campaign.dailyBudgetCents ?? 0) >=
                  (rollback.maxDailyBudgetCents ?? Number.POSITIVE_INFINITY)
                  ? Effect.void
                  : Effect.fail(
                      new AdExecutionError({
                        nothingWritten: true,
                        reason:
                          "The campaign's daily budget changed since. Propose the budget you want instead.",
                      }),
                    ),
              ),
            );
    };

    /** Whether no earlier run of this change can have reached the ad network. */
    const isFirstRunOf = (adAccountId: AdAccountId, changeId: string) =>
      accounts
        .get(AdAccount.ref(adAccountId))
        .pipe(
          Effect.map(
            (account) =>
              account._tag === "Connected" &&
              awaitsFirstRun(account.committedTargetBudgets, changeId),
          ),
        );

    /**
     * An approval can wait in the queue. Asks the account again right before writing, so nothing
     * reaches the ad network once the owner turned writes off or lowered the daily cap.
     */
    const authorizeWrite = Effect.fn(function* (args: {
      readonly adAccountId: AdAccountId;
      readonly changeId: string;
      readonly dailyBudgetCents: number;
      readonly workspaceId: WorkspaceId;
    }) {
      yield* accounts
        .send(new AuthorizeAdAccountWrite(args), {
          commandId: yield* commandIdOfRun("authorize", args.changeId),
        })
        .pipe(
          Effect.asVoid,
          Effect.provideService(CurrentActor, system("ads-executor")),
          Effect.catchTags({
            CommandIdReused: Effect.die,
            AdAccountNotApprovedForWrites: () =>
              Effect.fail(
                new AdExecutionError({
                  nothingWritten: true,
                  reason: "Ad writes were turned off before this change ran.",
                }),
              ),
            AdAccountNotFound: () =>
              Effect.fail(
                new AdExecutionError({
                  nothingWritten: true,
                  reason: "The ad account is no longer connected.",
                }),
              ),
            AdSpendCeilingExceeded: () =>
              Effect.fail(
                new AdExecutionError({
                  nothingWritten: true,
                  reason: "The daily cap was lowered below this budget before the change ran.",
                }),
              ),
            Forbidden: (error) =>
              Effect.fail(new AdExecutionError({ nothingWritten: true, reason: error.reason })),
          }),
        );
    });

    return Effect.fn(function* ({ envelope, event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          AdChangeApproved: Effect.fn(function* (approved) {
            const approvedRef = (previousValueSnapshot: string | null) =>
              commitmentRefOf({
                commitmentRef: approved.commitmentRef ?? "",
                kind: approved.kind,
                previousValueSnapshot,
                targetRef: approved.targetRef,
              });
            const proposal = yield* proposals.get(AdChangeProposal.ref(approved.proposalId));
            if (proposal._tag !== "Existing" || proposal.status !== "approved") {
              // An earlier run already recorded how it ended. It may have stopped before it told the
              // account. When the record leaves it unclear, the higher budget goes on counting and
              // the change stays in the 24-hour history.
              const { networkChanged, previousValueSnapshot } = recordedApproval(proposal);
              yield* settleChange({
                adAccountId: approved.adAccountId,
                budgetChanged: networkChanged,
                changeId: approved.proposalId,
                dailyBudgetCents: dailyBudgetAfter(approved, networkChanged),
                recordedEarlier: true,
                targetRef: approvedRef(previousValueSnapshot),
                workspaceId: approved.workspaceId,
              });
              return;
            }

            const isFirstRun = yield* isFirstRunOf(approved.adAccountId, approved.proposalId);
            const spendsNothing =
              approved.kind === "pauseCampaign" || approved.kind === "addNegativeKeyword";
            const outcome = yield* authorizeWrite({
              adAccountId: approved.adAccountId,
              changeId: approved.proposalId,
              dailyBudgetCents: spendsNothing ? 0 : approved.proposedDailyBudgetCents,
              workspaceId: approved.workspaceId,
            }).pipe(
              Effect.andThen(
                executor.applyAndVerify({
                  adAccountId: approved.adAccountId,
                  ...(approved.currentDailyBudgetCents !== undefined &&
                  approved.currentDailyBudgetCents > 0
                    ? { currentDailyBudgetCents: approved.currentDailyBudgetCents }
                    : {}),
                  field: approved.field,
                  kind: approved.kind,
                  ...(isFirstRun ? {} : { mayHaveRunBefore: true as const }),
                  network: approved.network,
                  proposalId: approved.proposalId,
                  proposedDailyBudgetCents: approved.proposedDailyBudgetCents,
                  proposedValue: approved.proposedValue,
                  ...(approved.specJson !== undefined ? { specJson: approved.specJson } : {}),
                  targetRef: approved.targetRef,
                  workspaceId: approved.workspaceId,
                }),
              ),
              Effect.result,
            );

            const networkChanged = networkChangedBy(outcome, isFirstRun);
            const settle = (previousValueSnapshot: string | null) =>
              settleChange({
                adAccountId: approved.adAccountId,
                budgetChanged: networkChanged,
                changeId: approved.proposalId,
                dailyBudgetCents: dailyBudgetAfter(approved, networkChanged),
                recordedEarlier: false,
                targetRef: approvedRef(previousValueSnapshot),
                workspaceId: approved.workspaceId,
              });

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
                    errorMessage: listedReason(outcome.failure.reason),
                    ...(networkChanged === undefined ? { mayHaveRun: true as const } : {}),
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

            // Only once the proposal says how it ended: before that, the approval could be delivered
            // again and run after all, with nothing left to count it by.
            yield* settle(
              outcome._tag === "Success" ? outcome.success.previousValueSnapshot : null,
            );
          }),
          AdChangeExecutionFailed: Effect.fn(function* (failed) {
            if (
              failed.commitmentRef !== undefined ||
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
          AdChangeOutcomeResolved: ({
            adAccountId,
            commitmentRef,
            outcome,
            proposalId,
            workspaceId,
          }) =>
            // The next sync reads what runs. Until then the campaign keeps counting for the higher
            // budget, so a wrong answer can't make room under the owner's caps.
            settleChange({
              adAccountId,
              budgetChanged: outcome === "applied",
              changeId: proposalId,
              dailyBudgetCents: undefined,
              recordedEarlier: true,
              step: "resolve",
              targetRef: commitmentRef,
              workspaceId,
            }),
          AdChangeProposed: Effect.fn(function* (proposed) {
            if (!actsOnExistingCampaign(proposed.kind)) {
              return;
            }

            yield* executor
              .readCampaignBudget({
                adAccountId: proposed.adAccountId,
                network: proposed.network,
                proposalId: proposed.proposalId,
                targetRef: proposed.targetRef,
                workspaceId: proposed.workspaceId,
              })
              .pipe(
                Effect.retry(policyRetrySchedule),
                Effect.flatMap((campaign) =>
                  proposals
                    .send(
                      new RecordAdChangeCurrentBudget({
                        ...(campaign.budgetLevel !== undefined
                          ? { budgetLevel: campaign.budgetLevel }
                          : {}),
                        budgetRef: campaign.budgetRef,
                        campaignActive: campaign.active,
                        ...(campaign.canonicalTargetRef !== undefined
                          ? { canonicalTargetRef: campaign.canonicalTargetRef }
                          : {}),
                        currentDailyBudgetCents: campaign.dailyBudgetCents ?? 0,
                        proposalId: proposed.proposalId,
                        ...(campaign.targetName !== undefined
                          ? { targetName: campaign.targetName }
                          : {}),
                        workspaceId: proposed.workspaceId,
                      }),
                    )
                    .pipe(Effect.provideService(CurrentActor, system("ads-executor"))),
                ),
                Effect.asVoid,
                Effect.catchTags({
                  // Without a recorded budget the proposal can't be approved if it changes one.
                  AdExecutionError: (error) =>
                    Effect.logWarning("AdChangeExecution.readCampaignBudget failed").pipe(
                      Effect.annotateLogs({
                        adAccountId: proposed.adAccountId,
                        proposalId: proposed.proposalId,
                        reason: error.reason,
                        workspaceId: proposed.workspaceId,
                      }),
                    ),
                  Forbidden: (error) =>
                    Effect.logWarning("AdChangeExecution.recordCurrentBudget rejected").pipe(
                      Effect.annotateLogs({
                        proposalId: proposed.proposalId,
                        reason: error.reason,
                        workspaceId: proposed.workspaceId,
                      }),
                    ),
                  ProposalNotFound: () => Effect.void,
                }),
              );
          }),
          AdChangeRollbackRequested: Effect.fn(function* (rollback) {
            const commitmentRef = rollback.commitmentRef ?? rollback.targetRef;
            const changeId = rollbackChangeId(rollback.proposalId);
            const settle = (networkChanged: boolean | undefined, recordedEarlier = false) =>
              settleChange({
                adAccountId: rollback.adAccountId,
                budgetChanged: networkChanged,
                changeId,
                dailyBudgetCents: Match.value(networkChanged).pipe(
                  Match.when(true, () => rollback.previousTargetDailyBudgetCents),
                  Match.when(false, () => rollback.committedDailyBudgetBeforeCents),
                  Match.orElse(() => rollback.expectedTargetDailyBudgetCents),
                ),
                recordedEarlier,
                targetRef: commitmentRef,
                workspaceId: rollback.workspaceId,
              });
            const proposal = yield* proposals.get(AdChangeProposal.ref(rollback.proposalId));
            if (isReplacedRollback(proposal, envelope.seq)) {
              return;
            }

            if (rollback.twoPhase === true && !isRollbackInFlight(proposal)) {
              // As for an approval: an earlier run already recorded how it ended.
              yield* settle(rollbackRan(proposal), true);
              return;
            }

            const isFirstRun = yield* isFirstRunOf(rollback.adAccountId, changeId);
            // An attempt that can't reach the ad network says so, but an earlier one may have.
            let mayHaveWritten = false;
            const outcome = yield* authorizeWrite({
              adAccountId: rollback.adAccountId,
              changeId,
              // Only a rollback that spends more again has to fit the daily cap.
              dailyBudgetCents:
                rollback.committedDailyBudgetBeforeCents === undefined
                  ? 0
                  : (rollback.maxDailyBudgetCents ?? 0),
              workspaceId: rollback.workspaceId,
            }).pipe(
              Effect.andThen(requireRollbackStart(rollback)),
              Effect.andThen(
                executor
                  .rollbackChange({
                    adAccountId: rollback.adAccountId,
                    field: rollback.field,
                    ...(rollback.maxDailyBudgetCents !== undefined
                      ? { maxDailyBudgetCents: rollback.maxDailyBudgetCents }
                      : {}),
                    network: rollback.network,
                    previousValueSnapshot: rollback.previousValueSnapshot,
                    proposalId: rollback.proposalId,
                    targetRef: rollback.targetRef,
                    workspaceId: rollback.workspaceId,
                  })
                  .pipe(
                    Effect.tapError((error) =>
                      Effect.sync(() => {
                        mayHaveWritten ||= error.nothingWritten !== true;
                      }),
                    ),
                    Effect.retry(policyRetrySchedule),
                  ),
              ),
              Effect.result,
            );

            const networkChanged = networkChangedBy(outcome, isFirstRun && !mayHaveWritten);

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
                    errorMessage: listedReason(outcome.failure.reason),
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
              yield* settle(networkChanged);
              return;
            }

            yield* proposals
              .send(
                new MarkAdChangeRolledBack({
                  ...(outcome.success.liveVerifiedValue !== undefined
                    ? { liveVerifiedValue: outcome.success.liveVerifiedValue }
                    : {}),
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
            // As for an approval: the rollback can't be delivered again and run once this is recorded.
            yield* settle(networkChanged);

            // A rollback from before the account settled it. A new one names what it counts under.
            if (
              rollback.commitmentRef === undefined &&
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
  /** The owner's own limits. Absent means the defaults. */
  changeLimits: Schema.optionalKey(AdChangeLimits),
  committedDailyBudgetCents: Schema.optionalKey(AdCents),
  currency: Schema.optionalKey(Iso4217Currency),
  currentMonthSpendCents: AdCents,
  defaultAttributionWindow: Schema.optionalKey(AttributionWindow),
  defaultConversionAction: Schema.optionalKey(Schema.NonEmptyString),
  displayName: Schema.String,
  /** The ad network's own id for the account. */
  externalAccountId: Schema.optionalKey(Schema.String),
  /** The Google Ads manager account the ad account is reached through. */
  loginCustomerId: Schema.optionalKey(Schema.String),
  network: AdNetwork,
  status: AdAccountStatus,
});

const ChangeSheetRow = Schema.Struct({
  adAccountId: AdAccountId,
  approvedBy: Schema.optionalKey(Schema.NullOr(UserId)),
  budgetLevel: Schema.optionalKey(AdBudgetLevel),
  /** Read from the ad network. Absent until Peal has read it, `0` without a daily budget. */
  currentDailyBudgetCents: Schema.optionalKey(AdCents),
  currentValue: Schema.String,
  /** Worked out by the server. Absent while the budget it depends on was not read. */
  estimatedDailySpendDeltaCents: Schema.optionalKey(Schema.Int),
  /** Why the change itself failed, or why its outcome is unknown. */
  failureReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  field: Schema.String,
  kind: AdChangeKind,
  /** Why the last rollback failed. */
  lastRollbackError: Schema.optionalKey(Schema.NullOr(Schema.String)),
  liveVerifiedValue: Schema.optionalKey(Schema.NullOr(Schema.String)),
  network: AdNetwork,
  previousValueSnapshot: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The API key or MCP client that proposed it. Absent for a signed-in person. */
  proposedByCredentialId: Schema.optionalKey(Schema.String),
  proposedByKind: Schema.optionalKey(AdProposalActorKind),
  proposedByUserId: Schema.optionalKey(UserId),
  proposedDailyBudgetCents: Schema.optionalKey(AdCents),
  proposedValue: Schema.String,
  rationale: Schema.String,
  status: AdChangeStatus,
  /** What the ad network calls the campaign. */
  targetName: Schema.optionalKey(Schema.String),
  targetRef: Schema.optionalKey(Schema.String),
});

const WorkspaceAdsState = Schema.Struct({
  accounts: Schema.Record(Schema.String, AdAccountSummary),
  proposals: Schema.Record(Schema.String, ChangeSheetRow),
});

/** The list with a proposal added or changed, within the size it can have. */
const withProposal = (
  view: typeof WorkspaceAdsState.Type,
  proposalId: string,
  proposal: typeof ChangeSheetRow.Type,
): typeof WorkspaceAdsState.Type => ({
  ...view,
  proposals: fitAdProposals(
    { ...view.proposals, [proposalId]: proposal },
    proposalId,
    view.proposals[proposalId] === undefined,
  ),
});

/** The change without the campaign name the ad network gave it. */
const withoutTargetName = ({
  targetName: _,
  ...proposal
}: typeof ChangeSheetRow.Type): typeof ChangeSheetRow.Type => proposal;

export class WorkspaceAds extends Domain.View("WorkspaceAds", {
  events: [],
  evolve: {
    AdAccountCleanedUp: (view, event) => {
      const existing = view.accounts[event.adAccountId];
      if (existing === undefined) {
        return view;
      }
      const {
        currency: _,
        defaultConversionAction: _defaultConversionAction,
        externalAccountId: _externalAccountId,
        loginCustomerId: _loginCustomerId,
        ...account
      } = existing;

      return {
        ...view,
        accounts: {
          ...view.accounts,
          [event.adAccountId]: {
            ...account,
            ceiling: { ...existing.ceiling, currency: event.currency ?? ("USD" as const) },
            committedDailyBudgetCents: event.committedDailyBudgetCents,
            ...(event.currency !== undefined ? { currency: event.currency } : {}),
            currentMonthSpendCents: 0,
            displayName: cleanedUpAdAccountName,
          },
        },
        proposals: Record.map(view.proposals, (proposal) =>
          proposal.adAccountId === event.adAccountId ? withoutTargetName(proposal) : proposal,
        ),
      };
    },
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
        accounts: fitAdAccounts(
          {
            ...view.accounts,
            [event.adAccountId]: {
              ceiling: {
                currency: resolvedCurrency ?? ("USD" as const),
                dailyBudgetCapCents: 0,
                monthlySpendCeilingCents: 0,
              },
              ...(existing?.changeLimits !== undefined
                ? { changeLimits: existing.changeLimits }
                : {}),
              ...(existing?.committedDailyBudgetCents !== undefined
                ? { committedDailyBudgetCents: existing.committedDailyBudgetCents }
                : {}),
              ...(resolvedCurrency !== undefined ? { currency: resolvedCurrency } : {}),
              currentMonthSpendCents: existing?.currentMonthSpendCents ?? 0,
              defaultAttributionWindow: event.defaultAttributionWindow,
              ...(event.defaultConversionAction !== ""
                ? { defaultConversionAction: event.defaultConversionAction }
                : {}),
              displayName: event.displayName,
              externalAccountId: event.externalAccountId,
              ...(event.loginCustomerId !== "" ? { loginCustomerId: event.loginCustomerId } : {}),
              network: event.network,
              status: "connectedReadOnly" as const,
            },
          },
          event.adAccountId,
          existing === undefined,
        ),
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
                ...(event.changeLimits !== undefined ? { changeLimits: event.changeLimits } : {}),
                status: event.status,
              },
            },
          };
    },
    AdChangeApproved: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : withProposal(view, event.proposalId, {
            ...existing,
            approvedBy: event.approvedBy,
            failureReason: null,
            status: "approved" as const,
          });
    },
    AdChangeCurrentBudgetRead: (view, event) => {
      const existing = view.proposals[event.proposalId];
      if (existing === undefined) {
        return view;
      }

      const proposedDailyBudgetCents = existing.proposedDailyBudgetCents ?? 0;
      const spendDeltaCents = computeAuthoritativeDailySpendDeltaCents({
        campaignActive: event.campaignActive,
        currentDailyBudgetCents: event.currentDailyBudgetCents,
        kind: existing.kind,
        proposedDailyBudgetCents,
      });

      return withProposal(view, event.proposalId, {
        ...existing,
        ...(event.budgetLevel !== undefined ? { budgetLevel: event.budgetLevel } : {}),
        ...describeAdChange({
          currency: view.accounts[existing.adAccountId]?.currency,
          currentDailyBudgetCents: event.currentDailyBudgetCents,
          kind: existing.kind,
          proposedDailyBudgetCents,
          proposedValue: existing.proposedValue,
        }),
        currentDailyBudgetCents: event.currentDailyBudgetCents,
        ...(spendDeltaCents !== null ? { estimatedDailySpendDeltaCents: spendDeltaCents } : {}),
        ...(event.targetName !== undefined ? { targetName: event.targetName } : {}),
        ...(event.canonicalTargetRef !== undefined ? { targetRef: event.canonicalTargetRef } : {}),
      });
    },
    AdChangeExecutionFailed: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : withProposal(view, event.proposalId, {
            ...existing,
            failureReason: listedReason(event.errorMessage),
            status: event.mayHaveRun === true ? ("outcomeUnknown" as const) : ("failed" as const),
          });
    },
    AdChangeOutcomeResolved: (view, event) => {
      const existing = view.proposals[event.proposalId];
      if (existing === undefined) {
        return view;
      }

      return withProposal(
        view,
        event.proposalId,
        event.outcome === "applied"
          ? { ...existing, failureReason: null, status: "verified" as const }
          : { ...existing, status: "failed" as const },
      );
    },
    AdChangeProposed: (view, event) => {
      const spendDeltaCents = computeAuthoritativeDailySpendDeltaCents({
        kind: event.kind,
        proposedDailyBudgetCents: event.proposedDailyBudgetCents,
      });

      return withProposal(view, event.proposalId, {
        adAccountId: event.adAccountId,
        ...describeAdChange({
          currency: view.accounts[event.adAccountId]?.currency,
          kind: event.kind,
          proposedDailyBudgetCents: event.proposedDailyBudgetCents,
          proposedValue: event.proposedValue,
          specJson: event.specJson,
        }),
        ...(spendDeltaCents !== null ? { estimatedDailySpendDeltaCents: spendDeltaCents } : {}),
        field: event.field,
        kind: event.kind,
        liveVerifiedValue: null,
        network: event.network,
        previousValueSnapshot: null,
        ...(event.proposedByCredentialId !== undefined
          ? { proposedByCredentialId: event.proposedByCredentialId }
          : {}),
        proposedByKind: event.proposedByKind,
        ...(event.proposedByUserId !== undefined
          ? { proposedByUserId: event.proposedByUserId }
          : {}),
        proposedDailyBudgetCents: event.proposedDailyBudgetCents,
        rationale: event.rationale,
        status: "pendingApproval" as const,
        targetRef: event.targetRef,
      });
    },
    AdChangeRejected: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : withProposal(view, event.proposalId, { ...existing, status: "rejected" as const });
    },
    AdChangeRollbackFailed: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : withProposal(view, event.proposalId, {
            ...existing,
            lastRollbackError: listedReason(event.errorMessage),
            status: "verified" as const,
          });
    },
    AdChangeRollbackRequested: (view, event) => {
      const existing = view.proposals[event.proposalId];
      if (existing === undefined) {
        return view;
      }

      return withProposal(view, event.proposalId, {
        ...existing,
        status: event.twoPhase === true ? ("executing" as const) : ("rolledBack" as const),
      });
    },
    AdChangeRolledBack: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : withProposal(view, event.proposalId, {
            ...existing,
            lastRollbackError: null,
            ...(event.liveVerifiedValue !== undefined
              ? { liveVerifiedValue: event.liveVerifiedValue }
              : {}),
            status: "rolledBack" as const,
          });
    },
    AdChangeVerified: (view, event) => {
      const existing = view.proposals[event.proposalId];

      return existing === undefined
        ? view
        : withProposal(view, event.proposalId, {
            ...existing,
            failureReason: null,
            liveVerifiedValue: event.liveVerifiedValue,
            previousValueSnapshot: event.previousValueSnapshot,
            status: "verified" as const,
          });
    },
  },
  from: [AdAccount, AdChangeProposal],
  initial: { accounts: {}, proposals: {} },
  key: WorkspaceId,
  keyOf: {
    AdAccountCleanedUp: ({ event }) => event.workspaceId,
    AdAccountCommittedSpendUpdated: ({ event }) => event.workspaceId,
    AdAccountConnected: ({ event }) => event.workspaceId,
    AdAccountDisconnected: ({ event }) => event.workspaceId,
    AdAccountMonthSpendSynced: ({ event }) => event.workspaceId,
    AdAccountWritesConfigured: ({ event }) => event.workspaceId,
    AdChangeApproved: ({ event }) => event.workspaceId,
    AdChangeCurrentBudgetRead: ({ event }) => event.workspaceId,
    AdChangeExecutionFailed: ({ event }) => event.workspaceId,
    AdChangeOutcomeResolved: ({ event }) => event.workspaceId,
    AdChangeProposed: ({ event }) => event.workspaceId,
    AdChangeRejected: ({ event }) => event.workspaceId,
    AdChangeRollbackFailed: ({ event }) => event.workspaceId,
    AdChangeRollbackRequested: ({ event }) => event.workspaceId,
    AdChangeRolledBack: ({ event }) => event.workspaceId,
    AdChangeVerified: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceAdsState,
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
  decisions: [ApproveAdChangeDecision, RollbackAdChangeDecision],
  policies: [AdChangeExecution, AdChangeWebhooks],
  rewrites: [ScrubDisconnectedAdAccount],
  views: [WorkspaceAds],
}) {}

export const AdsHandlers = Layer.mergeAll(
  WorkspaceAdsLive,
  AdChangeExecutionLive,
  AdChangeWebhooksLive,
);
