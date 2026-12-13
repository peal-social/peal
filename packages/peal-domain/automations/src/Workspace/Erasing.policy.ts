import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AdRule } from "../AdRule/AdRule.aggregate.ts";
import { EraseAdRule } from "../AdRule/AdRule.commands.ts";
import { AdRuleStore } from "../AdRule/AdRuleStore.ts";
import { Approval } from "../Approval/Approval.aggregate.ts";
import { EraseApproval } from "../Approval/Approval.commands.ts";
import { ApprovalStore } from "../Approval/ApprovalStore.ts";
import { Automation } from "../Automation/Automation.aggregate.ts";
import { AutomationIndex } from "../Automation/AutomationIndex.ts";
import { EraseAutomation } from "../Automation/EraseAutomation.command.ts";
import { Controls } from "../Controls/Controls.aggregate.ts";
import { EraseControls } from "../Controls/UpdateControls.command.ts";
import { Contacts } from "../Ports/Contacts.ts";
import { RunStore } from "../Run/RunStore.ts";
import { EraseSequence } from "../Sequence/DeleteSequence.command.ts";
import { Enrollment } from "../Sequence/Enrollment.aggregate.ts";
import { EraseEnrollment } from "../Sequence/Enrollment.commands.ts";
import { Sequence } from "../Sequence/Sequence.aggregate.ts";
import { SequenceStore } from "../Sequence/SequenceStore.ts";
import { TemplateStore } from "../Template/TemplateStore.ts";
import { Workflow } from "../Workflow/Workflow.aggregate.ts";
import { EraseWorkflow } from "../Workflow/Workflow.commands.ts";
import { WorkflowStore } from "../Workflow/WorkflowStore.ts";
import { WorkspaceErased } from "./EraseWorkspace.command.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** Policy wiping all automations stores and retiring aggregates when a workspace is erased. */
export class Erasing extends Domain.Policy(
  "Erasing",
  {
    from: Workspace,
    on: [WorkspaceErased],
  },
  {
    description:
      "Purges all workspace rows from automations indexes and stores and clears aggregates on WorkspaceErased.",
  },
) {}

export const ErasingLive = Erasing.toLayer(
  Effect.gen(function* () {
    const automations = yield* AutomationIndex;
    const runs = yield* RunStore;
    const sequences = yield* SequenceStore;
    const workflows = yield* WorkflowStore;
    const adRules = yield* AdRuleStore;
    const approvals = yield* ApprovalStore;
    const templates = yield* TemplateStore;
    const contacts = yield* Contacts;
    const automationAgg = yield* Automation;
    const sequenceAgg = yield* Sequence;
    const enrollmentAgg = yield* Enrollment;
    const workflowAgg = yield* Workflow;
    const adRuleAgg = yield* AdRule;
    const approvalAgg = yield* Approval;
    const controlsAgg = yield* Controls;

    return Effect.fn(function* ({ source }) {
      const workspaceId = source.id;
      const existing = yield* automations.ofWorkspace(workspaceId);
      for (const row of existing) {
        if (row.kind === "event" || row.kind === "schedule") {
          yield* automationAgg
            .send(EraseAutomation.make({ automationId: row.automationId, workspaceId }), {
              commandId: `erase:${workspaceId}:${row.automationId}`,
            })
            .pipe(Effect.ignore);
        }
      }
      const seqRows = yield* sequences.ofWorkspaceSequences(workspaceId);
      for (const seq of seqRows) {
        yield* sequenceAgg
          .send(EraseSequence.make({ sequenceId: seq.sequenceId, workspaceId }), {
            commandId: `erase:${workspaceId}:seq:${seq.sequenceId}`,
          })
          .pipe(Effect.ignore);
      }
      const enrRows = yield* sequences.ofWorkspaceEnrollments(workspaceId);
      for (const enr of enrRows) {
        yield* enrollmentAgg
          .send(EraseEnrollment.make({ enrollmentId: enr.enrollmentId, workspaceId }), {
            commandId: `erase:${workspaceId}:enr:${enr.enrollmentId}`,
          })
          .pipe(Effect.ignore);
      }
      const wfRows = yield* workflows.ofWorkspaceWorkflows(workspaceId);
      for (const wf of wfRows) {
        yield* workflowAgg
          .send(EraseWorkflow.make({ workflowId: wf.workflowId, workspaceId }), {
            commandId: `erase:${workspaceId}:wf:${wf.workflowId}`,
          })
          .pipe(Effect.ignore);
      }
      const adRuleRows = yield* adRules.ofWorkspaceRules(workspaceId);
      for (const rule of adRuleRows) {
        yield* adRuleAgg
          .send(EraseAdRule.make({ ruleId: rule.ruleId, workspaceId }), {
            commandId: `erase:${workspaceId}:adrule:${rule.ruleId}`,
          })
          .pipe(Effect.ignore);
      }
      const approvalRows = yield* approvals.ofWorkspace(workspaceId);
      for (const appr of approvalRows) {
        yield* approvalAgg
          .send(EraseApproval.make({ approvalId: appr.approvalId, workspaceId }), {
            commandId: `erase:${workspaceId}:appr:${appr.approvalId}`,
          })
          .pipe(Effect.ignore);
      }
      yield* controlsAgg
        .send(EraseControls.make({ workspaceId }), {
          commandId: `erase:${workspaceId}:controls`,
        })
        .pipe(Effect.ignore);
      yield* automations.removeWorkspace(workspaceId);
      yield* runs.removeWorkspace(workspaceId);
      yield* sequences.removeWorkspace(workspaceId);
      yield* workflows.removeWorkspace(workspaceId);
      yield* adRules.removeWorkspace(workspaceId);
      yield* approvals.removeWorkspace(workspaceId);
      yield* templates.removeWorkspace(workspaceId);
      yield* contacts.removeWorkspace(workspaceId);
    });
  }),
);
