import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Recorded when a workspace is erased from the automations model (zero PII). */
export class WorkspaceErased extends Domain.Event("WorkspaceErased", {}) {}

/**
 * Erase all automation rules, runs, controls, sequences, workflows, ad rules,
 * approvals, and templates owned by a workspace. Idempotent; never refused.
 */
export class EraseWorkspace extends Domain.Command(
  "EraseWorkspace",
  {
    input: { workspaceId: WorkspaceId },
    events: [WorkspaceErased],
  },
  {
    description: "Erases all automations data held for a workspace.",
  },
) {}
