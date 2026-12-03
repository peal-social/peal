import * as Domain from "@alchemy.run/domain";
import { Setup } from "../Provider/Setup.aggregate.ts";
import { choiceOf, connectionOf } from "../Provider/SetupState.ts";
import { useOf } from "./Brief.ts";
import { failed, Generation } from "./Generation.aggregate.ts";
import { GenerationStarted, StartGeneration } from "./StartGeneration.command.ts";

/**
 * Start a generation's call, reading the workspace's choice as it stands
 * now: a queued generation records its call before it leaves; one started
 * already ends interrupted, never asked twice; one whose use has no
 * provider any more fails `unavailable`.
 */
export class Starting extends Domain.Decision(StartGeneration, {
  reads: { generation: Generation, setup: Setup },
  keyOf: (cmd) => ({ generation: cmd.generationId, setup: cmd.workspaceId }),
  decide: ({ generation, setup }) => {
    const state = generation.state;
    if (state._tag === "Running") return [generation.record(failed("interrupted"))];
    if (state._tag !== "Queued") return [];
    const choice = choiceOf(setup.state, useOf(state.kind));
    const connection =
      choice === undefined ? undefined : connectionOf(setup.state, choice.provider);
    if (choice === undefined || connection === undefined)
      return [generation.record(failed("unavailable"))];
    return [
      generation.record(
        GenerationStarted.make({
          provider: choice.provider,
          model: choice.model,
          address: connection.address,
          keyGeneration: connection.keyGeneration,
        }),
      ),
    ];
  },
  reply: (_, events) => {
    const started = events.find((e) => e._tag === "GenerationStarted");
    return started?._tag === "GenerationStarted"
      ? {
          call: {
            _tag: "Go" as const,
            provider: started.provider,
            model: started.model,
            address: started.address,
            keyGeneration: started.keyGeneration,
          },
        }
      : { call: { _tag: "Stop" as const } };
  },
}) {}
