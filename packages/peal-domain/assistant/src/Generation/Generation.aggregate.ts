import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Brief, Ending, type FailureReason, Kind, kindOf } from "./Brief.ts";
import { EndGeneration } from "./EndGeneration.command.ts";
import { ExpireGeneration } from "./ExpireGeneration.command.ts";
import { GenerationId } from "./Generation.id.ts";
import { GenerationEnded } from "./GenerationEnded.event.ts";
import { GenerationRequested } from "./RequestGeneration.command.ts";
import { Caller, GenerationStarted } from "./StartGeneration.command.ts";

const asked = { workspaceId: WorkspaceId, requestedBy: UserId, kind: Kind, brief: Brief };

export const GenerationState = Schema.Union([
  Schema.TaggedStruct("Unrequested", {}),
  Schema.TaggedStruct("Queued", asked),
  Schema.TaggedStruct("Running", { ...asked, caller: Caller }),
  Schema.TaggedStruct("Ended", { ...asked, ending: Ending }),
]);
export type GenerationState = typeof GenerationState.Type;

export const failed = (reason: FailureReason) =>
  GenerationEnded.make({ ending: { _tag: "Failed", reason } });

/**
 * One video or slideshow, from asked for to made or failed: queued, then
 * running once its call is recorded, then ended. Its brief is erased once
 * it ends (`ForgetBrief`). Asked for through the `Admission` decision,
 * started through `Starting`.
 */
export class Generation extends Domain.Aggregate("Generation", {
  id: GenerationId,
  state: GenerationState,
  initial: { _tag: "Unrequested" },
  events: [GenerationRequested, GenerationStarted],
  commands: [EndGeneration, ExpireGeneration],
  keyOf: (cmd) => cmd.generationId,
  decide: {
    EndGeneration: (generation, cmd) =>
      generation._tag === "Running" ? [GenerationEnded.make({ ending: cmd.ending })] : [],
    ExpireGeneration: (generation) =>
      generation._tag === "Queued" || generation._tag === "Running" ? [failed("interrupted")] : [],
  },
  evolve: {
    GenerationRequested: (_, e) => ({
      _tag: "Queued" as const,
      workspaceId: e.workspaceId,
      requestedBy: e.requestedBy,
      kind: kindOf(e.brief),
      brief: e.brief,
    }),
    GenerationStarted: (s, { _tag, ...caller }) =>
      s._tag === "Queued" ? { ...s, _tag: "Running" as const, caller } : s,
    GenerationEnded: (s, e) =>
      s._tag === "Queued" || s._tag === "Running"
        ? {
            _tag: "Ended" as const,
            workspaceId: s.workspaceId,
            requestedBy: s.requestedBy,
            kind: s.kind,
            brief: s.brief,
            ending: e.ending,
          }
        : s,
  },
}) {}
