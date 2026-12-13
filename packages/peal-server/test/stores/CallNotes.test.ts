import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { CallNotes, MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { DrizzleCallNotes } from "../../src/Platforms/DrizzleCallNotes.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// What the adapters note of a call in progress, on each implementation.
// Each case uses keys of its own, so suites sharing the database never
// read one another's notes.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<CallNotes>, boolean]> = [
  ["memory", MemoryCallNotes, true],
  ["postgres", DrizzleCallNotes(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

for (const [name, notes, available] of implementations) {
  describe.skipIf(!available)(
    `CallNotes: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(notes)((it) => {
        it.effect(
          "keeps a note under its key, the latest replacing the earlier, and nothing under another",
          () =>
            Effect.gen(function* () {
              const store = yield* CallNotes;
              const key = `call-${unique()}`;
              const initial = yield* store.read(key);
              assert.deepStrictEqual(initial, Option.none());
              yield* store.note(key, '{"_tag":"pulling","kind":"video"}');
              yield* store.note(
                key,
                '{"_tag":"pulled","kind":"video","publishId":"v_pub_synthetic~1"}',
              );
              const latest = yield* store.read(key);
              assert.deepStrictEqual(
                latest,
                Option.some('{"_tag":"pulled","kind":"video","publishId":"v_pub_synthetic~1"}'),
              );
              const other = yield* store.read(`${key}-other`);
              assert.deepStrictEqual(other, Option.none());
            }),
        );
      });
    },
  );
}
