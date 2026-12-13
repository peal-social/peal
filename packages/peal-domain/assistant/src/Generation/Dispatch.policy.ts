import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { kindOf, staleAfter } from "./Brief.ts";
import { ExpireGeneration } from "./ExpireGeneration.command.ts";
import { Generate } from "./Generate.saga.ts";
import { Generation } from "./Generation.aggregate.ts";
import { GenerationRequested } from "./RequestGeneration.command.ts";

/**
 * Whenever a generation is asked for, start making it and arm its
 * deadline. The saga is keyed by the generation and the deadline's command
 * id names it, so a redelivered event starts and arms nothing new.
 */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Generation, on: [GenerationRequested] },
  { description: "Starts making a generation once it is asked for, and arms its deadline." },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const generations = yield* Generation;
    const runs = yield* Generate;

    return Effect.fn(function* ({ source, event, envelope }) {
      const until = DateTime.addDuration(envelope.at, staleAfter[kindOf(event.brief)]);
      yield* generations.schedule(ExpireGeneration.make({ generationId: source.id }), {
        at: until,
        commandId: `expire:${source.id}`,
      });
      yield* runs.start(source.id, { workspaceId: event.workspaceId, until });
    });
  }),
);
