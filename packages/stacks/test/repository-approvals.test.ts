import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { globalStackProgram } from "../src/global.stack.ts";
import { makeTestHarness, readProp, upstreamResourceIds } from "./support/harness.ts";

const compileGlobalStack = Alchemy.Stack(
  "PealGlobal",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: Alchemy.inMemoryState(),
  },
  globalStackProgram,
).pipe(Effect.provide(makeTestHarness("prod", {})), Effect.scoped);

const OWNER_REVIEW = { users: ["maximebrmd"] };

const MAIN_AND_RELEASE_TAGS = { customBranchPolicies: ["main"], customTagPolicies: ["v*"] };

describe("GitHub approvals", () => {
  it.live(
    "gives Cloudflare credentials only to owner-approved environments or ones closed to pull requests",
    () =>
      Effect.gen(function* () {
        const { resources } = yield* compileGlobalStack;
        const environmentsWithCredentials = new Set<string>();

        for (const [logicalId, resource] of Object.entries(resources)) {
          if (
            resource.Type !== "GitHub.Secret" ||
            readProp(resources, { key: "name", logicalId }) !== "CLOUDFLARE_API_TOKEN"
          ) {
            continue;
          }

          const environmentIds = upstreamResourceIds(
            readProp(resources, { key: "environment", logicalId }),
          );
          assert.equal(environmentIds.length, 1, `${logicalId} must name an environment`);

          for (const environmentId of environmentIds) {
            environmentsWithCredentials.add(environmentId);
          }
        }

        assert.isAbove(environmentsWithCredentials.size, 0);
        const unapproved: string[] = [];

        for (const environmentId of environmentsWithCredentials) {
          const reviewers = readProp(resources, { key: "reviewers", logicalId: environmentId });

          if (reviewers === undefined) {
            unapproved.push(environmentId);
          } else {
            assert.deepEqual(reviewers, OWNER_REVIEW);
          }
        }

        // A deployment asks once, before production, and drift checks run unattended. A pull request
        // branch can enter none of these.
        const branchesAndTags = {
          PealDeployPlanEnv: MAIN_AND_RELEASE_TAGS,
          PealStacksDriftEnv: { customBranchPolicies: ["main"] },
          PealStagingEnv: MAIN_AND_RELEASE_TAGS,
        };

        assert.deepEqual(unapproved.toSorted(), Object.keys(branchesAndTags));

        for (const [logicalId, policy] of Object.entries(branchesAndTags)) {
          assert.deepEqual(
            readProp(resources, { key: "deploymentBranchPolicy", logicalId }),
            policy,
            `${logicalId} skips the approval, so it must stay closed to pull request branches`,
          );
        }
      }),
  );

  it.live("takes a change to main only through the merge queue, once ci passed", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;

      assert.equal(
        readProp(resources, { key: "enforcement", logicalId: "PealMainRuleset" }),
        "active",
      );
      assert.deepEqual(
        readProp(resources, { key: "requiredStatusChecks", logicalId: "PealMainRuleset" }),
        {
          checks: [{ context: "ci", integrationId: 15368 }],
          strictRequiredStatusChecksPolicy: false,
        },
      );
      assert.isDefined(readProp(resources, { key: "mergeQueue", logicalId: "PealMainRuleset" }));
      // 5 is GitHub's admin repository role. It can only skip the checks of a pull request.
      assert.deepEqual(readProp(resources, { key: "bypassActors", logicalId: "PealMainRuleset" }), [
        { actorId: 5, actorType: "RepositoryRole", bypassMode: "pull_request" },
      ]);
    }),
  );

  it.live("keeps the publishing tokens to main and release tags", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      assert.equal(readProp(resources, { key: "name", logicalId: "PealPublishEnv" }), "publish");
      assert.deepEqual(
        readProp(resources, { key: "deploymentBranchPolicy", logicalId: "PealPublishEnv" }),
        {
          customBranchPolicies: ["main"],
          customTagPolicies: ["v*"],
        },
      );
    }),
  );

  it.live("asks the owner to approve npm releases", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      assert.deepEqual(
        readProp(resources, { key: "reviewers", logicalId: "PealNpmReleaseEnv" }),
        OWNER_REVIEW,
      );
    }),
  );

  it.live("lets only repository admins create, move or delete release tags", () =>
    Effect.gen(function* () {
      const { resources } = yield* compileGlobalStack;
      const tagRulesets = Object.keys(resources).filter(
        (id) =>
          resources[id]?.Type === "GitHub.Ruleset" &&
          readProp(resources, { key: "target", logicalId: id }) === "tag",
      );
      assert.equal(tagRulesets.length, 1);
      const [ruleset = ""] = tagRulesets;

      assert.equal(readProp(resources, { key: "repository", logicalId: ruleset }), "peal");
      assert.equal(readProp(resources, { key: "enforcement", logicalId: ruleset }), "active");
      assert.deepEqual(readProp(resources, { key: "conditions", logicalId: ruleset }), {
        include: ["refs/tags/v*", "refs/tags/v*/**/*"],
      });
      assert.deepEqual(
        ["creation", "update", "deletion"].map((rule) =>
          readProp(resources, { key: rule, logicalId: ruleset }),
        ),
        [true, true, true],
      );
      // 5 is GitHub's admin repository role.
      assert.deepEqual(readProp(resources, { key: "bypassActors", logicalId: ruleset }), [
        { actorId: 5, actorType: "RepositoryRole", bypassMode: "always" },
      ]);
    }),
  );
});
