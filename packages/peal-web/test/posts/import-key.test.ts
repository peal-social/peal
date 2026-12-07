import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { NewImportKey } from "#posts/import-key.ts";

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u;

describe("NewImportKey", () => {
  it.effect("generates a version 4 UUID via Effect SecureRandom by default", () =>
    Effect.gen(function* () {
      const draw = yield* NewImportKey;
      const key = yield* draw;

      expect(key).toMatch(uuid);
    }),
  );

  it.effect("supports deterministic overrides via Layer.succeed", () =>
    Effect.gen(function* () {
      const draw = yield* NewImportKey;
      const key = yield* draw;

      expect(key).toBe("00000000-0000-4000-8000-000000000001");
    }).pipe(
      Effect.provide(
        Layer.succeed(NewImportKey, Effect.succeed("00000000-0000-4000-8000-000000000001")),
      ),
    ),
  );
});
