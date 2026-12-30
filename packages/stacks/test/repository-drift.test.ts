import * as GitHub from "@alchemy.run/github";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { wrapGitHubRepositoryProvider } from "../src/global.stack.ts";

type Attributes = GitHub.Repository["Attributes"];

const saved: Attributes = {
  cloneUrl: "https://github.example/peal-social/peal-python-sdk.git",
  createdAt: "2026-12-19T10:00:00Z",
  defaultBranch: "main",
  fullName: "peal-social/peal-python-sdk",
  gitUrl: "git://github.example/peal-social/peal-python-sdk.git",
  htmlUrl: "https://github.example/peal-social/peal-python-sdk",
  nodeId: "R_synthetic",
  repoId: 1,
  sshUrl: "git@github.example:peal-social/peal-python-sdk.git",
  updatedAt: "2026-12-28T10:00:00Z",
};

/** What the drift check compares with the saved state, when GitHub answers `live`. */
const readBack = (live: Attributes | undefined) =>
  Effect.gen(function* () {
    const upstream = yield* GitHub.Repository.Provider;
    const provider = wrapGitHubRepositoryProvider({
      ...upstream,
      read: () => Effect.succeed(live),
    });

    return yield* (
      provider.read?.({
        fqn: "PealPythonSdkRepo",
        id: "PealPythonSdkRepo",
        instanceId: "inst_synthetic",
        olds: { name: "peal-python-sdk", owner: "peal-social" },
        output: saved,
      }) ?? Effect.die("read is gone")
    );
  }).pipe(
    Effect.provide(
      GitHub.RepositoryProvider().pipe(
        Layer.provideMerge(Layer.merge(GitHub.fromToken("synthetic"), FetchHttpClient.layer)),
      ),
    ),
  );

describe("SDK repository drift", () => {
  it.effect("ignores a newer timestamp, and still reports a rename or a deletion", () =>
    Effect.gen(function* () {
      const touched = { ...saved, updatedAt: "2026-12-30T09:12:02Z" };

      const afterTouch = yield* readBack(touched);
      const afterRename = yield* readBack({ ...touched, fullName: "peal-social/renamed" });
      const afterDeletion = yield* readBack(undefined);

      assert.deepStrictEqual(afterTouch, saved);
      assert.deepStrictEqual(afterRename, { ...saved, fullName: "peal-social/renamed" });
      assert.isUndefined(afterDeletion);
    }),
  );
});
