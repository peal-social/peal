import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { readWorkspaceSecrets } from "../src/Settings.ts";

const withConfig = (env: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env));

describe("the Workspace stack's secrets", () => {
  it.effect("reads PEAL_OWNER_EMAIL and refuses to run without it", () =>
    Effect.gen(function* () {
      const read = yield* readWorkspaceSecrets.pipe(
        withConfig({ PEAL_OWNER_EMAIL: "owner@example.test" }),
      );
      assert.deepStrictEqual(read, { ownerEmail: "owner@example.test" });

      const missing = yield* readWorkspaceSecrets.pipe(withConfig({}), Effect.exit);
      assert.isTrue(Exit.isFailure(missing));
    }),
  );
});
