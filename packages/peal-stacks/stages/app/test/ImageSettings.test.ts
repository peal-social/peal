import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { runtimeDockerfileText } from "peal-server/Docker/Runtime";
import { imageSettings, withoutImageSettings } from "../src/ImageSettings.ts";

// A deploy binds every `Config` read onto the process it declares, as a
// wrapped value (`{"_tag":"Redacted",…}`) that only `Config` unwraps. The
// runtime image sets `NODE_ENV=production` itself; bound from the
// deploying machine it reached libraries that read `process.env.NODE_ENV`
// wrapped, and carried the deploying machine's value. A deploy never reads
// it, so nothing binds it and the image's plain value holds.

const root = new URL("..", import.meta.url).pathname;

/** A provider that records each name it is asked, as Alchemy's binding one does at deploy. */
const recording = (env: Record<string, string>) => {
  const asked: Array<string> = [];
  const source = ConfigProvider.fromEnv({ env });
  const provider = ConfigProvider.make((path) => {
    asked.push(path.join("_"));
    return source.load(path);
  });
  return { asked, provider };
};

describe("the settings the runtime image sets", () => {
  it.effect("are set by the server's runtime image, plainly", () =>
    Effect.gen(function* () {
      const dockerfile = yield* runtimeDockerfileText;
      for (const [name, value] of Object.entries(imageSettings)) {
        assert.match(dockerfile, new RegExp(`^ENV .*\\b${name}=${value}\\b`, "mu"));
      }
      assert.strictEqual(imageSettings.NODE_ENV, "production");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("are never read from the deploying machine, so a deploy binds none of them", () =>
    Effect.gen(function* () {
      const { asked, provider } = recording({
        NODE_ENV: "development",
        SHORT_LINK_BASE: "https://sandbox.peal.test/",
      });
      const read = yield* Effect.all(
        [
          Config.String("NODE_ENV").pipe(Config.withDefault("unset")),
          Config.String("SHORT_LINK_BASE"),
        ],
        { concurrency: 1 },
      ).pipe(withoutImageSettings, Effect.provideService(ConfigProvider.ConfigProvider, provider));
      assert.deepStrictEqual(read, ["unset", "https://sandbox.peal.test/"]);
      assert.notInclude(asked, "NODE_ENV");
      assert.include(asked, "SHORT_LINK_BASE");
    }),
  );

  it("are hidden around the whole App stack, so neither the Api nor the runners get them bound", () => {
    const stack = readFileSync(join(root, "alchemy.run.ts"), "utf8");
    assert.include(stack, "withoutImageSettings");
  });
});
