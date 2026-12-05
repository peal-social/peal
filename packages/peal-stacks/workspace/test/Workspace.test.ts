import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { readWorkspaceSecrets, type WorkspaceSecrets, workspaceSettings } from "../src/Settings.ts";
import { workspaceStage } from "../src/Stack.ts";
import { workspace } from "../src/Workspace.ts";
import { recordStack } from "./Recording.ts";

const secrets: WorkspaceSecrets = {
  ownerEmail: "owner@example.test",
};

const record = () =>
  recordStack(workspace(workspaceSettings, secrets), {
    stack: "Workspace",
    stage: workspaceStage,
  });

const withConfig = (env: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env));

describe("the Workspace stack", () => {
  it.effect(
    "declares every Peal alias, forwarding to the owner, and labels/filters per alias",
    () =>
      Effect.gen(function* () {
        const { recorded, output } = yield* record();

        assert.deepStrictEqual(output, {
          primaryEmail: "hello@peal.social",
          forwardingStatus: "accepted",
          forwardingEnabled: true,
        });

        const aliases = recorded
          .filter((resource) => resource.type === "GoogleWorkspace.UserAlias")
          .map((resource) => resource.id);
        assert.deepStrictEqual(aliases, [
          "Alias-developers",
          "Alias-maxime",
          "Alias-notifications",
          "Alias-privacy",
          "Alias-sandbox",
          "Alias-security",
        ]);

        const forwarding = recorded.find(
          (resource) => resource.type === "GoogleWorkspace.GmailForwarding",
        );
        assert.deepStrictEqual(forwarding?.props, {
          userId: "hello@peal.social",
          forwardingEmail: "owner@example.test",
          enabled: true,
          disposition: "leaveInInbox",
        });

        const labels = recorded
          .filter((resource) => resource.type === "GoogleWorkspace.GmailLabel")
          .map((resource) => (resource.props as { readonly name: string }).name);
        assert.deepStrictEqual(labels, [
          "Peal",
          "Peal/Hello",
          "Peal/Developers",
          "Peal/Maxime",
          "Peal/Notifications",
          "Peal/Privacy",
          "Peal/Sandbox",
          "Peal/Security",
        ]);

        const filters = recorded.filter(
          (resource) => resource.type === "GoogleWorkspace.GmailFilter",
        );
        assert.strictEqual(filters.length, 8);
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
