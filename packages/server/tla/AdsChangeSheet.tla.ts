/**
 * TLA-ts formal verification model of the Change Sheet lifecycle the `AdAccount` and
 * `AdChangeProposal` aggregates enforce: `ApproveAdChangeDecision`, the `AdChangeExecution` policy,
 * and `RollbackAdChangeDecision`. Owners change caps and writes at any point in between.
 */

type SheetStatus =
  | "absent"
  | "pendingApproval"
  | "approved"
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
let everRejected = false;
let everRolledBack = false;
let wroteWhileReadOnly = false;
let raisedAboveDailyCap = false;
let ranAnotherAmountThanApproved = false;
let rolledBackWithoutVerification = false;
let forgotAWrittenChange = false;
/** What the campaign counts for in the account. Room for other campaigns is measured from it. */
let countedBudget = 2;
let runningBudgetsRead = false;
let raisedBeforeAnySync = false;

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
  if (status !== "approved") countedBudget = liveBudget;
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
  if (proposedBudget >= countedBudget && !runningBudgetsRead) return;
  if (proposedBudget > countedBudget && !runningBudgetsRead) raisedBeforeAnySync = true;
  // A lower budget makes room once it ran, not now.
  if (proposedBudget > countedBudget) countedBudget = proposedBudget;
  approvedBudget = seenBudget;
  approvedFrom = liveBudget;
  status = "approved";
};

/**
 * `AuthorizeAdAccountWrite` asks the account again right before the network is written to. An
 * approval is delivered at least once: when the server stops after the write, it runs again.
 */
export const executeAdChange = (stopsAfterWriting: boolean) => {
  if (status !== "approved") return;
  if (!enableWrites || proposedBudget > dailyCap) {
    // Only a first run knows that nothing was written, so only it may give the budget back.
    if (!firstRunStarted && liveBudget !== approvedFrom) forgotAWrittenChange = true;
    status = "failed";
    if (!firstRunStarted) countedBudget = approvedFrom;
    return;
  }

  if (!enableWrites) wroteWhileReadOnly = true;
  if (proposedBudget !== approvedBudget) ranAnotherAmountThanApproved = true;
  if (proposedBudget > liveBudget && proposedBudget > dailyCap) raisedAboveDailyCap = true;
  firstRunStarted = true;
  // The live budget is the proposed one when an earlier run wrote it already.
  previousBudget = liveBudget === proposedBudget ? approvedFrom : liveBudget;
  liveBudget = proposedBudget;
  if (stopsAfterWriting) return;
  countedBudget = proposedBudget;
  status = "verified";
};

export const rejectAdChange = () => {
  if (status !== "pendingApproval") return;
  status = "rejected";
  everRejected = true;
};

export const rollbackAdChange = () => {
  if (status !== "verified") return;
  if (!enableWrites) return;
  if (previousBudget > liveBudget && previousBudget > dailyCap) return;
  if (previousBudget > countedBudget && !runningBudgetsRead) return;

  if (!enableWrites) wroteWhileReadOnly = true;
  if (approvedBudget === 0) rolledBackWithoutVerification = true;
  if (previousBudget > liveBudget && previousBudget > dailyCap) raisedAboveDailyCap = true;
  liveBudget = previousBudget;
  countedBudget = previousBudget;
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
  previousBudget === approvedFrom || status === "pendingApproval" || status === "absent";
export const writtenChangesStayCounted = () => !forgotAWrittenChange;
export const whatRunsIsAlwaysCounted = () => countedBudget >= liveBudget;
export const noRaiseBeforeAnySync = () => !raisedBeforeAnySync;
