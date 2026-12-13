import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** A model's port that tells the others of its facts: one method, nothing answered. */
export interface Telling<F> {
  readonly announce: (fact: F) => Effect.Effect<void>;
}

/**
 * A port of a model that is hosted before the models it tells (the social
 * accounts before the inbox and analytics, which read them): `port` gives
 * the model its port at once, and each fact waits until `fill`, built once
 * the other models are up, hands it the real implementation. Facts are told
 * by policies, after their commit, so the wait holds no command. Call it once
 * per build: the port and the filler share one slot by reference.
 */
export const announcingSlot = <I, F>(tag: Context.Key<I, Telling<F>>, name: string) => {
  class Slot extends Context.Service<
    Slot,
    {
      readonly impl: Deferred.Deferred<Telling<F>>;
    }
  >()(`Peal/AnnouncingSlot/${name}`) {}
  const slot = Layer.effect(
    Slot,
    Effect.map(Deferred.make<Telling<F>>(), (impl) => ({ impl })),
  );
  const port = Layer.effect(
    tag,
    Effect.map(Slot, ({ impl }) => ({
      announce: (fact: F) =>
        Deferred.await(impl).pipe(Effect.flatMap((live) => live.announce(fact))),
    })),
  ).pipe(Layer.provide(slot));
  const fill = <E, R>(live: Layer.Layer<I, E, R>) =>
    Layer.effectDiscard(
      Effect.gen(function* () {
        const { impl } = yield* Slot;
        const service = yield* tag;
        yield* Deferred.succeed(impl, service);
      }),
    ).pipe(Layer.provide(Layer.merge(slot, live)));
  return { port, fill };
};
