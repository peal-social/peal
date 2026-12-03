import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  EndErasure,
  EraseWorkspace,
  WorkspaceErased,
  WorkspaceErasing,
} from "./EraseWorkspace.command.ts";

export const ErasureState = Schema.Literals(["none", "erasing", "erased"]);
export type ErasureState = typeof ErasureState.Type;

/** A workspace's erasure, as publishing runs it: asked once, ended once. */
export class Erasure extends Domain.Aggregate(
  "Erasure",
  {
    id: WorkspaceId,
    // When the erasure was asked: what its waits are measured from, as its run has no clock of its own.
    state: Schema.Struct({ status: ErasureState, since: Schema.NullOr(Schema.DateTimeUtc) }),
    initial: { status: "none", since: null },
    commands: [EraseWorkspace, EndErasure],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWorkspace: (s) => (s.status === "none" ? [WorkspaceErasing.make()] : []),
      EndErasure: (s) => (s.status === "erasing" ? [WorkspaceErased.make()] : []),
    },
    evolve: {
      WorkspaceErasing: (_, __, { at }) => ({ status: "erasing" as const, since: at }),
      WorkspaceErased: (s) => ({ ...s, status: "erased" as const }),
    },
    reply: { EraseWorkspace: (s) => ({ erased: s.status === "erased" }) },
  },
  { description: "A deleted workspace's erasure of its publishing: asked, then done." },
) {}
