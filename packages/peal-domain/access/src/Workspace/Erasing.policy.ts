import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceDeleted } from "./DeleteWorkspace.command.ts";
import { EraseWorkspace } from "./EraseWorkspace.saga.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** Whenever a workspace is deleted, erase it from every model: one run per workspace, however often told. */
export class Erasing extends Domain.Policy(
  "Erasing",
  { from: Workspace, on: [WorkspaceDeleted] },
  { description: "Starts a deleted workspace's erasure across every model." },
) {}

export const ErasingLive = Erasing.toLayer(
  Effect.gen(function* () {
    const erasures = yield* EraseWorkspace;

    return Effect.fn(function* ({ source }) {
      yield* erasures.start(source.id, {});
    });
  }),
);
