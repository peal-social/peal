import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { foldRun, Run, RunState } from "./Run.aggregate.ts";
import { RunNotFound } from "./RunNotFound.rejection.ts";

/** Live read view of one automation run, scoped to its workspace. */
export class RunDetails extends Domain.View(
  "RunDetails",
  {
    from: [Run],
    key: Run,
    state: RunState,
    initial: { _tag: "Absent" },
    middleware: [Session],
    rejects: [MissingPermission, RunNotFound],
    evolve: {
      RunStarted: (s, e, { at }) => foldRun.RunStarted(s, e, at),
      RunFinished: (s, e, { at }) => foldRun.RunFinished(s, e, at),
      RunErased: () => foldRun.RunErased(),
    },
  },
  {
    description:
      "Reads one automation run's status, step summaries, and timestamps. Needs automations:read.",
  },
) {}

/** Authorizes reads of `RunDetails` to members of the owning workspace. */
export const RunDetailsLive = RunDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Present") {
        return yield* RunNotFound.make({ runId: request.key.id });
      }
      yield* memberWith(readAutomations, state.workspaceId);
    }),
  ),
);
