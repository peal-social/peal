import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleKeyRows } from "../../src/Assistant/DrizzleKeyRows.ts";
import { KeyRows, MemoryKeyRows, ProviderKeys, ProviderKeysLive } from "../../src/Assistant/ProviderKeys.ts";
import { tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// A made-up key of 32 bytes: never a real keyring.
const keyring = `k1:${Buffer.alloc(32, 7).toString("base64")}`;

const implementations: ReadonlyArray<readonly [string, Layer.Layer<KeyRows>, boolean]> = [
  ["memory", MemoryKeyRows, true],
  ["drizzle", DrizzleKeyRows(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const address = "https://api.synthetic.invalid/v1";
const key = (n: number) => Redacted.make(`synthetic-provider-key-${n}`);

for (const [name, rows, available] of implementations) {
  describe.skipIf(!available)(`ProviderKeys: ${name}${available ? "" : ` (${databaseMissing})`}`, () => {
    layer(ProviderKeysLive.pipe(Layer.provide(Layer.mergeAll(rows, tokenCipherOf(keyring)))).pipe(Layer.provideMerge(rows)))((it) => {
      it.effect("numbers each key it seals, opens it for its address, and keeps only ciphertext", () =>
        Effect.gen(function* () {
          const keys = yield* ProviderKeys;
          const stored = yield* KeyRows;
          const workspaceId = WorkspaceId.make(`ws-${unique()}`);
          assert.strictEqual(yield* keys.seal(workspaceId, "openai", address, key(1)), 1);
          assert.strictEqual(yield* keys.seal(workspaceId, "openai", address, key(2)), 2);
          const opened = yield* keys.open(workspaceId, "openai", address, 2);
          assert.strictEqual(Option.map(opened, Redacted.value).pipe(Option.getOrUndefined), "synthetic-provider-key-2");
          const row = yield* stored.latest(workspaceId, "openai");
          assert.notInclude(Option.getOrThrow(row).sealed, "synthetic-provider-key");
        }),
      );

      it.effect("a key opens as none for another address, workspace or provider", () =>
        Effect.gen(function* () {
          const keys = yield* ProviderKeys;
          const workspaceId = WorkspaceId.make(`ws-${unique()}`);
          const generation = yield* keys.seal(workspaceId, "anthropic", address, key(3));
          assert.isTrue(Option.isNone(yield* keys.open(workspaceId, "anthropic", "https://elsewhere.invalid", generation)));
          assert.isTrue(Option.isNone(yield* keys.open(WorkspaceId.make(`ws-${unique()}`), "anthropic", address, generation)));
          assert.isTrue(Option.isNone(yield* keys.open(workspaceId, "openai", address, generation)));
        }),
      );

      it.effect("a generation taken already is not kept twice, and discarding forgets every key of the provider", () =>
        Effect.gen(function* () {
          const keys = yield* ProviderKeys;
          const stored = yield* KeyRows;
          const workspaceId = WorkspaceId.make(`ws-${unique()}`);
          const row = { workspaceId, provider: "mistral" as const, generation: 1, sealed: "k1.a.b", keyId: "k1", savedAt: new Date() };
          assert.isTrue(yield* stored.insert(row));
          assert.isFalse(yield* stored.insert({ ...row, sealed: "k1.c.d" }));
          yield* keys.discard(workspaceId, "mistral");
          assert.isTrue(Option.isNone(yield* stored.latest(workspaceId, "mistral")));
        }),
      );
    });
  });
}
