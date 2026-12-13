import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceErased } from "./EraseWorkspace.command.ts";
import { Erasure } from "./Erasure.saga.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** Whenever a workspace is erased, run its erasure, keyed by the workspace: once, however often this runs. */
export class Erasing extends Domain.Policy(
  "Erasing",
  { from: Workspace, on: [WorkspaceErased] },
  { description: "Starts erasing what the inbox held of a workspace." },
) {}

export const ErasingLive = Erasing.toLayer(
  Effect.gen(function* () {
    const erasures = yield* Erasure;

    return Effect.fn(function* ({ source, event }) {
      yield* erasures.start(source.id, {
        socialAccounts: event.socialAccounts,
        automations: event.automations,
      });
    });
  }),
);
