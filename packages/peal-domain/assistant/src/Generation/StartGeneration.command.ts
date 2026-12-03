import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ModelName, ProviderId } from "../Provider/Catalogue.ts";
import { GenerationId } from "./Generation.id.ts";
import { GenerationEnded } from "./GenerationEnded.event.ts";

/** Who a running generation asks: the workspace's provider chosen when it started. */
export const Caller = Schema.Struct({
  provider: ProviderId,
  model: ModelName,
  address: Schema.String,
  keyGeneration: Schema.Int,
});
export type Caller = typeof Caller.Type;

/**
 * The provider is about to be asked, and nothing else of this generation
 * will ask it: recorded and committed before the call leaves, so a run
 * that finds it started knows the provider may have made (and billed) it,
 * and never asks again.
 */
export class GenerationStarted extends Domain.Event("GenerationStarted", Caller.fields) {}

/**
 * Ask to call the provider. Sent by the `Generate` saga, in the step that
 * then calls it. Never refused: a generation started already (a run that
 * stopped during the call, and runs the step again) ends interrupted
 * without asking anything; one ended answers `Stop`; one whose workspace no
 * longer chose a provider for its use fails `unavailable`.
 */
export class StartGeneration extends Domain.Command(
  "StartGeneration",
  {
    input: { generationId: GenerationId, workspaceId: WorkspaceId },
    events: [GenerationStarted, GenerationEnded],
    reply: {
      call: Schema.Union([
        Schema.TaggedStruct("Go", Caller.fields),
        Schema.TaggedStruct("Stop", {}),
      ]),
    },
  },
  {
    description:
      "Records that a generation's provider is about to be asked, or answers that it must not be.",
  },
) {}
