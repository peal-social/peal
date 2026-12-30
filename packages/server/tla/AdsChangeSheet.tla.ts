/**
 * TLA-ts formal verification model of the Change Sheet lifecycle the `AdAccount` and
 * `AdChangeProposal` aggregates enforce: `ApproveAdChangeDecision`, the `AdChangeExecution` policy,
 * `ResolveAdChangeOutcome` and `RollbackAdChangeDecision`. Owners change caps and writes at any point
 * in between, and someone can raise the budget in the ad network itself. The ad network can leave a
 * write unanswered, and take a rollback without following it.
 */

type SheetStatus =
  | "absent"
  | "pendingApproval"
  | "approved"
  | "outcomeUnknown"
  | "failed"
  | "rejected"
  | "verified"
  | "rolledBack";

let enableWrites = false;
let dailyCap = 0;
let monthlyCeiling = 0;
let status: SheetStatus = "absent";
let proposedBudget = 0;
let liveBudget = 2;
let previousBudget = 2;
let approvedFrom = 2;
let approvedBudget = 0;
let firstRunStarted = false;
let wroteTheChange = false;
let everRejected = false;
let everRolledBack = false;
let wroteWhileReadOnly = false;
let raisedAboveDailyCap = false;
let ranAnotherAmountThanApproved = false;
let rolledBackWithoutVerification = false;
let forgotAWrittenChange = false;
/** What the campaign counts for in the account. Room for other campaigns is measured from it. */
let countedBudget = 2;
/** What the last sync saw, or what a change that ran since then set. */
let reportedBudget = 0;
let runningBudgetsRead = false;
let raisedBeforeAnySync = false;
/** Peal called a rollback done that the ad network didn't follow. */
let calledAnIgnoredRollbackDone = false;
/** Whether Peal still knows the budget the change replaced. */
let knowsPreviousBudget = false;
let rolledBackWithoutKnowing = false;

export const updateAdAccountSafety = (
  writes: boolean,
  nextDailyCap: 0 | 1 | 2 | 3,
  nextMonthlyCeiling: 0 | 1 | 2 | 3,
) => {
  if (nextDailyCap > nextMonthlyCeiling) return;
  enableWrites = writes;
  dailyCap = nextDailyCap;
  monthlyCeiling = nextMonthlyCeiling;
};

/** Every sync reads what runs. It doesn't replace a budget whose change still has to run. */
export const syncRunningBudgets = () => {
  runningBudgetsRead = true;
  reportedBudget = liveBudget;
  if (status !== "approved" || liveBudget > countedBudget) countedBudget = liveBudget;
};

/** Someone raises the budget in the ad network. Peal can only count it from the next sync on. */
export const raiseBudgetOutsidePeal = (budget: 1 | 2 | 3) => {
  if (budget <= liveBudget) return;
  liveBudget = budget;
  syncRunningBudgets();
};

export const proposeAdChange = (budget: 1 | 2 | 3) => {
  if (status !== "absent") return;
  status = "pendingApproval";
  proposedBudget = budget;
};

/** `seenBudget` is `expectedDailyBudgetCents`: the amount on the card the owner approved. */
export const approveAdChange = (seenBudget: 1 | 2 | 3) => {
  if (status !== "pendingApproval") return;
  if (!enableWrites) return;
  if (seenBudget !== proposedBudget) return;
  if (proposedBudget > dailyCap || proposedBudget > monthlyCeiling) return;
  if (!runningBudgetsRead && (proposedBudget >= countedBudget || proposedBudget > liveBudget))
    return;
  if (proposedBudget > liveBudget && !runningBudgetsRead) raisedBeforeAnySync = true;
  // A lower budget makes room once it ran, not now.
  if (proposedBudget > countedBudget) countedBudget = proposedBudget;
  approvedBudget = seenBudget;
  approvedFrom = liveBudget;
  status = "approved";
};

/**
 * Only a first run knows that nothing was written, so only it may call the change failed and give the
 * budget back. A higher budget that a sync saw meanwhile still counts.
 */
const failAdChange = () => {
  if (firstRunStarted) {
    status = "outcomeUnknown";
    return;
  }
  status = "failed";
  if (wroteTheChange) forgotAWrittenChange = true;
  countedBudget = approvedFrom > reportedBudget ? approvedFrom : reportedBudget;
};

/**
 * `AuthorizeAdAccountWrite` asks the account again right before the network is written to, and the
 * adapter refuses a budget that moved since the approval. An approval is delivered at least once:
 * when the server stops after the write, it runs again. A write that gets no answer may or may not
 * have gone through.
 */
export const executeAdChange = (
  ending: "answered" | "notReceived" | "serverStops" | "unanswered",
) => {
  if (status !== "approved") return;
  const budgetMoved = liveBudget !== approvedFrom && liveBudget !== proposedBudget;
  if (!enableWrites || proposedBudget > dailyCap || budgetMoved) {
    failAdChange();
    return;
  }

  if (!enableWrites) wroteWhileReadOnly = true;
  if (proposedBudget !== approvedBudget) ranAnotherAmountThanApproved = true;
  if (proposedBudget > liveBudget && proposedBudget > dailyCap) raisedAboveDailyCap = true;
  firstRunStarted = true;
  if (ending === "notReceived") {
    status = "outcomeUnknown";
    return;
  }
  wroteTheChange = true;
  // The live budget is the proposed one when an earlier run wrote it already.
  previousBudget = liveBudget === proposedBudget ? approvedFrom : liveBudget;
  liveBudget = proposedBudget;
  if (ending === "serverStops") return;
  if (ending === "unanswered") {
    status = "outcomeUnknown";
    return;
  }
  countedBudget = proposedBudget;
  reportedBudget = proposedBudget;
  knowsPreviousBudget = true;
  status = "verified";
};

/**
 * An owner says how a change ended, and can be wrong. What the campaign counts for stays as it is:
 * only a sync, which reads the ad network, brings it down.
 */
export const resolveAdChangeOutcome = (applied: boolean) => {
  if (status !== "outcomeUnknown") return;
  status = applied ? "verified" : "failed";
};

export const rejectAdChange = () => {
  if (status !== "pendingApproval") return;
  status = "rejected";
  everRejected = true;
};

/** What `RollbackAdChangeDecision` and the adapter check before the network is written to. */
const mayRollBack = () => {
  // An owner who resolved the outcome didn't say what to put back.
  if (!knowsPreviousBudget || !enableWrites) return false;
  if (previousBudget > liveBudget && previousBudget > dailyCap) return false;
  if (previousBudget > countedBudget && !runningBudgetsRead) return false;

  return liveBudget === countedBudget || liveBudget >= previousBudget;
};

/** `followed` is whether the ad network did what it was told. Peal reads the campaign to find out. */
export const rollbackAdChange = (followed: boolean) => {
  if (status !== "verified") return;
  if (!mayRollBack()) return;

  if (!enableWrites) wroteWhileReadOnly = true;
  if (approvedBudget === 0) rolledBackWithoutVerification = true;
  if (previousBudget > liveBudget && previousBudget > dailyCap) raisedAboveDailyCap = true;
  if (!knowsPreviousBudget) rolledBackWithoutKnowing = true;
  // Until the rollback is known to have run, the campaign counts for the higher budget.
  if (previousBudget > countedBudget) countedBudget = previousBudget;
  if (followed) liveBudget = previousBudget;
  if (liveBudget !== previousBudget) return;
  if (liveBudget !== previousBudget) calledAnIgnoredRollbackDone = true;
  countedBudget = previousBudget;
  reportedBudget = previousBudget;
  status = "rolledBack";
  everRolledBack = true;
};

export const dailyCapWithinMonthlyCeiling = () => dailyCap <= monthlyCeiling;

export const noWriteWhenReadOnly = () => !wroteWhileReadOnly;

export const noRaiseAboveDailyCap = () => !raisedAboveDailyCap;

export const onlyTheApprovedAmountRuns = () => !ranAnotherAmountThanApproved;

export const rejectedStaysRejected = () => !everRejected || status === "rejected";

export const rolledBackStaysRolledBack = () => !everRolledBack || status === "rolledBack";

export const noRollbackBeforeVerification = () => !rolledBackWithoutVerification;

export const rollbackReturnsToTheApprovedStart = () =>
  previousBudget === approvedFrom ||
  !knowsPreviousBudget ||
  (status !== "verified" && status !== "rolledBack");

export const ignoredRollbacksAreNeverCalledDone = () => !calledAnIgnoredRollbackDone;

export const onlyAKnownBudgetIsPutBack = () => !rolledBackWithoutKnowing;

export const writtenChangesStayCounted = () => !forgotAWrittenChange;

export const whatRunsIsAlwaysCounted = () => countedBudget >= liveBudget;

export const noRaiseBeforeAnySync = () => !raisedBeforeAnySync;
