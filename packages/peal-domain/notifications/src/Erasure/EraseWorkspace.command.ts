import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The workspace was erased: its notices go. */
export class WorkspaceErased extends Domain.Event("WorkspaceErased", {}) {}

/**
 * Remove every notice of an erased workspace, for everyone it was told to.
 * The access model's erasure sends it, with the command id
 * `erase:<workspaceId>`. Never refused; once per workspace.
 */
export class EraseWorkspace extends Domain.Command(
  "EraseWorkspace",
  { input: { workspaceId: WorkspaceId }, events: [WorkspaceErased] },
  { description: "Removes every notice of an erased workspace." },
) {}
