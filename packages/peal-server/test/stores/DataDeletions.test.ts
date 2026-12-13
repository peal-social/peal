import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { DataDeletions, MemoryDataDeletions } from "../../src/SocialAccounts/DataDeletions.ts";
import { DrizzleDataDeletions } from "../../src/SocialAccounts/DrizzleStores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<DataDeletions>, boolean]> = [
  ["memory", MemoryDataDeletions, true],
  ["drizzle", DrizzleDataDeletions(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `DataDeletions: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect("keeps a request by its code, once, and finds nothing under another", () =>
          Effect.gen(function* () {
            const deletions = yield* DataDeletions;
            const code = `synthetic-${unique()}`;
            const deletion = {
              code,
              app: "facebook" as const,
              accountsRemoved: 2,
              requestedAt: DateTime.makeUnsafe("2026-11-20T10:00:00.000Z"),
              completedAt: DateTime.makeUnsafe("2026-11-20T10:00:01.000Z"),
            };
            yield* deletions.record(deletion);
            yield* deletions.record({ ...deletion, accountsRemoved: 9 });
            const found = yield* deletions.find(code);
            assert.isTrue(Option.isSome(found));
            if (Option.isNone(found)) return;
            assert.strictEqual(found.value.accountsRemoved, 2);
            assert.strictEqual(found.value.app, "facebook");
            assert.strictEqual(
              DateTime.formatIso(found.value.completedAt),
              "2026-11-20T10:00:01.000Z",
            );
            const missing = yield* deletions.find(`synthetic-${unique()}`);
            assert.isTrue(Option.isNone(missing));
          }),
        );
      });
    },
  );
}
