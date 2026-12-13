import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { EraseNotices } from "./EraseNotices.saga.ts";
import { WorkspaceErased } from "./EraseWorkspace.command.ts";
import { Erasure } from "./Erasure.aggregate.ts";

/** Whenever a workspace is erased, remove its notices. Keyed by the workspace: one run. */
export class WorkspaceErasure extends Domain.Policy(
  "WorkspaceErasure",
  { from: Erasure, on: [WorkspaceErased] },
  { description: "Removes an erased workspace's notices." },
) {}

export const WorkspaceErasureLive = WorkspaceErasure.toLayer(
  Effect.gen(function* () {
    const erasures = yield* EraseNotices;

    return Effect.fn(function* ({ source }) {
      yield* erasures.start(source.id, {});
    });
  }),
);
