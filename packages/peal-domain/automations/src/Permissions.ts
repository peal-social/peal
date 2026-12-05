import type { Permission } from "peal-domain-shared/Permission";

/** See automations, sequences, workflows, ad rules, runs, checks, actions, controls, approvals, and templates. */
export const readAutomations: Permission = "automations:read";

/** Create, update, activate, pause, test, and delete automations, sequences, workflows, ad rules, and templates. */
export const manageAutomations: Permission = "automations:manage";

/** Manage workspace global and per-ad-account automation kill switches and daily raise limits. */
export const controlAutomations: Permission = "automations:controls";

/** Approve or reject pending automation approval requests. */
export const approveAutomations: Permission = "automations:approve";
