import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryAdRuleStore } from "../src/AdRule/AdRuleStore.ts";
import { MemoryApprovalStore } from "../src/Approval/ApprovalStore.ts";
import {
  ActivateAutomation,
  AutomationActivated,
} from "../src/Automation/ActivateAutomation.command.ts";
import { Automation } from "../src/Automation/Automation.aggregate.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { MemoryAutomationIndex } from "../src/Automation/AutomationIndex.ts";
import { AutomationNotFound } from "../src/Automation/AutomationNotFound.rejection.ts";
import { AutomationCreated, CreateAutomation } from "../src/Automation/CreateAutomation.command.ts";
import { AutomationDeleted, DeleteAutomation } from "../src/Automation/DeleteAutomation.command.ts";
import { AutomationErased } from "../src/Automation/EraseAutomation.command.ts";
import { InvalidAutomationSpec } from "../src/Automation/InvalidAutomationSpec.rejection.ts";
import { AutomationPaused, PauseAutomation } from "../src/Automation/PauseAutomation.command.ts";
import { AutomationUpdated, UpdateAutomation } from "../src/Automation/UpdateAutomation.command.ts";
import { VersionConflict } from "../src/Automation/VersionConflict.rejection.ts";
import { Automations, AutomationsHandlers } from "../src/Automations.model.ts";
import { Controls } from "../src/Controls/Controls.aggregate.ts";
import {
  AdAccountControlUpdated,
  ControlsErased,
  ControlsUpdated,
  UpdateAdAccountControl,
  UpdateControls,
} from "../src/Controls/UpdateControls.command.ts";
import { MemoryContacts } from "../src/Ports/Contacts.ts";
import type { AutomationSpec } from "../src/RuleSpec.ts";
import { FinishRun, RunFinished } from "../src/Run/FinishRun.command.ts";
import { Run } from "../src/Run/Run.aggregate.ts";
import { eventRunId } from "../src/Run/Run.id.ts";
import { MemoryRunStore } from "../src/Run/RunStore.ts";
import { RunStarted, StartRun } from "../src/Run/StartRun.command.ts";
import { MemorySequenceStore } from "../src/Sequence/SequenceStore.ts";
import { MemoryTemplateStore } from "../src/Template/TemplateStore.ts";
import { MemoryWorkflowStore } from "../src/Workflow/WorkflowStore.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";

const ws = WorkspaceId.make("ws-auto-1");
const otherWs = WorkspaceId.make("ws-auto-2");
const user = UserId.make("user-owner");
const now = DateTime.makeUnsafe("2026-12-05T12:00:00Z");

const as = (permissions: ReadonlyArray<string>, workspaceId = ws) =>
  Story.provide(CurrentActor, member(workspaceId, permissions, user));

const story = Story.make(Automations, {
  layer: AutomationsHandlers.pipe(
    Layer.provide(
      Layer.mergeAll(
        MemoryAutomationIndex,
        MemorySequenceStore,
        MemoryWorkflowStore,
        MemoryAdRuleStore,
        MemoryApprovalStore,
        MemoryTemplateStore,
        MemoryRunStore,
        MemoryContacts,
      ),
    ),
  ),
});

const failedPostSpec: AutomationSpec = {
  name: "Alert on failed posts",
  description: "Notify team channel when publishing fails",
  kind: "event",
  trigger: {
    type: "event",
    event: "post.failed",
    filter: [{ fact: "post.platform", operator: "eq", value: "instagram" }],
  },
  steps: [
    {
      type: "notify.send",
      channel: "slack",
      target: "https://hooks.example.invalid/services/T1/B1/X1",
      message: "Post {{post.id}} failed: {{post.reason}}",
    },
  ],
  cooldownSeconds: 300,
};

describe("Automation lifecycle & optimistic concurrency", () => {
  it.effect(
    "creates, updates with matching version, rejects stale version, activates, pauses, and deletes",
    () => {
      const id = AutomationId.make("auto-1");
      const ref = Automation.ref(id);
      const updatedSpec: AutomationSpec = { ...failedPostSpec, name: "Alert on failed IG posts" };
      return story(
        Story.clock(now),
        as(["automations:read", "automations:manage"]),
        Story.when(
          CreateAutomation.make({ automationId: id, workspaceId: ws, spec: failedPostSpec }),
        ),
        Story.then(
          ref,
          AutomationCreated.make({
            automationId: id,
            workspaceId: ws,
            spec: failedPostSpec,
            status: "draft",
            version: 1,
          }),
        ),
        Story.replied({ automationId: id, version: 1, status: "draft" as const }),
        Story.when(
          UpdateAutomation.make({
            automationId: id,
            workspaceId: ws,
            spec: updatedSpec,
            expectedVersion: 1,
          }),
        ),
        Story.then(ref, AutomationUpdated.make({ workspaceId: ws, spec: updatedSpec, version: 2 })),
        Story.replied({ automationId: id, version: 2 }),
        Story.when(
          UpdateAutomation.make({
            automationId: id,
            workspaceId: ws,
            spec: failedPostSpec,
            expectedVersion: 1,
          }),
        ),
        Story.rejected(VersionConflict.make({ expected: 1, actual: 2 })),
        Story.when(ActivateAutomation.make({ automationId: id, workspaceId: ws })),
        Story.then(ref, AutomationActivated.make({ workspaceId: ws, version: 3 })),
        Story.when(PauseAutomation.make({ automationId: id, workspaceId: ws })),
        Story.then(ref, AutomationPaused.make({ workspaceId: ws, version: 4 })),
        Story.when(DeleteAutomation.make({ automationId: id, workspaceId: ws })),
        Story.then(ref, AutomationDeleted.make({ automationId: id, workspaceId: ws })),
        Story.when(ActivateAutomation.make({ automationId: id, workspaceId: ws })),
        Story.rejected(AutomationNotFound.make({ automationId: id })),
      );
    },
  );

  it.effect("rejects invalid specs and unauthorized actors", () => {
    const id = AutomationId.make("auto-bad");
    const badSpec: AutomationSpec = {
      ...failedPostSpec,
      steps: [{ type: "webhook.call", url: "http://insecure.example.invalid/hook" }],
    };
    return story(
      Story.clock(now),
      as(["automations:read"]),
      Story.when(
        CreateAutomation.make({ automationId: id, workspaceId: ws, spec: failedPostSpec }),
      ),
      Story.rejected(MissingPermission.make({ permission: "automations:manage" })),
      as(["automations:manage"]),
      Story.when(CreateAutomation.make({ automationId: id, workspaceId: ws, spec: badSpec })),
      Story.rejected(InvalidAutomationSpec.make({ violations: ["webhook_url_must_be_https"] })),
    );
  });

  it.effect("isolates automations across workspaces", () => {
    const id = AutomationId.make("auto-iso");
    return story(
      Story.clock(now),
      Story.given(
        Automation.ref(id),
        AutomationCreated.make({
          automationId: id,
          workspaceId: ws,
          spec: failedPostSpec,
          status: "active",
          version: 1,
        }),
      ),
      as(["automations:manage"], otherWs),
      Story.when(PauseAutomation.make({ automationId: id, workspaceId: otherWs })),
      Story.rejected(AutomationNotFound.make({ automationId: id })),
    );
  });
});

describe("Run deduplication & Controls & EraseWorkspace", () => {
  it.effect("deduplicates redelivered events by deterministic RunId", () => {
    const automationId = AutomationId.make("auto-dedupe");
    const runId = eventRunId(automationId, "evt-99");
    const runRef = Run.ref(runId);
    return story(
      Story.clock(now),
      Story.when(
        StartRun.make({
          runId,
          workspaceId: ws,
          automationId,
          kind: "event",
          triggerType: "post.failed",
          eventId: "evt-99",
          subjectId: "post-1",
          metered: true,
        }),
      ),
      Story.then(
        runRef,
        RunStarted.make({
          runId,
          workspaceId: ws,
          automationId,
          kind: "event",
          triggerType: "post.failed",
          eventId: "evt-99",
          subjectId: "post-1",
          metered: true,
        }),
      ),
      Story.replied({ runId, duplicate: false }),
      Story.when(
        StartRun.make({
          runId,
          workspaceId: ws,
          automationId,
          kind: "event",
          triggerType: "post.failed",
          eventId: "evt-99",
          subjectId: "post-1",
          metered: true,
        }),
      ),
      Story.replied({ runId, duplicate: true }),
      Story.when(
        FinishRun.make({
          runId,
          workspaceId: ws,
          status: "succeeded",
          steps: [
            {
              stepIndex: 0,
              stepType: "notify.send",
              status: "succeeded",
              actionId: `${runId}:step:0`,
              errorCode: null,
            },
          ],
          errorCode: null,
        }),
      ),
      Story.then(
        runRef,
        RunFinished.make({
          workspaceId: ws,
          status: "succeeded",
          steps: [
            {
              stepIndex: 0,
              stepType: "notify.send",
              status: "succeeded",
              actionId: `${runId}:step:0`,
              errorCode: null,
            },
          ],
          errorCode: null,
        }),
      ),
    );
  });

  it.effect("updates global & per-ad-account kill switches and erases workspace cleanly", () => {
    const id = AutomationId.make("auto-erase-1");
    return story(
      Story.clock(now),
      as(["automations:manage", "automations:controls"]),
      Story.when(
        CreateAutomation.make({
          automationId: id,
          workspaceId: ws,
          spec: failedPostSpec,
          activate: true,
        }),
      ),
      Story.then(
        Automation.ref(id),
        AutomationCreated.make({
          automationId: id,
          workspaceId: ws,
          spec: failedPostSpec,
          status: "active",
          version: 1,
        }),
      ),
      Story.when(
        UpdateControls.make({ workspaceId: ws, paused: true, defaultDailyRaiseLimitPercent: 15 }),
      ),
      Story.then(
        Controls.ref(ws),
        ControlsUpdated.make({ paused: true, defaultDailyRaiseLimitPercent: 15 }),
      ),
      Story.when(
        UpdateAdAccountControl.make({
          workspaceId: ws,
          adAccountId: "ad-acc-1",
          paused: true,
          dailyRaiseLimitPercent: 10,
          dailyRaiseLimitAmount: 5000,
        }),
      ),
      Story.then(
        Controls.ref(ws),
        AdAccountControlUpdated.make({
          adAccountId: "ad-acc-1",
          control: { paused: true, dailyRaiseLimitPercent: 10, dailyRaiseLimitAmount: 5000 },
        }),
      ),
      Story.when(EraseWorkspace.make({ workspaceId: ws })),
      Story.then(Workspace.ref(ws), WorkspaceErased.make()),
      Story.then(Automation.ref(id), AutomationErased.make({ workspaceId: ws })),
      Story.then(Controls.ref(ws), ControlsErased.make()),
    );
  });
});
