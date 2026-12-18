import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { optionalConfigRedacted, pealCloudState } from "./eu-config.ts";

const githubOwner = "peal-social";
const mainRepository = "peal";

/**
 * Global GitHub governance stack persisted in remote Cloudflare state:
 * - External Apache-2.0 Fern SDK repositories (`peal-social/peal-typescript-sdk`
 *   and `peal-social/peal-python-sdk`) outside the AGPL-3.0-only monorepo
 * - Main repository (`peal-social/peal`) branch protection ruleset (`refs/heads/main`),
 *   deployment environments (`site-preview`, `stacks-plan`, `staging`, `production`,
 *   `npm-release`), and least-privilege Cloudflare preview token wiring for ephemeral
 *   PR site previews (`pr-<N>.peal.social`).
 */
export const globalStackProgram = Effect.gen(function* () {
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

  const sitePreviewEnv = yield* GitHub.Environment("PealSitePreviewEnv", {
    name: "site-preview",
    owner: githubOwner,
    repository: mainRepository,
  });

  // Matches `PealSitePreviewEnv`: deploymentBranchPolicy is omitted so same-repo PR
  // branches and `main` can run read-only `alchemy plan` / `alchemy drift` checks
  // (GitHub blocks fork PRs from environment secrets and workflows gate to same-repo PRs).
  const stacksPlanEnv = yield* GitHub.Environment("PealStacksPlanEnv", {
    name: "stacks-plan",
    owner: githubOwner,
    repository: mainRepository,
  });

  const stagingEnv = yield* GitHub.Environment("PealStagingEnv", {
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
      customTagPolicies: ["v*"],
    },
    name: "staging",
    owner: githubOwner,
    repository: mainRepository,
  });

  const productionEnv = yield* GitHub.Environment("PealProductionEnv", {
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
      customTagPolicies: ["v*"],
    },
    name: "production",
    owner: githubOwner,
    preventSelfReview: false,
    repository: mainRepository,
    reviewers: {
      users: ["maximebrmd"],
    },
  });

  const npmReleaseEnv = yield* GitHub.Environment("PealNpmReleaseEnv", {
    deploymentBranchPolicy: {
      customTagPolicies: ["v*"],
    },
    name: "npm-release",
    owner: githubOwner,
    repository: mainRepository,
  });

  // Provision a least-privilege account-owned Cloudflare token for ephemeral PR previews
  // (`pr-<N>.peal.social`) whenever explicit env overrides are not supplied.
  const pealZone =
    Option.isNone(sitePreviewCloudflareApiToken) || Option.isNone(sitePreviewCloudflareAccountId)
      ? Cloudflare.Zone.Zone.lookup({ name: "peal.social" })
      : undefined;

  const managedSitePreviewToken =
    Option.isNone(sitePreviewCloudflareApiToken) && pealZone !== undefined
      ? yield* Cloudflare.ApiToken.AccountApiToken("PealSitePreviewCloudflareToken", {
          name: "peal-site-preview-ci",
          policies: [
            pealZone.accountId.pipe(
              Output.map((accountId) => ({
                effect: "allow" as const,
                permissionGroups: [
                  "Account Settings Read",
                  "Secrets Store Write",
                  "Workers Scripts Write",
                ],
                resources: {
                  [`com.cloudflare.api.account.${accountId}`]: "*",
                },
              })),
            ),
            pealZone.zoneId.pipe(
              Output.map((zoneId) => ({
                effect: "allow" as const,
                permissionGroups: ["DNS Write", "Workers Routes Write", "Zone Read"],
                resources: {
                  [`com.cloudflare.api.account.zone.${zoneId}`]: "*",
                },
              })),
            ),
          ],
        })
      : undefined;

  const resolvedSitePreviewApiToken = Option.isSome(sitePreviewCloudflareApiToken)
    ? sitePreviewCloudflareApiToken.value
    : managedSitePreviewToken?.value;

  const resolvedSitePreviewAccountId = Option.isSome(sitePreviewCloudflareAccountId)
    ? sitePreviewCloudflareAccountId.value
    : pealZone?.accountId.pipe(Output.map(Redacted.make));

  const sitePreviewCloudflareApiTokenSecret =
    resolvedSitePreviewApiToken !== undefined
      ? yield* GitHub.Secret("PealSitePreviewCloudflareApiToken", {
          environment: sitePreviewEnv,
          name: "CLOUDFLARE_API_TOKEN",
          owner: githubOwner,
          repository: mainRepository,
          value: resolvedSitePreviewApiToken,
        })
      : undefined;

  const sitePreviewCloudflareAccountIdSecret =
    resolvedSitePreviewAccountId !== undefined
      ? yield* GitHub.Secret("PealSitePreviewCloudflareAccountId", {
          environment: sitePreviewEnv,
          name: "CLOUDFLARE_ACCOUNT_ID",
          owner: githubOwner,
          repository: mainRepository,
          value: resolvedSitePreviewAccountId,
        })
      : undefined;

  return {
    mainRulesetId: mainRuleset.rulesetId,
    mainRulesetName: mainRuleset.name,
    npmReleaseEnvironmentName: npmReleaseEnv.name,
    npmReleaseEnvironmentUrl: npmReleaseEnv.htmlUrl,
    productionEnvironmentName: productionEnv.name,
    productionEnvironmentUrl: productionEnv.htmlUrl,
    pythonSdkUrl: pythonSdkRepo.htmlUrl,
    sitePreviewCloudflareAccountIdConfigured: sitePreviewCloudflareAccountIdSecret !== undefined,
    sitePreviewCloudflareApiTokenConfigured: sitePreviewCloudflareApiTokenSecret !== undefined,
    sitePreviewCloudflareTokenManaged: managedSitePreviewToken !== undefined,
    sitePreviewEnvironmentName: sitePreviewEnv.name,
    sitePreviewEnvironmentUrl: sitePreviewEnv.htmlUrl,
    stacksPlanEnvironmentName: stacksPlanEnv.name,
    stacksPlanEnvironmentUrl: stacksPlanEnv.htmlUrl,
    stagingEnvironmentName: stagingEnv.name,
    stagingEnvironmentUrl: stagingEnv.htmlUrl,
    typescriptSdkUrl: typescriptSdkRepo.htmlUrl,
  };
});

export const GlobalStack = Alchemy.Stack(
  "PealGlobal",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: pealCloudState(),
  },
  globalStackProgram,
);

export default GlobalStack;
