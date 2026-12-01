// Where the `peal` npm package's command finds this system's executable,
// and what it says when it cannot (npm/Launcher.ts). Running it end to end
// is test/npm.test.ts's.
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { executables, locate } from "../npm/Launcher.ts";

const installed = (request: string) =>
  path.join("/project/node_modules", request);

const missing = (request: string): string => {
  throw new Error(`Cannot find module '${request}'`);
};

describe("the npm launcher", () => {
  it("knows the five systems the release has an executable for", () => {
    assert.deepStrictEqual(Object.keys(executables).toSorted(), [
      "darwin-arm64",
      "darwin-x64",
      "linux-arm64",
      "linux-x64",
      "win32-x64",
    ]);
  });

  it.effect("runs the executable of the platform package npm installed", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* locate("linux-x64", installed),
        "/project/node_modules/@peal-social/peal-linux-x64/bin/peal"
      );
      assert.strictEqual(
        yield* locate("win32-x64", installed),
        "/project/node_modules/@peal-social/peal-win32-x64/bin/peal.exe"
      );
    })
  );

  it.effect("says to install again when the platform package is missing", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(locate("darwin-arm64", missing));
      assert.include(error.message, "@peal-social/peal-darwin-arm64");
      assert.include(error.message, "without --omit=optional");
    })
  );

  it.effect("names the system it has no executable for", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(locate("freebsd-x64", installed));
      assert.include(error.message, "no executable for freebsd-x64");
    })
  );
});
