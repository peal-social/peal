import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceErasing } from "./EraseWorkspace.command.ts";
import { Erasure } from "./Erasure.aggregate.ts";
import { WorkspaceErasure } from "./WorkspaceErasure.saga.ts";

/** Whenever a workspace's publishing is to be erased, run its erasure: one run per workspace. */
export class Erasing extends Domain.Policy(
  "Erasing",
  { from: Erasure, on: [WorkspaceErasing] },
  { description: "Starts the erasure of a deleted workspace's publishing." },
) {}

export const ErasingLive = Erasing.toLayer(
  Effect.gen(function* () {
    const runs = yield* WorkspaceErasure;

    return Effect.fn(function* ({ source }) {
      yield* runs.start(source.id, {});
    });
  }),
);
