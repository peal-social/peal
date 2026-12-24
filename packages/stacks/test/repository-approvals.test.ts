import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { globalStackProgram } from "../src/global.stack.ts";
import { makeTestHarness, readProp } from "./support/harness.ts";

const compileGlobalStack = Alchemy.Stack(
  "PealGlobal",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: Alchemy.inMemoryState(),
  },
  globalStackProgram,
).pipe(Effect.provide(makeTestHarness("prod", {})), Effect.scoped);

const OWNER_REVIEW = { users: ["maximebrmd"] };

describe("GitHub approvals", () => {
  it.live("gives Cloudflare credentials only to owner-approved or main-only environments", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      const environmentsWithCredentials = new Set<string>();

      for (const [logicalId, resource] of Object.entries(resources)) {
        if (
          resource.Type !== "GitHub.Secret" ||
          readProp(resources, logicalId, "name") !== "CLOUDFLARE_API_TOKEN"
        ) {
          continue;
        }

        const environment = readProp(resources, logicalId, "environment");
        assert.isTrue(Predicate.isObject(environment), `${logicalId} must name an environment`);

        if (Predicate.isObject(environment)) {
          environmentsWithCredentials.add(String(environment["LogicalId"]));
        }
      }

      assert.isAbove(environmentsWithCredentials.size, 0);
      const mainOnly: string[] = [];

      for (const environmentId of environmentsWithCredentials) {
        const reviewers = readProp(resources, environmentId, "reviewers");

        if (reviewers === undefined) {
          assert.deepEqual(
            readProp(resources, environmentId, "deploymentBranchPolicy"),
            { customBranchPolicies: ["main"] },
            `${environmentId} needs the owner's approval or must be limited to main`,
          );
          mainOnly.push(environmentId);
        } else {
          assert.deepEqual(reviewers, OWNER_REVIEW);
        }
      }

      // Scheduled drift checks run unattended, so they are the only exception.
      assert.deepEqual(mainOnly, ["PealStacksDriftEnv"]);
    }),
  );

  it.live("takes a change to main only through the merge queue, once ci passed", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;

      assert.equal(readProp(resources, "PealMainRuleset", "enforcement"), "active");
      assert.deepEqual(readProp(resources, "PealMainRuleset", "requiredStatusChecks"), {
        checks: [{ context: "ci", integrationId: 15368 }],
        strictRequiredStatusChecksPolicy: false,
      });
      assert.isDefined(readProp(resources, "PealMainRuleset", "mergeQueue"));
      // 5 is GitHub's admin repository role. It can only skip the checks of a pull request.
      assert.deepEqual(readProp(resources, "PealMainRuleset", "bypassActors"), [
        { actorId: 5, actorType: "RepositoryRole", bypassMode: "pull_request" },
      ]);
    }),
  );

  it.live("keeps the publishing tokens to main and release tags", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      assert.equal(readProp(resources, "PealPublishEnv", "name"), "publish");
      assert.deepEqual(readProp(resources, "PealPublishEnv", "deploymentBranchPolicy"), {
        customBranchPolicies: ["main"],
        customTagPolicies: ["v*"],
      });
    }),
  );

  it.live("asks the owner to approve npm releases", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      assert.deepEqual(readProp(resources, "PealNpmReleaseEnv", "reviewers"), OWNER_REVIEW);
    }),
  );

  it.live("lets only repository admins create, move or delete release tags", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      const tagRulesets = Object.keys(resources).filter(
        (id) =>
          resources[id]?.Type === "GitHub.Ruleset" && readProp(resources, id, "target") === "tag",
      );
      assert.equal(tagRulesets.length, 1);
      const [ruleset = ""] = tagRulesets;

      assert.equal(readProp(resources, ruleset, "repository"), "peal");
      assert.equal(readProp(resources, ruleset, "enforcement"), "active");
      assert.deepEqual(readProp(resources, ruleset, "conditions"), {
        include: ["refs/tags/v*", "refs/tags/v*/**/*"],
      });
      assert.deepEqual(
        ["creation", "update", "deletion"].map((rule) => readProp(resources, ruleset, rule)),
        [true, true, true],
      );
      // 5 is GitHub's admin repository role.
      assert.deepEqual(readProp(resources, ruleset, "bypassActors"), [
        { actorId: 5, actorType: "RepositoryRole", bypassMode: "always" },
      ]);
    }),
  );
});
