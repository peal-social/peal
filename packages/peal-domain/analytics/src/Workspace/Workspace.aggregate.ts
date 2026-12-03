import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EraseWorkspace, WorkspaceErased } from "./EraseWorkspace.command.ts";

export const WorkspaceState = Schema.Union([
  Schema.TaggedStruct("Active", {}),
  Schema.TaggedStruct("Erased", {}),
]);
export type WorkspaceState = typeof WorkspaceState.Type;

/**
 * Whether a workspace's analytics were erased: every decision that starts
 * tracking reads it, so a post or a social account can never be tracked after
 * its workspace's erasure began. It replaces the old advisory lock and the
 * `erased_workspaces` tombstone; it holds no more than that flag.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { _tag: "Active" },
    commands: [EraseWorkspace],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWorkspace: (s) => (s._tag === "Active" ? [WorkspaceErased.make()] : []),
    },
    evolve: {
      WorkspaceErased: () => ({ _tag: "Erased" as const }),
    },
    transitions: {
      /** An erased workspace stays erased. */
      ErasedStaysErased: ({ before, after }) => before._tag !== "Erased" || after._tag === "Erased",
    },
  },
  { description: "Whether a workspace's analytics were erased." },
) {}
