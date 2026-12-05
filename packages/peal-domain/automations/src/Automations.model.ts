import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { AdRule } from "./AdRule/AdRule.aggregate.ts";
import { AdRuleDetails, AdRuleDetailsLive } from "./AdRule/AdRuleDetails.view.ts";
import { AdRuleLedger, AdRuleLedgerLive } from "./AdRule/AdRuleLedger.projection.ts";
import { ListAdRules, ListAdRulesLive } from "./AdRule/ListAdRules.query.ts";
import { Approval } from "./Approval/Approval.aggregate.ts";
import { ApprovalDetails, ApprovalDetailsLive } from "./Approval/ApprovalDetails.view.ts";
import { ApprovalLedger, ApprovalLedgerLive } from "./Approval/ApprovalLedger.projection.ts";
import { ListApprovals, ListApprovalsLive } from "./Approval/ListApprovals.query.ts";
import { Automation } from "./Automation/Automation.aggregate.ts";
import { AutomationDetails, AutomationDetailsLive } from "./Automation/AutomationDetails.view.ts";
import {
  AutomationLedger,
  AutomationLedgerLive,
} from "./Automation/AutomationLedger.projection.ts";
import { ListAutomations, ListAutomationsLive } from "./Automation/ListAutomations.query.ts";
import { Controls } from "./Controls/Controls.aggregate.ts";
import {
  InternalControls,
  WorkspaceControls,
  WorkspaceControlsLive,
} from "./Controls/WorkspaceControls.view.ts";
import { ListActions, ListActionsLive } from "./Run/ListActions.query.ts";
import { ListChecks, ListChecksLive } from "./Run/ListChecks.query.ts";
import { ListRuns, ListRunsLive } from "./Run/ListRuns.query.ts";
import { Run } from "./Run/Run.aggregate.ts";
import { RunDetails, RunDetailsLive } from "./Run/RunDetails.view.ts";
import { RunLedger, RunLedgerLive } from "./Run/RunLedger.projection.ts";
import { Enrollment } from "./Sequence/Enrollment.aggregate.ts";
import { ListEnrollments, ListEnrollmentsLive } from "./Sequence/ListEnrollments.query.ts";
import { ListSequences, ListSequencesLive } from "./Sequence/ListSequences.query.ts";
import { Sequence } from "./Sequence/Sequence.aggregate.ts";
import { SequenceDetails, SequenceDetailsLive } from "./Sequence/SequenceDetails.view.ts";
import {
  EnrollmentLedger,
  EnrollmentLedgerLive,
  SequenceLedger,
  SequenceLedgerLive,
} from "./Sequence/SequenceLedger.projection.ts";
import { ListWorkflows, ListWorkflowsLive } from "./Workflow/ListWorkflows.query.ts";
import { Workflow } from "./Workflow/Workflow.aggregate.ts";
import { WorkflowDetails, WorkflowDetailsLive } from "./Workflow/WorkflowDetails.view.ts";
import { WorkflowLedger, WorkflowLedgerLive } from "./Workflow/WorkflowLedger.projection.ts";
import { Erasing, ErasingLive } from "./Workspace/Erasing.policy.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Peal's automations domain model: event & scheduled automations, drip sequences,
 * chat workflows, safety controls, idempotent execution runs, and workspace erasure.
 */
export class Automations extends Domain.Model(
  "Automations",
  {
    aggregates: [
      Automation,
      Sequence,
      Enrollment,
      Workflow,
      AdRule,
      Approval,
      Run,
      Controls,
      Workspace,
    ],
    views: [
      AutomationDetails,
      SequenceDetails,
      WorkflowDetails,
      AdRuleDetails,
      ApprovalDetails,
      RunDetails,
      WorkspaceControls,
      InternalControls,
    ],
    policies: [Erasing],
    projections: [
      AutomationLedger,
      SequenceLedger,
      EnrollmentLedger,
      WorkflowLedger,
      AdRuleLedger,
      ApprovalLedger,
      RunLedger,
    ],
    queries: [
      ListAutomations,
      ListSequences,
      ListEnrollments,
      ListWorkflows,
      ListAdRules,
      ListApprovals,
      ListRuns,
      ListChecks,
      ListActions,
    ],
  },
  {
    description:
      "Peal's unified automations engine: event and scheduled automations, drip sequences, chat workflows, execution runs, safety controls, and workspace erasure.",
  },
) {}

/**
 * Handlers for `Automations`. Requires `AutomationIndex`, `SequenceStore`, `WorkflowStore`, `RunStore`, and `Contacts`.
 */
export const AutomationsHandlers = Layer.mergeAll(
  AutomationDetailsLive,
  AutomationLedgerLive,
  ListAutomationsLive,
  SequenceDetailsLive,
  SequenceLedgerLive,
  EnrollmentLedgerLive,
  ListSequencesLive,
  ListEnrollmentsLive,
  WorkflowDetailsLive,
  WorkflowLedgerLive,
  ListWorkflowsLive,
  AdRuleDetailsLive,
  AdRuleLedgerLive,
  ListAdRulesLive,
  ApprovalDetailsLive,
  ApprovalLedgerLive,
  ListApprovalsLive,
  RunDetailsLive,
  RunLedgerLive,
  ListRunsLive,
  ListChecksLive,
  ListActionsLive,
  WorkspaceControlsLive,
  ErasingLive,
);
