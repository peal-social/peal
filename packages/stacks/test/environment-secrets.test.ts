import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Plan from "alchemy/Plan";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { globalStackProgram } from "../src/global.stack.ts";
import { makeTestHarness, readProp } from "./support/harness.ts";

const REPOSITORY = { owner: "peal-social", repository: "peal" };

const DEPLOYED_ENVIRONMENT = {
  environmentId: 1,
  htmlUrl: "https://github.example/environments/1",
  name: "staging",
  nodeId: "environment-node",
};

const deployed = (logicalId: string, resourceType: string) => ({
  bindings: [],
  fqn: logicalId,
  instanceId: logicalId.padEnd(32, "0"),
  logicalId,
  namespace: undefined,
  providerVersion: 0,
  resourceType,
  status: "created" as const,
});

/** An environment that gains a reviewer while its secret is already deployed. */
const ChangedEnvironment = Alchemy.Stack(
  "ChangedEnvironment",
  {
    providers: GitHub.providers(),
    state: Alchemy.inMemoryState({
      ChangedEnvironment: {
        prod: {
          Environment: {
            ...deployed("Environment", "GitHub.Environment"),
            attr: DEPLOYED_ENVIRONMENT,
            downstream: ["Token"],
            props: { ...REPOSITORY, name: "staging" },
          },
          Token: {
            ...deployed("Token", "GitHub.Secret"),
            attr: { updatedAt: "2026-12-19T10:00:00Z" },
            downstream: [],
            props: {
              ...REPOSITORY,
              environment: DEPLOYED_ENVIRONMENT,
              name: "TOKEN",
              value: Redacted.make("synthetic"),
            },
          },
        },
      },
    }),
  },
  Effect.gen(function* () {
    const environment = yield* GitHub.Environment("Environment", {
      ...REPOSITORY,
      name: "staging",
      reviewers: { users: ["maximebrmd"] },
    });

    yield* GitHub.Secret("Token", {
      ...REPOSITORY,
      environment: environment.name,
      name: "TOKEN",
      value: Redacted.make("synthetic"),
    });

    return {};
  }),
);

describe("secrets of GitHub environments", () => {
  // Replacing a secret deletes it: the old and the new one share their name.
  it.live("keeps a secret when its environment changes", () =>
    Effect.gen(function* () {
      const stack = yield* ChangedEnvironment;
      const plan = yield* Plan.make(stack).pipe(Effect.provide(stack.services));

      assert.equal(plan.resources["Environment"]?.action, "update");
      assert.equal(plan.resources["Token"]?.action, "update");
    }).pipe(Effect.provide(makeTestHarness("prod", { GITHUB_TOKEN: "synthetic" })), Effect.scoped),
  );

  it.live("gives every secret the name of its environment, never the environment itself", () =>
    Effect.gen(function* () {
      const { resources } = yield* Alchemy.Stack(
        "PealGlobal",
        {
          providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
          state: Alchemy.inMemoryState(),
        },
        globalStackProgram,
      );
      const secrets = Object.keys(resources).filter(
        (id) => resources[id]?.Type === "GitHub.Secret",
      );
      assert.isAbove(secrets.length, 0);

      for (const id of secrets) {
        const environment = readProp(resources, { key: "environment", logicalId: id });
        assert.isTrue(Output.isPropExpr(environment), `${id} must read one output`);
        assert.isTrue(
          Output.isPropExpr(environment) && environment.identifier === "name",
          `${id} must be given its environment's name`,
        );
      }
    }).pipe(Effect.provide(makeTestHarness("prod", {})), Effect.scoped),
  );
});
