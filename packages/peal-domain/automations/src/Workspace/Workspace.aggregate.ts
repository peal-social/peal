import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EraseWorkspace, WorkspaceErased } from "./EraseWorkspace.command.ts";

/** Workspace erasure marker aggregate for the automations model. */
export const WorkspaceState = Schema.Struct({
  erased: Schema.Boolean,
});
export type WorkspaceState = typeof WorkspaceState.Type;

export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { erased: false },
    commands: [EraseWorkspace],
    keyOf: (cmd) => cmd.workspaceId,
    decide: {
      EraseWorkspace: (s) => (s.erased ? [] : [WorkspaceErased.make()]),
    },
    evolve: {
      WorkspaceErased: () => ({ erased: true }),
    },
  },
  {
    description: "Tracks whether a workspace has been erased from the automations model.",
  },
) {}
