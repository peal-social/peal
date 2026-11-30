import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Schema from "effect/Schema";
import { EraseWorkspace, WorkspaceErased } from "./EraseWorkspace.command.ts";

/** A workspace's erasure, as far as notices go: asked for once. */
export class Erasure extends Domain.Aggregate("Erasure", {
  id: WorkspaceId,
  state: Schema.Struct({ erased: Schema.Boolean }),
  initial: { erased: false },
  commands: [EraseWorkspace],
  keyOf: (command) => command.workspaceId,
  decide: { EraseWorkspace: (s) => (s.erased ? [] : [new WorkspaceErased()]) },
  evolve: { WorkspaceErased: () => ({ erased: true }) },
}) {}
