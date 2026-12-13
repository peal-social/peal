import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FreeSlot } from "../Request/FreeSlot.command.ts";
import { Slots } from "../Request/Slots.aggregate.ts";
import { serverSlots } from "../Request/Slots.id.ts";
import { TakeSlot } from "../Request/TakeSlot.command.ts";
import { Ending } from "./Brief.ts";
import { EndGeneration } from "./EndGeneration.command.ts";
import { Generation } from "./Generation.aggregate.ts";
import { GenerationId } from "./Generation.id.ts";
import { Generators } from "./Generators.external.ts";
import { StartGeneration } from "./StartGeneration.command.ts";
import { Starting } from "./Starting.decision.ts";

/** How long a generation waits before asking again for a slot. */
export const slotWait = Duration.seconds(10);

/** How a call step ended: a call made and its ending, or nothing to call. */
const Called = Schema.Union([
  Schema.TaggedStruct("Called", { ending: Ending }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

/**
 * Makes one generation, its one call recorded before it is made and never
 * made twice:
 *
 * 1. `slot/<n>` takes one of the server's generation slots (four, the old
 *    in-memory semaphore, now every runner's), or waits `wait/<n>` and asks
 *    again, for as long as the generation is still queued.
 * 2. `call` records the call (`StartGeneration`), committed, and only then
 *    asks `Generators.generate`. A run that comes back to this step after
 *    a crash finds the call recorded and ends the generation interrupted
 *    without asking, with a `StartGeneration` under an id of its own: the
 *    provider may have made and billed it. A defect of the adapter ends it
 *    interrupted too.
 * 3. `end` records how it ended; `free` gives the slot back.
 */
export class Generate extends Domain.Saga(
  "Generate",
  {
    key: GenerationId,
    // `until`: the generation's deadline, which its slot frees by at the latest.
    input: { workspaceId: WorkspaceId, until: Schema.DateTimeUtc },
  },
  {
    description: "Makes one video or slideshow with the workspace's provider, its call made once.",
  },
) {}

export const GenerateLive = Generate.toLayer(
  Effect.gen(function* () {
    const generations = yield* Generation;
    const slots = yield* Slots;
    const generators = yield* Generators;
    const starting = yield* Starting;

    return Effect.fn(function* ({ key, workspaceId, until }) {
      const free = Activity.make({
        name: "free",
        execute: slots
          .send(FreeSlot.make({ slotsId: serverSlots, holder: key }))
          .pipe(Effect.asVoid),
      });

      for (let attempt = 1; ; attempt++) {
        const taken = yield* Activity.make({
          name: `slot/${attempt}`,
          success: Schema.Literals(["taken", "wait", "stop"]),
          execute: Effect.gen(function* () {
            const generation = yield* generations.get(key);
            if (generation._tag !== "Queued") return "stop" as const;
            const { reply } = yield* slots.send(
              TakeSlot.make({ slotsId: serverSlots, holder: key, lane: "generation", until }),
            );

            return reply.taken ? ("taken" as const) : ("wait" as const);
          }),
        });
        if (taken === "stop") return;
        if (taken === "taken") break;
        yield* DurableClock.sleep({
          name: `wait/${attempt}`,
          duration: slotWait,
          inMemoryThreshold: Duration.zero,
        });
      }

      const called = yield* Activity.make({
        name: "call",
        success: Called,
        execute: Effect.gen(function* () {
          const generation = yield* generations.get(key);
          if (generation._tag !== "Queued") {
            // Started by an earlier run of this step, or ended: record what that means, ask nothing.
            // Under an id of its own: the start's id would answer with the start's receipt, recording nothing.
            yield* starting.send(StartGeneration.make({ generationId: key, workspaceId }), {
              commandId: `${key}/start/again`,
            });
            return { _tag: "Stopped" } as Called;
          }
          const { reply } = yield* starting.send(
            StartGeneration.make({ generationId: key, workspaceId }),
            {
              commandId: `${key}/start`,
            },
          );
          if (reply.call._tag === "Stop") return { _tag: "Stopped" } as Called;
          const { _tag, ...caller } = reply.call;
          return yield* generators
            .generate({
              generationId: key,
              workspaceId,
              requestedBy: generation.requestedBy,
              brief: generation.brief,
              ...caller,
            })
            .pipe(
              Effect.map(({ assetId }): Called => ({
                _tag: "Called",
                ending: { _tag: "Succeeded", assetId },
              })),
              Effect.catchTag("GenerationRefused", ({ reason }) =>
                Effect.succeed<Called>({ _tag: "Called", ending: { _tag: "Failed", reason } }),
              ),
              Effect.catchDefect(() =>
                Effect.succeed<Called>({
                  _tag: "Called",
                  ending: { _tag: "Failed", reason: "interrupted" },
                }),
              ),
            );
        }),
      });

      if (called._tag === "Called") {
        yield* Activity.make({
          name: "end",
          execute: generations
            .send(EndGeneration.make({ generationId: key, ending: called.ending }))
            .pipe(Effect.asVoid),
        });
      }
      yield* free;
    });
  }),
);
