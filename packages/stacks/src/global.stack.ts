import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { pealCloudState } from "./eu-config.ts";

const githubOwner = "peal-social";

/**
 * Global GitHub governance stack managing the external Apache-2.0 Fern SDK
 * repositories (`peal-social/peal-typescript-sdk` and `peal-social/peal-python-sdk`)
 * outside the AGPL-3.0-only monorepo, persisted in remote Cloudflare state.
 */
export const globalStackProgram = Effect.gen(function* () {
  const typescriptSdkRepo = yield* GitHub.Repository("PealTypeScriptSdkRepo", {
    autoInit: true,
    description:
      "Official Apache-2.0 TypeScript SDK (@peal-social/sdk) generated with Fern from Peal OpenAPI 3.1.",
    hasIssues: true,
    hasProjects: false,
    hasWiki: false,
    homepage: "https://peal.social/docs/sdk-and-api",
    licenseTemplate: "apache-2.0",
    name: "peal-typescript-sdk",
    owner: githubOwner,
    visibility: "public",
  });

  const pythonSdkRepo = yield* GitHub.Repository("PealPythonSdkRepo", {
    autoInit: true,
    description:
      "Official Apache-2.0 Python SDK (peal-social, sync + AsyncPeal) generated with Fern from Peal OpenAPI 3.1.",
    hasIssues: true,
    hasProjects: false,
    hasWiki: false,
    homepage: "https://peal.social/docs/sdk-and-api",
    licenseTemplate: "apache-2.0",
    name: "peal-python-sdk",
    owner: githubOwner,
    visibility: "public",
  });

  yield* GitHub.BranchProtection("PealTypeScriptSdkMainProtection", {
    branch: typescriptSdkRepo.defaultBranch,
    owner: githubOwner,
    repository: "peal-typescript-sdk",
    requiredPullRequestReviews: {
      dismissStaleReviews: true,
      requiredApprovingReviewCount: 1,
    },
  });

  yield* GitHub.BranchProtection("PealPythonSdkMainProtection", {
    branch: pythonSdkRepo.defaultBranch,
    owner: githubOwner,
    repository: "peal-python-sdk",
    requiredPullRequestReviews: {
      dismissStaleReviews: true,
      requiredApprovingReviewCount: 1,
    },
  });

  return {
    pythonSdkUrl: pythonSdkRepo.htmlUrl,
    typescriptSdkUrl: typescriptSdkRepo.htmlUrl,
  };
});

export const GlobalStack = Alchemy.Stack(
  "PealGlobal",
  {
    providers: GitHub.providers(),
    state: pealCloudState(),
  },
  globalStackProgram,
);

export default GlobalStack;
