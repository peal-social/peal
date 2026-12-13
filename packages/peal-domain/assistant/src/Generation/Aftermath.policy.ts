import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ForgetBrief } from "./ForgetBrief.rewrite.ts";
import { FreeStudio } from "./FreeStudio.command.ts";
import { Generation } from "./Generation.aggregate.ts";
import { GenerationEnded } from "./GenerationEnded.event.ts";
import { Notices } from "./Notices.external.ts";
import { Studio } from "./Studio.aggregate.ts";

/**
 * Whenever a generation ends: free its workspace's place for its kind, tell
 * the member who asked, and erase its brief. Each step is named after the
 * generation, so a redelivered event does each once.
 */
export class Aftermath extends Domain.Policy(
  "Aftermath",
  { from: Generation, on: [GenerationEnded] },
  { description: "Frees an ended generation's place, tells who asked, and erases its brief." },
) {}

export const AftermathLive = Aftermath.toLayer(
  Effect.gen(function* () {
    const generations = yield* Generation;
    const studios = yield* Studio;
    const notices = yield* Notices;

    return Effect.fn(function* ({ source, event }) {
      const generation = yield* generations.get(source);
      if (generation._tag !== "Ended") return;
      yield* studios
        .send(
          FreeStudio.make({
            workspaceId: generation.workspaceId,
            generationId: source.id,
            kind: generation.kind,
          }),
          { commandId: `free:${source.id}` },
        )
        .pipe(
          // The id was applied before, with what the generation was then: done.
          Effect.catchTag("CommandIdReused", () => Effect.void),
        );
      yield* notices.tell({
        key: `generation:${source.id}`,
        workspaceId: generation.workspaceId,
        userId: generation.requestedBy,
        generationId: source.id,
        kind: generation.kind,
        ending: event.ending,
      });
      yield* generations
        .rewrite(source, ForgetBrief.make(), { rewriteId: `forget:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
