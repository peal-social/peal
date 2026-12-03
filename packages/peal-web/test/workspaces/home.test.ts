// Where `/` sends staff acting as someone: the session they act in keeps no
// workspace active, so the person's own workspaces, as the access model
// lists them, decide (the end-to-end run found staff told the person had
// none).
import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { homeFrom } from "#workspaces/home.ts";

const listing = (ids: readonly string[]) =>
  Effect.succeed({ workspaces: ids.map((workspaceId) => ({ workspaceId })) });

describe("the workspace `/` opens from the access model's list", () => {
  it.effect("is the active one while the person is still in it", () =>
    Effect.gen(function* activeOne() {
      const home = yield* homeFrom(listing(["ws_a", "ws_b"]), "ws_b");

      assert.deepStrictEqual(home, Option.some("ws_b"));
    }),
  );

  it.effect("is the person's first without an active one", () =>
    Effect.gen(function* firstOne() {
      const home = yield* homeFrom(listing(["ws_a", "ws_b"]), null);

      assert.deepStrictEqual(home, Option.some("ws_a"));
    }),
  );

  it.effect("is none for someone in no workspace, or a list refused", () =>
    Effect.gen(function* none() {
      const empty = yield* homeFrom(listing([]), null);
      const refused = yield* homeFrom(Effect.fail("NotSignedIn"), null);

      assert.isTrue(Option.isNone(empty));
      assert.isTrue(Option.isNone(refused));
    }),
  );
});
