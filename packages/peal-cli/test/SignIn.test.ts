import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { credential } from "../src/SignIn.ts";

/** Runs with these settings in place of the environment, and a fresh config folder. */
const withSettings = (settings: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(settings));

describe("the credential a call carries", () => {
  it.effect("PEAL_API_KEY wins over a saved sign-in; a saved one is read only by its owner", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const future = new Date(Date.now() + 3_600_000).toISOString();
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          version: 1,
          servers: {
            "http://localhost:8787": {
              accessToken: "synthetic-access-token",
              expiresAt: future,
              scope: "workspace:read",
              resource: "http://localhost:8787/api",
            },
          },
        }),
        { mode: 0o600 },
      );
      const saved = yield* credential.pipe(withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: "http://localhost:8787" }));
      assert.strictEqual(Option.map(saved, Redacted.value).pipe(Option.getOrNull), "synthetic-access-token");
      const key = yield* credential.pipe(withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: "http://localhost:8787", PEAL_API_KEY: "peal_synthetic" }));
      assert.strictEqual(Option.map(key, Redacted.value).pipe(Option.getOrNull), "peal_synthetic");
      const none = yield* credential.pipe(withSettings({ PEAL_CONFIG_DIR: `${directory}/elsewhere`, PEAL_URL: "http://localhost:8787" }));
      assert.isTrue(Option.isNone(none));
      const info = yield* fs.stat(file);
      assert.strictEqual(info.mode & 0o777, 0o600);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
