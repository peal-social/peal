import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { optionalConfigRedacted, pealCloudState } from "./eu-config.ts";

const githubOwner = "peal-social";
const mainRepository = "peal";

const driftGateModeConfig = Config.Literals(["advisory", "enforce"], "PEAL_DRIFT_GATE_MODE").pipe(
  Config.withDefault("advisory"),
);

/**
 * Global GitHub governance stack persisted in remote Cloudflare state:
 * - External Apache-2.0 Fern SDK repositories (`peal-social/peal-typescript-sdk`
 *   and `peal-social/peal-python-sdk`) outside the AGPL-3.0-only monorepo
 * - Main repository (`peal-social/peal`) branch protection ruleset (`refs/heads/main`),
 *   `ci-drift` and `site-preview` deployment environments, `DRIFT_GATE_MODE` variable,
 *   and optional environment-scoped secrets provisioned when configured.
 */
export const globalStackProgram = Effect.gen(function* () {
  const driftGateMode = yield* driftGateModeConfig;
  const driftAgentToken = yield* optionalConfigRedacted("CLAUDE_CODE_OAUTH_TOKEN");
  const sitePreviewCloudflareApiToken = yield* optionalConfigRedacted("CLOUDFLARE_API_TOKEN");
  const sitePreviewCloudflareAccountId = yield* optionalConfigRedacted("CLOUDFLARE_ACCOUNT_ID");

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

  const mainRuleset = yield* GitHub.Ruleset("PealMainRuleset", {
    bypassActors: [
      {
        actorId: 5,
        actorType: "RepositoryRole",
        bypassMode: "pull_request",
      },
    ],
    conditions: {
      include: ["~DEFAULT_BRANCH"],
    },
    enforcement: "active",
    mergeQueue: {
      checkResponseTimeoutMinutes: 60,
      groupingStrategy: "ALLGREEN",
      maxEntriesToBuild: 5,
      maxEntriesToMerge: 5,
      mergeMethod: "SQUASH",
      minEntriesToMerge: 1,
      minEntriesToMergeWaitMinutes: 0,
    },
    name: "main: CI must pass",
    owner: githubOwner,
    repository: mainRepository,
    requiredStatusChecks: {
      checks: [{ context: "ci", integrationId: 15368 }],
      strictRequiredStatusChecksPolicy: false,
    },
    target: "branch",
  }).pipe(adopt(true));

  const ciDriftEnv = yield* GitHub.Environment("PealCiDriftEnv", {
    name: "ci-drift",
    owner: githubOwner,
    repository: mainRepository,
  });

  const driftGateModeVar = yield* GitHub.Variable("PealDriftGateMode", {
    name: "DRIFT_GATE_MODE",
    owner: githubOwner,
    repository: mainRepository,
    value: driftGateMode,
  });

  const driftAgentTokenSecret = Option.isSome(driftAgentToken)
    ? yield* GitHub.Secret("PealDriftAgentToken", {
        environment: ciDriftEnv,
        name: "CLAUDE_CODE_OAUTH_TOKEN",
        owner: githubOwner,
        repository: mainRepository,
        value: driftAgentToken.value,
      })
    : undefined;

  const sitePreviewEnv = yield* GitHub.Environment("PealSitePreviewEnv", {
    name: "site-preview",
    owner: githubOwner,
    repository: mainRepository,
  });

  const sitePreviewCloudflareApiTokenSecret = Option.isSome(sitePreviewCloudflareApiToken)
    ? yield* GitHub.Secret("PealSitePreviewCloudflareApiToken", {
        environment: sitePreviewEnv,
        name: "CLOUDFLARE_API_TOKEN",
        owner: githubOwner,
        repository: mainRepository,
        value: sitePreviewCloudflareApiToken.value,
      })
    : undefined;

  const sitePreviewCloudflareAccountIdSecret = Option.isSome(sitePreviewCloudflareAccountId)
    ? yield* GitHub.Secret("PealSitePreviewCloudflareAccountId", {
        environment: sitePreviewEnv,
        name: "CLOUDFLARE_ACCOUNT_ID",
        owner: githubOwner,
        repository: mainRepository,
        value: sitePreviewCloudflareAccountId.value,
      })
    : undefined;

  return {
    ciDriftEnvironmentName: ciDriftEnv.name,
    ciDriftEnvironmentUrl: ciDriftEnv.htmlUrl,
    driftAgentTokenConfigured: driftAgentTokenSecret !== undefined,
    driftGateMode,
    driftGateModeUpdatedAt: driftGateModeVar.updatedAt,
    mainRulesetId: mainRuleset.rulesetId,
    mainRulesetName: mainRuleset.name,
    pythonSdkUrl: pythonSdkRepo.htmlUrl,
    sitePreviewCloudflareAccountIdConfigured: sitePreviewCloudflareAccountIdSecret !== undefined,
    sitePreviewCloudflareApiTokenConfigured: sitePreviewCloudflareApiTokenSecret !== undefined,
    sitePreviewEnvironmentName: sitePreviewEnv.name,
    sitePreviewEnvironmentUrl: sitePreviewEnv.htmlUrl,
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
