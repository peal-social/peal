import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { readWorkspaceSecrets, type WorkspaceSecrets, workspaceSettings } from "../src/Settings.ts";
import { workspaceStage } from "../src/Stack.ts";
import { workspace } from "../src/Workspace.ts";
import { recordStack } from "./Recording.ts";

const withConfig = (env: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env));

describe("the Workspace stack", () => {
  it.effect("forwards hello@ to the owner's address, and to no one else", () =>
    Effect.gen(function* () {
      const secrets: WorkspaceSecrets = { ownerEmail: "owner@example.test" };
      const { recorded } = yield* recordStack(workspace(workspaceSettings, secrets), {
        stack: "Workspace",
        stage: workspaceStage,
      });

      assert.deepStrictEqual(
        recorded
          .filter((resource) => resource.type === "GoogleWorkspace.GmailForwarding")
          .map((resource) => resource.props),
        [
          {
            userId: "hello@peal.social",
            forwardingEmail: "owner@example.test",
            enabled: true,
            disposition: "leaveInInbox",
          },
        ],
      );
    }),
  );

  it.effect("labels and filters reserved addresses without creating a UserAlias for them", () =>
    Effect.gen(function* () {
      const secrets: WorkspaceSecrets = { ownerEmail: "owner@example.test" };
      const { recorded } = yield* recordStack(workspace(workspaceSettings, secrets), {
        stack: "Workspace",
        stage: workspaceStage,
      });

      const aliasIds = recorded
        .filter((resource) => resource.type === "GoogleWorkspace.UserAlias")
        .map((resource) => resource.id);
      const labelIds = recorded
        .filter((resource) => resource.type === "GoogleWorkspace.GmailLabel")
        .map((resource) => resource.id);
      const filterIds = recorded
        .filter((resource) => resource.type === "GoogleWorkspace.GmailFilter")
        .map((resource) => resource.id);

      assert.notInclude(aliasIds, "Alias-abuse");
      assert.notInclude(aliasIds, "Alias-maxime");
      assert.include(aliasIds, "Alias-billing");
      assert.include(aliasIds, "Alias-review");
      assert.include(aliasIds, "Alias-support");
      assert.include(labelIds, "Label-review");
      assert.include(filterIds, "Filter-review");
      assert.include(labelIds, "Label-abuse");
      assert.include(filterIds, "Filter-abuse");
      assert.include(labelIds, "Label-maxime");
      assert.include(filterIds, "Filter-maxime");
    }),
  );
});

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
