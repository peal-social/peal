import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type { FailureReason } from "peal-domain-assistant/Generation/Brief";
import {
  GenerationRefused,
  Generators,
} from "peal-domain-assistant/Generation/Generators.external";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

/** How the fake answers the next generations: made, or refused for a reason. */
export type GeneratorMode =
  | { readonly _tag: "make" }
  | { readonly _tag: "refuse"; readonly reason: FailureReason };

/**
 * A video provider and slideshow composer that make nothing: each
 * generation answers a made-up asset id (`generated-<generationId>`), or
 * the refusal the test set (`mode`), and every call is kept (`calls`), so
 * a test sees each generation asked once. No real provider is ported: the
 * real adapters need the media library (the file kept as generated), the
 * outbound guard and each provider's API.
 */
export class FakeGenerators extends Context.Service<
  FakeGenerators,
  { readonly mode: Ref.Ref<GeneratorMode>; readonly calls: Ref.Ref<ReadonlyArray<string>> }
>()("Peal/Assistant/FakeGenerators") {}

const FakeState = Layer.effect(
  FakeGenerators,
  Effect.all(
    {
      mode: Ref.make<GeneratorMode>({ _tag: "make" }),
      calls: Ref.make<ReadonlyArray<string>>([]),
    },
    { concurrency: 1 },
  ),
);

const overFake = Generators.toLayer(
  Effect.gen(function* () {
    const fake = yield* FakeGenerators;

    return {
      generate: ({ generationId }) =>
        Effect.gen(function* () {
          yield* Ref.update(fake.calls, (all) => [...all, generationId]);
          const mode = yield* Ref.get(fake.mode);
          if (mode._tag === "refuse") return yield* GenerationRefused.make({ reason: mode.reason });

          return { assetId: MediaAssetId.make(`generated-${generationId}`) };
        }),
    };
  }),
);

/** The `Generators` external system over the fake, with the fake for a test to steer. */
export const SteeredGenerators = overFake.pipe(Layer.provideMerge(FakeState));

/** The same, with nothing to steer: every generation is made. */
export const FakeGeneratorsLive = overFake.pipe(Layer.provide(FakeState));
