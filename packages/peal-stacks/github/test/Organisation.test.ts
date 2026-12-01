import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { organisation } from "../src/Organisation.ts";
import { type GitHubSettings, gitHubSettings } from "../src/Settings.ts";
import { gitHubStage } from "../src/Stack.ts";
import { type Recorded, recordStack } from "./Recording.ts";

const record = (settings: GitHubSettings = gitHubSettings) =>
  recordStack(organisation(settings), { stack: "GitHub", stage: gitHubStage });

const byId = (recorded: ReadonlyArray<Recorded>, id: string) =>
  recorded.find((resource) => resource.id === id);

describe("the GitHub stack", () => {
  it.effect("makes the tap, its rule and the release's variable, nothing else", () =>
    Effect.gen(function* () {
      const { recorded, output } = yield* record();

      assert.deepStrictEqual(
        recorded.map(({ type, id }) => `${type} ${id}`).toSorted(),
        [
          "GitHub.Environment Release",
          "GitHub.Repository HomebrewTap",
          "GitHub.Ruleset HomebrewTapMain",
          "GitHub.Variable CliNpm",
        ]
      );
      assert.deepStrictEqual(output, {
        tapUrl: "https://github.test/peal-social/homebrew-tap",
      });
    })
  );

  it.effect("names the tap as Homebrew reads it, public, and protects it", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      const tap = byId(recorded, "HomebrewTap");

      assert.strictEqual(tap?.removalPolicy, "protect");
      assert.deepInclude(tap?.props, {
        owner: "peal-social",
        name: "homebrew-tap",
        visibility: "public",
        hasIssues: false,
        homepage: "https://docs.peal.social/developers/cli",
      });
    })
  );

  it.effect("keeps main's history and lets the Update workflow push", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      const rule = byId(recorded, "HomebrewTapMain");

      // The repository's name comes from the tap, so the rule follows it.
      assert.deepInclude(rule?.props, {
        owner: "peal-social",
        repository: "homebrew-tap",
        target: "branch",
        conditions: { include: ["refs/heads/main"], exclude: [] },
        deletion: true,
        nonFastForward: true,
      });
      // No pull request, status check or bypass list: a rule that asked for
      // one would refuse the workflow's push.
      const props = rule?.props as Readonly<Record<string, unknown>>;
      assert.isUndefined(props["pullRequest"]);
      assert.isUndefined(props["requiredStatusChecks"]);
      assert.isUndefined(props["update"]);
    })
  );

  it.effect("lets only main release, after its reviewer approves", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      const release = byId(recorded, "Release");

      assert.deepInclude(release?.props, {
        owner: "peal-social",
        repository: "peal",
        name: "release",
        reviewers: { users: ["maximebrmd"] },
        deploymentBranchPolicy: { customBranchPolicies: ["main"] },
      });
    })
  );

  it.effect("publishes the command line to npm, @peal-social/cli having its trusted publisher", () =>
    Effect.gen(function* () {
      const on = byId((yield* record()).recorded, "CliNpm");
      const off = byId(
        (yield* record({ ...gitHubSettings, cliNpm: "off" })).recorded,
        "CliNpm"
      );

      assert.deepInclude(on?.props, {
        owner: "peal-social",
        repository: "peal",
        name: "CLI_NPM",
        value: "on",
      });
      assert.deepInclude(off?.props, { value: "off" });
    })
  );
});
