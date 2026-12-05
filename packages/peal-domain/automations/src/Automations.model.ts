import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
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
import { Erasing, ErasingLive } from "./Workspace/Erasing.policy.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Peal's automations domain model: event & scheduled automations, safety controls,
 * idempotent execution runs, and workspace erasure. Strictly isolated from sibling
 * domain models behind typed ports (`Actions`, `Triggers`, `Contacts`, `AdsActions`,
 * `ApprovalsPort`, `Metering`, `Announcements`).
 */
export class Automations extends Domain.Model(
  "Automations",
  {
    aggregates: [Automation, Run, Controls, Workspace],
    views: [AutomationDetails, RunDetails, WorkspaceControls, InternalControls],
    policies: [Erasing],
    projections: [AutomationLedger, RunLedger],
    queries: [ListAutomations, ListRuns, ListChecks, ListActions],
  },
  {
    description:
      "Peal's unified automations engine: event and scheduled automations, execution runs, safety controls, and workspace erasure.",
  },
) {}

/**
 * Handlers for `Automations`. Requires `AutomationIndex`, `RunStore`, and `Contacts`.
 */
export const AutomationsHandlers = Layer.mergeAll(
  AutomationDetailsLive,
  AutomationLedgerLive,
  ListAutomationsLive,
  RunDetailsLive,
  RunLedgerLive,
  ListRunsLive,
  ListChecksLive,
  ListActionsLive,
  WorkspaceControlsLive,
  ErasingLive,
);
