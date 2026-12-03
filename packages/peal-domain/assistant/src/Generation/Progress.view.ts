import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { useAssistant } from "../Permissions.ts";
import { Ending, Kind } from "./Brief.ts";
import { kindOf } from "./Brief.ts";
import { Generation } from "./Generation.aggregate.ts";

/** No generation has this id in a workspace the caller may read. */
export class GenerationNotFound extends Domain.Rejection(
  "GenerationNotFound",
  {},
  { httpApiStatus: 404, description: "No generation has this id." },
) {}

/**
 * Where a generation stands, as its workspace's members read it: its kind,
 * queued, running or ended, and the file it made or why it failed. Never
 * its brief.
 */
export class Progress extends Domain.View(
  "Progress",
  {
    from: [Generation],
    key: Generation,
    middleware: [Session],
    rejects: [MissingPermission, GenerationNotFound],
    state: Schema.Struct({
      workspaceId: Schema.NullOr(WorkspaceId),
      kind: Schema.NullOr(Kind),
      status: Schema.Literals(["absent", "queued", "running", "ended"]),
      ending: Schema.NullOr(Ending),
    }),
    initial: { workspaceId: null, kind: null, status: "absent", ending: null },
    evolve: {
      GenerationRequested: (s, e) => ({
        ...s,
        workspaceId: e.workspaceId,
        kind: kindOf(e.brief),
        status: "queued" as const,
      }),
      GenerationStarted: (s) => (s.status === "queued" ? { ...s, status: "running" as const } : s),
      GenerationEnded: (s, e) => ({ ...s, status: "ended" as const, ending: e.ending }),
    },
  },
  {
    description:
      "Where a video or slideshow stands: queued, running or ended, and the file it made or why it failed. Needs assistant:use.",
  },
) {}

export const ProgressLive = Progress.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      if (state === null || state.workspaceId === null) return yield* GenerationNotFound.make();
      yield* memberWith(useAssistant, state.workspaceId);
    }),
  ),
);
