import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The workspace was erased: its folder in the bucket is emptied next, and
 * nothing it held is counted any more.
 */
export class FolderErased extends Domain.Event("FolderErased", {}) {}

/**
 * Empty an erased workspace's folder in the bucket. Sent by the workspace's
 * erasure, once its records are gone; the event is the to-do that outlives a
 * bucket that fails, as `FolderRemoval` retries until the folder is empty.
 * Never refused; a second time records nothing.
 */
export class EraseFolder extends Domain.Command(
  "EraseFolder",
  {
    input: { workspaceId: WorkspaceId },
    events: [FolderErased],
  },
  { description: "Empties an erased workspace's folder in the bucket. Never refused." },
) {}
