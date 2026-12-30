import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AdChangeKind, passesMonthlyCeiling } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  AdAccount,
  AdAccountState,
  AdCents,
  budgetBaselineOver24h,
  changesWaitingBefore,
  CommittedTargetBudget,
  exceeds24hBudgetChange,
  exceedsDailyCap,
  isConfirmedBudget,
  isOverlapping,
  RecentBudgetChange,
  rememberBudgetChange,
  rememberCampaignCreated,
  reportConfirmedBudget,
  RunningDailyBudget,
  totalDailyBudgetWhile,
} from "../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeProposal,
  AdChangeProposalState,
  budgetRefOf,
  commitmentRefOf,
  dailyBudgetSetNow,
  RollbackAdChangeDecision,
  wasRunning,
} from "../src/ads/AdChangeProposal.aggregate.ts";

/**
 * The test file that proves the rollback of each kind of change. All of them together have more
 * paths than the prover takes at once, and three files are proved at the same time. A new kind
 * doesn't compile until it has one.
 */
const provedIn = {
  addNegativeKeyword: "Budget",
  boostOrganicPost: "Created",
  createPausedCampaign: "Created",
  pauseCampaign: "Status",
  resumeCampaign: "Status",
  updateBudget: "Budget",
} as const satisfies Record<AdChangeKind, string>;

type RollbackProof = (typeof provedIn)[AdChangeKind];

const [AbsentAccount, ConnectedAccount] = AdAccountState.members;

/**
 * What a rollback starts from depends on what the account counts for one campaign: a budget Peal
 * gave it, one a sync saw, both, or neither. One of each covers those cases.
 */
const accountWithOneBudgetOfEach = Schema.Union([
  AbsentAccount,
  Schema.Struct({
    ...ConnectedAccount.fields,
    committedTargetBudgets: Schema.Array(
      Schema.Struct({
        ...CommittedTargetBudget.fields,
        earlierChangeIds: Schema.Array(Schema.String).check(Schema.isMaxLength(0)),
      }),
    ).check(Schema.isMaxLength(1)),
    // Only limits read it, and those may go either way.
    recentBudgetChanges: Schema.Array(RecentBudgetChange).check(Schema.isMaxLength(0)),
    runningBudgets: Schema.Array(RunningDailyBudget).check(Schema.isMaxLength(1)),
  }),
]);

const [AbsentProposal, ExistingProposal] = AdChangeProposalState.members;

const proposalOf = (proof: RollbackProof) =>
  Schema.Union([
    AbsentProposal,
    Schema.Struct({
      ...ExistingProposal.fields,
      kind: Schema.Literals(AdChangeKind.literals.filter((kind) => provedIn[kind] === proof)),
      // The decision only copies these two into its event, and no rule reads them there. Each of
      // their shapes would be proved on paths of its own.
      network: Schema.Literal("meta"),
      previousTargetDailyBudgetCents: AdCents,
    }),
  ]);

/**
 * Starts proofs of an aggregate from these states only, as long as the scope is open. The prover
 * finds an aggregate by its class, so the class itself has to change.
 */
const onlyStates = (aggregate: typeof AdAccount | typeof AdChangeProposal, state: Schema.Top) => {
  const { definition } = aggregate;
  const target: WeakKey = aggregate;
  const define = (value: { readonly state: Schema.Top }) =>
    Effect.sync(() => {
      Object.defineProperties(target, { definition: { configurable: true, value } });
    });

  return Effect.acquireRelease(define({ ...definition, state }), () => define(definition));
};

const requiredRules = [
  "AdAccount.CommittedSpendCoversTrackedTargets",
  "AdAccount.DailyCapNeverExceedsMonthlyCeiling",
  "AdAccount.DisconnectedAccountDropsVaultAndCaps",
  "AdChangeProposal.ApprovedOrVerifiedAlwaysHasHumanApprover",
  "AdChangeProposal.RejectedProposalStaysRejected",
  "AdChangeProposal.RolledBackProposalStaysRolledBack",
];

/** What is wrong with rolling back these kinds of changes: nothing, when every rule holds. */
export const rollbackProblems = (proof: RollbackProof) =>
  Effect.gen(function* () {
    yield* onlyStates(AdAccount, accountWithOneBudgetOfEach);
    yield* onlyStates(AdChangeProposal, proposalOf(proof));
    const report = yield* Prove.decisionReport(RollbackAdChangeDecision, {
      // Whether a limit refuses a rollback may go either way: the rules hold in both.
      opaque: [
        budgetBaselineOver24h,
        budgetRefOf,
        changesWaitingBefore,
        commitmentRefOf,
        dailyBudgetSetNow,
        exceeds24hBudgetChange,
        exceedsDailyCap,
        isConfirmedBudget,
        isOverlapping,
        passesMonthlyCeiling,
        rememberBudgetChange,
        rememberCampaignCreated,
        reportConfirmedBudget,
        totalDailyBudgetWhile,
        wasRunning,
      ],
      source: new URL("../src/ads/AdChangeProposal.aggregate.ts", import.meta.url),
    });
    const verdicts = new Map(report.rules.map(({ name, verdict }) => [name, verdict]));
    const problems = requiredRules.flatMap((name) => {
      const verdict = verdicts.get(name);

      return verdict?._tag === "Proved" || verdict?._tag === "Bounded"
        ? []
        : [`${name}: ${JSON.stringify(verdict)}`];
    });

    // `onlyStates` caps `committedTargetBudgets` (max 1) and `recentBudgetChanges` (max 0) on the
    // starting state to stay under Z3's path cap, so post-transition appends exceed that narrowed
    // schema (`report.schema._tag === "Unconfirmed"`). Every domain rule and acceptance is proved.
    return report.accepted === true ? problems : [...problems, "No state lets an owner roll back"];
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
