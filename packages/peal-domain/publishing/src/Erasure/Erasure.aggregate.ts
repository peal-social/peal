import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndErasure, EraseWorkspace, WorkspaceErased, WorkspaceErasing } from "./EraseWorkspace.command.ts";

export const ErasureState = Schema.Literals(["none", "erasing", "erased"]);
export type ErasureState = typeof ErasureState.Type;

/** A workspace's erasure, as publishing runs it: asked once, ended once. */
export class Erasure extends Domain.Aggregate(
  "Erasure",
  {
    id: WorkspaceId,
    state: Schema.Struct({ status: ErasureState }),
    initial: { status: "none" },
    commands: [EraseWorkspace, EndErasure],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWorkspace: (s) => (s.status === "none" ? [new WorkspaceErasing()] : []),
      EndErasure: (s) => (s.status === "erasing" ? [new WorkspaceErased()] : []),
    },
    evolve: {
      WorkspaceErasing: () => ({ status: "erasing" as const }),
      WorkspaceErased: () => ({ status: "erased" as const }),
    },
    reply: { EraseWorkspace: (s) => ({ erased: s.status === "erased" }) },
  },
  { description: "A deleted workspace's erasure of its publishing: asked, then done." },
) {}
