import * as GitHub from "@alchemy.run/github";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Drift from "alchemy/Drift";
import { State } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { GlobalStack, globalStackProgram } from "../src/global.stack.ts";
import { makeTestHarness, readProp } from "./support/harness.ts";

const logicalId = "PealPythonSdkRepo";
const deployment = { name: GlobalStack.stackName, stage: "prod" };

/** Only used to create the repository, so nobody can change them afterwards. */
const creationProps = ["autoInit", "licenseTemplate", "name", "owner"];

/** The repository as GitHub returns it, with the settings that the stack declares. */
const declaredRepository = (resources: Record<string, Alchemy.ResourceLike>) => {
  const declared = (key: string) => readProp(resources, { key, logicalId });

  return {
    archived: false,
    clone_url: "https://github.example/peal-social/peal-python-sdk.git",
    created_at: "2026-12-19T10:00:00Z",
    default_branch: "main",
    description: declared("description"),
    full_name: "peal-social/peal-python-sdk",
    git_url: "git://github.example/peal-social/peal-python-sdk.git",
    has_issues: declared("hasIssues"),
    has_projects: declared("hasProjects"),
    has_wiki: declared("hasWiki"),
    homepage: declared("homepage"),
    html_url: "https://github.example/peal-social/peal-python-sdk",
    id: 1,
    name: "peal-python-sdk",
    node_id: "R_synthetic",
    ssh_url: "git@github.example:peal-social/peal-python-sdk.git",
    topics: declared("topics"),
    updated_at: "2026-12-28T10:00:00Z",
    visibility: declared("visibility"),
  };
};

type GitHubAnswer = Partial<ReturnType<typeof declaredRepository>> & { readonly message?: string };

/** Each setting that the stack declares, and what GitHub answers once someone changed it by hand. */
const changedByHand = {
  archived: { archived: true },
  description: { description: "Changed by hand" },
  hasIssues: { has_issues: false },
  hasProjects: { has_projects: true },
  hasWiki: { has_wiki: true },
  homepage: { homepage: null },
  topics: { topics: [] },
  visibility: { visibility: "private" },
};

const decodeChangedSettings = Schema.decodeUnknownEffect(
  Schema.Struct({ changedSettings: Schema.Record(Schema.String, Schema.Json) }),
);

/**
 * Deploys the SDK repository through GlobalStack's own providers, then runs the drift check. GitHub
 * moves `updated_at` once more when it takes the topics, after the answer that the provider saves.
 */
const makeDeployedRepository = Effect.gen(function* () {
  const requests: string[] = [];
  let respond = () => Response.json({}, { status: 500 });

  const fakeGitHub = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const { pathname } = new URL(request.url);
        requests.push(`${request.method} ${pathname}`);

        return HttpClientResponse.fromWeb(
          request,
          pathname.endsWith("/topics") ? Response.json({ names: [] }) : respond(),
        );
      }),
    ),
  );

  const compiled = yield* Alchemy.Stack(
    GlobalStack.stackName,
    { providers: GlobalStack.providers, state: Alchemy.inMemoryState() },
    globalStackProgram,
  ).pipe(
    Effect.provide(
      Layer.provideMerge(
        fakeGitHub,
        makeTestHarness(deployment.stage, { GITHUB_ACCESS_TOKEN: "synthetic-github-token" }),
      ),
    ),
  );
  const live = declaredRepository(compiled.resources);
  const props: unknown = compiled.resources[logicalId]?.Props;

  if (!Predicate.isObject(props)) {
    return yield* Effect.die(`GlobalStack declares no ${logicalId}`);
  }

  const detect = (body: GitHubAnswer, status = 200) =>
    Effect.gen(function* () {
      respond = () => Response.json(body, { status });
      const { resources } = yield* Drift.detect(deployment);

      return resources[logicalId];
    }).pipe(Effect.provide(compiled.services));

  yield* Effect.gen(function* () {
    const state = yield* yield* State;
    yield* state.set({
      fqn: logicalId,
      stack: deployment.name,
      stage: deployment.stage,
      value: {
        attr: { repoId: live.id },
        bindings: [],
        downstream: [],
        fqn: logicalId,
        instanceId: "inst_synthetic",
        kind: "resource",
        logicalId,
        namespace: undefined,
        props,
        providerVersion: 0,
        resourceType: GitHub.Repository.Type,
        status: "created",
      },
    });
    respond = () => Response.json(live);
    yield* Drift.repair(deployment);
  }).pipe(Effect.provide(compiled.services));

  return {
    declaredProps: Object.keys(props),
    detect,
    live: { ...live, updated_at: "2026-12-28T10:00:02Z" },
    requests,
  };
});

describe("SDK repository drift", () => {
  it.effect("is clean after a deploy that sets the topics, and after a star", () =>
    Effect.gen(function* () {
      const { detect, live, requests } = yield* makeDeployedRepository;

      const afterDeploy = yield* detect(live);
      const afterStar = yield* detect({ ...live, updated_at: "2026-12-30T09:05:05Z" });

      assert.include(requests, "PUT /repos/peal-social/peal-python-sdk/topics");
      assert.equal(afterDeploy?.action, "unchanged");
      assert.equal(afterStar?.action, "unchanged");
    }).pipe(Effect.scoped),
  );

  it.effect("names each declared setting that someone changed by hand", () =>
    Effect.gen(function* () {
      const { declaredProps, detect, live } = yield* makeDeployedRepository;

      for (const [setting, change] of Object.entries(changedByHand)) {
        const result = yield* detect({ ...live, ...change });

        assert.equal(result?.action, "drifted", setting);
        const { changedSettings } = yield* decodeChangedSettings(result?.attr);
        assert.deepStrictEqual(Object.keys(changedSettings), [setting]);
      }

      assert.includeMembers(
        [...creationProps, ...Object.keys(changedByHand)],
        declaredProps,
        "the drift check must cover every setting that the stack declares",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("still reports a rename and a deletion", () =>
    Effect.gen(function* () {
      const { detect, live } = yield* makeDeployedRepository;

      const afterRename = yield* detect({ ...live, full_name: "peal-social/renamed" });
      const afterDeletion = yield* detect({ message: "Not Found" }, 404);

      assert.equal(afterRename?.action, "drifted");
      assert.equal(afterDeletion?.action, "missing");
    }).pipe(Effect.scoped),
  );
});
