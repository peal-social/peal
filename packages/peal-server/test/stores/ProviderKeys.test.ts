import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleKeyRows } from "../../src/Assistant/DrizzleKeyRows.ts";
import {
  KeyRows,
  MemoryKeyRows,
  ProviderKeys,
  ProviderKeysLive,
} from "../../src/Assistant/ProviderKeys.ts";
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
  describe.skipIf(!available)(
    `ProviderKeys: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(
        ProviderKeysLive.pipe(
          Layer.provide(Layer.mergeAll(rows, tokenCipherOf(keyring))),
          Layer.provideMerge(rows),
        ),
      )((it) => {
        it.effect(
          "numbers each key it seals, opens it for its address, and keeps only ciphertext",
          () =>
            Effect.gen(function* () {
              const keys = yield* ProviderKeys;
              const stored = yield* KeyRows;
              const workspaceId = WorkspaceId.make(`ws-${unique()}`);
              const firstGen = yield* keys.seal(workspaceId, "openai", address, key(1));
              assert.strictEqual(firstGen, 1);
              const secondGen = yield* keys.seal(workspaceId, "openai", address, key(2));
              assert.strictEqual(secondGen, 2);
              const opened = yield* keys.open(workspaceId, "openai", address, 2);
              assert.strictEqual(
                Option.map(opened, Redacted.value).pipe(Option.getOrUndefined),
                "synthetic-provider-key-2",
              );
              const row = yield* stored.get(workspaceId, "openai", 2);
              assert.notInclude(Option.getOrThrow(row).sealed, "synthetic-provider-key");
            }),
        );

        it.effect("a key opens as none for another address, workspace or provider", () =>
          Effect.gen(function* () {
            const keys = yield* ProviderKeys;
            const workspaceId = WorkspaceId.make(`ws-${unique()}`);
            const generation = yield* keys.seal(workspaceId, "anthropic", address, key(3));
            const otherAddress = yield* keys.open(
              workspaceId,
              "anthropic",
              "https://elsewhere.invalid",
              generation,
            );
            assert.isTrue(Option.isNone(otherAddress));
            const otherWorkspace = yield* keys.open(
              WorkspaceId.make(`ws-${unique()}`),
              "anthropic",
              address,
              generation,
            );
            assert.isTrue(Option.isNone(otherWorkspace));
            const otherProvider = yield* keys.open(workspaceId, "openai", address, generation);
            assert.isTrue(Option.isNone(otherProvider));
          }),
        );

        it.effect(
          "a generation taken already is not kept twice, and discarding with no generation forgets every key of the provider",
          () =>
            Effect.gen(function* () {
              const keys = yield* ProviderKeys;
              const stored = yield* KeyRows;
              const workspaceId = WorkspaceId.make(`ws-${unique()}`);
              const row = {
                workspaceId,
                provider: "mistral" as const,
                generation: 1,
                sealed: "k1.a.b",
                keyId: "k1",
                savedAt: new Date(),
              };
              const inserted = yield* stored.insert(row);
              assert.isTrue(inserted);
              const duplicate = yield* stored.insert({ ...row, sealed: "k1.c.d" });
              assert.isFalse(duplicate);
              yield* keys.discard(workspaceId, "mistral", null);
              const afterDiscard = yield* stored.get(workspaceId, "mistral", 1);
              assert.isTrue(Option.isNone(afterDiscard));
              // Its number stays taken: the next key is the second.
              const nextGen = yield* keys.seal(workspaceId, "mistral", address, key(4));
              assert.strictEqual(nextGen, 2);
            }),
        );

        it.effect(
          "a removal discards the keys up to the one it removed, never one sealed since for a new connection",
          () =>
            Effect.gen(function* () {
              const keys = yield* ProviderKeys;
              const workspaceId = WorkspaceId.make(`ws-${unique()}`);
              const removed = yield* keys.seal(workspaceId, "openai", address, key(5));
              // Connected again before the removal's discard ran: a new key, a new generation.
              const kept = yield* keys.seal(workspaceId, "openai", address, key(6));
              yield* keys.discard(workspaceId, "openai", removed);
              const removedKey = yield* keys.open(workspaceId, "openai", address, removed);
              assert.isTrue(Option.isNone(removedKey));
              const opened = yield* keys.open(workspaceId, "openai", address, kept);
              assert.strictEqual(
                Option.map(opened, Redacted.value).pipe(Option.getOrUndefined),
                "synthetic-provider-key-6",
              );
            }),
        );

        it.effect(
          "a discarded generation is never given again, so a removal's discard that runs again late spares the newer key",
          () =>
            Effect.gen(function* () {
              const keys = yield* ProviderKeys;
              const workspaceId = WorkspaceId.make(`ws-${unique()}`);
              const removed = yield* keys.seal(workspaceId, "openai", address, key(7));
              yield* keys.discard(workspaceId, "openai", removed);
              const next = yield* keys.seal(workspaceId, "openai", address, key(8));
              assert.isAbove(next, removed);
              yield* keys.discard(workspaceId, "openai", removed);
              const sparedKey = yield* keys.open(workspaceId, "openai", address, next);
              assert.isTrue(Option.isSome(sparedKey));
            }),
        );
      });
    },
  );
}
