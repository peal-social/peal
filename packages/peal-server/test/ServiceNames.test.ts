import { assert, describe, it } from "@effect/vitest";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import { serviceNameOf } from "../src/Docker/ServiceNames.ts";

// The Api's and the runners' swarm services say what they run, and a
// developer's engine, which holds every checkout's stage, keeps them apart.

const nameOn = (stage: string, service: "api" | "runner") =>
  serviceNameOf(service).pipe(
    Effect.provideService(Stack, {
      name: "App",
      stage,
      resources: {},
      bindings: {},
      actions: {},
    } as never),
  );

describe("the services' names", () => {
  it.effect("are app-peal-api and app-peal-runner on Peal's servers", () =>
    Effect.gen(function* () {
      for (const stage of ["sandbox", "production"]) {
        assert.strictEqual(yield* nameOn(stage, "api"), "app-peal-api");
        assert.strictEqual(yield* nameOn(stage, "runner"), "app-peal-runner");
      }
    }),
  );

  it.effect("carry a developer's stage, as a DNS label of at most 63 characters", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* nameOn("live_synthetic_peal", "api"),
        "app-peal-api-live-synthetic-peal",
      );
      const long = yield* nameOn(`live_synthetic_${"checkout".repeat(8)}`, "runner");
      assert.isAtMost(long.length, 63);
      assert.match(long, /^app-peal-runner-live-synthetic-[a-z0-9-]+-[0-9a-f]{8}$/u);
    }),
  );
});
