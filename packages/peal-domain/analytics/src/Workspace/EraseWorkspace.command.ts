import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The workspace is erased: nothing of it is tracked again, and what was goes (`Erasure`). */
export class WorkspaceErased extends Domain.Event("WorkspaceErased", {}) {}

/**
 * Erase a workspace's analytics, for good. The workspaces model's erasure
 * sends it, with a command id derived from its own. Erasing again records
 * nothing.
 */
export class EraseWorkspace extends Domain.Command(
  "EraseWorkspace",
  {
    input: { workspaceId: WorkspaceId },
    events: [WorkspaceErased],
  },
  {
    description:
      "Erases a workspace's analytics: its tracked posts and social accounts and every snapshot of them.",
  },
) {}
