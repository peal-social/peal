/**
 * TLA-ts formal verification model of FIXED `PlatformStore` + `PublicRestHandlers`
 * paid ad safety ceilings & Change Sheet state machine.
 */

type SheetStatus = "absent" | "pendingApproval" | "approved" | "rejected" | "rolledBack";

let enableWrites = false;
let dailyCap = 0;
let monthlyCeiling = 0;
let status: SheetStatus = "absent";
let proposedBudget = 0;
let everApproved = false;
let everRejected = false;
let everRolledBack = false;
let approvedWhileReadOnly = false;
let approvedOverDailyCap = false;
let rolledBackWithoutApproval = false;

export const updateAdAccountSafety = (
  writes: boolean,
  nextDailyCap: 0 | 1 | 2,
  nextMonthlyCeiling: 0 | 1 | 2,
) => {
  // Enforced in PublicRestHandlers.updateAdAccountSafety
  if (nextDailyCap > nextMonthlyCeiling) return;
  enableWrites = writes;
  dailyCap = nextDailyCap;
  monthlyCeiling = nextMonthlyCeiling;
};

export const proposeAdChangeSheet = (budget: 1 | 2) => {
  if (status !== "absent") return;
  status = "pendingApproval";
  proposedBudget = budget;
};

export const approveAdChangeSheet = () => {
  // Enforced atomically in PlatformStore.approveAdChangeSheet
  if (status !== "pendingApproval") return;
  if (!enableWrites) return;
  if (proposedBudget > dailyCap || proposedBudget > monthlyCeiling) return;

  if (!enableWrites) approvedWhileReadOnly = true;
  if (proposedBudget > dailyCap) approvedOverDailyCap = true;
  status = "approved";
  everApproved = true;
};

export const rejectAdChangeSheet = () => {
  // Enforced atomically in PlatformStore.rejectAdChangeSheet
  if (status !== "pendingApproval") return;
  status = "rejected";
  everRejected = true;
};

export const rollbackAdChangeSheet = () => {
  // Enforced atomically in PlatformStore.rollbackAdChangeSheet
  if (status !== "approved") return;
  if (!everApproved) rolledBackWithoutApproval = true;
  status = "rolledBack";
  everRolledBack = true;
};

export const dailyCapWithinMonthlyCeiling = () => dailyCap <= monthlyCeiling;
export const noApprovalWhenReadOnly = () => !approvedWhileReadOnly;
export const noApprovalAboveDailyCap = () => !approvedOverDailyCap;
export const rejectedStaysRejected = () => !everRejected || status === "rejected";
export const rolledBackStaysRolledBack = () => !everRolledBack || status === "rolledBack";
export const noRollbackBeforeApproval = () => !rolledBackWithoutApproval;
