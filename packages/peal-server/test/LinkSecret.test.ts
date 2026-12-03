import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { linkSecretOr } from "../src/PublicUrl.ts";

// The secret the server's links are signed with: the operator's, or the
// public synthetic one only on a server that answers on this machine.

const fallback = Redacted.make("synthetic-public-fallback");

const read = (settings: Record<string, string>) =>
  linkSecretOr(fallback).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
    Effect.exit,
  );

describe("the links' secret", () => {
  it.effect("is the operator's wherever the server answers", () =>
    Effect.gen(function* () {
      const exit = yield* read({
        BETTER_AUTH_SECRET: "synthetic-operator-secret",
        PUBLIC_URL: "https://peal.example.test",
      });
      assert.isTrue(
        Exit.isSuccess(exit) && Redacted.value(exit.value) === "synthetic-operator-secret",
      );
    }),
  );

  it.effect("falls back to the public one on this machine only", () =>
    Effect.gen(function* () {
      const local = yield* read({ PUBLIC_URL: "http://localhost:8787" });
      assert.isTrue(Exit.isSuccess(local) && local.value === fallback);
      const unset = yield* read({});
      assert.isTrue(Exit.isSuccess(unset) && unset.value === fallback);
    }),
  );

  it.effect("refuses to start at a public name without one", () =>
    Effect.gen(function* () {
      const exit = yield* read({ PUBLIC_URL: "https://peal.example.test" });
      assert.isTrue(Exit.isFailure(exit));
    }),
  );
});
