import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Kind } from "./Brief.ts";
import { GenerationId } from "./Generation.id.ts";

/** A generation that ended gave the workspace's place for its kind back. */
export class StudioFreed extends Domain.Event("StudioFreed", {
  generationId: GenerationId,
  kind: Kind,
}) {}

/** Give a generation's place back once it ended. Never refused; one not holding it frees nothing. */
export class FreeStudio extends Domain.Command(
  "FreeStudio",
  {
    input: { workspaceId: WorkspaceId, generationId: GenerationId, kind: Kind },
    events: [StudioFreed],
  },
  { description: "Gives an ended generation's place back to its workspace." },
) {}
