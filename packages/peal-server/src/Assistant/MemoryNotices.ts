import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { Notices } from "peal-domain-assistant/Generation/Notices.external";

/** The notices the assistant told, by key, once each: what a test reads where notifications are not hosted. */
export class ToldNotices extends Context.Service<ToldNotices, Ref.Ref<ReadonlyArray<string>>>()(
  "Peal/Assistant/ToldNotices",
) {}

/** The assistant's `Notices` kept in memory, until the notifications model is hosted beside it (`NoticesLive`). */
const overRef = Notices.toLayer(
  Effect.gen(function* () {
    const told = yield* ToldNotices;

    return {
      tell: ({ key }) =>
        Ref.update(told, (all) => (all.includes(key) ? all : [...all, key])).pipe(Effect.as({})),
    };
  }),
);

const Told = Layer.effect(ToldNotices, Ref.make<ReadonlyArray<string>>([]));

/** The notices, with what was told for a test to read. */
export const RecordedNotices = overRef.pipe(Layer.provideMerge(Told));

/** The same, kept nowhere a test reads. */
export const MemoryNotices = overRef.pipe(Layer.provide(Told));
