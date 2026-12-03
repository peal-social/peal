import { readdirSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { oncePerProcess } from "../src/Docker/OncePerProcess.ts";

// A runner builds each of its entrypoints (the models' module, each cron's)
// with a memo map of its own. Every one that hosts the models must share one
// build of them: the object host registers its entity once per runner, and
// the first registration wins, so a second build's classes were never served
// ("holds no class for …").

class Built extends Context.Service<Built, { readonly id: number }>()(
  "test/OncePerProcess/Built",
) {}

describe("oncePerProcess", () => {
  it.effect(
    "builds the Layer once for every entrypoint that asks for it, and releases it after the last",
    () =>
      Effect.gen(function* () {
        let builds = 0;
        let releases = 0;
        const models = Layer.effect(
          Built,
          Effect.acquireRelease(
            Effect.sync(() => Built.of({ id: ++builds })),
            () =>
              Effect.sync(() => {
                releases++;
              }),
          ),
        );
        const shared = oncePerProcess(models);
        // Two entrypoints, each built on its own, as the runner's bootstrap builds them.
        const first = yield* Scope.make();
        const second = yield* Scope.make();
        const a = yield* Layer.buildWithScope(Layer.fresh(shared), first);
        const b = yield* Layer.buildWithScope(Layer.fresh(shared), second);
        assert.strictEqual(builds, 1);
        assert.strictEqual(Context.get(a, Built).id, Context.get(b, Built).id);
        yield* Scope.close(first, Exit.void);
        assert.strictEqual(releases, 0);
        yield* Scope.close(second, Exit.void);
        assert.strictEqual(releases, 1);
      }),
  );
});

describe("the runners' crons", () => {
  it("reach the models through the runner's one build, never a build of their own", () => {
    const folder = new URL("../src/Docker/Crons/", import.meta.url);
    const files = readdirSync(folder).filter((name) => name.endsWith(".ts"));
    assert.isAbove(files.length, 0);
    for (const name of files) {
      const source = readFileSync(new URL(name, folder), "utf8");
      assert.include(source, "cronJob(", name);
      assert.notInclude(source, "RunnerHost.", name);
    }
  });
});
