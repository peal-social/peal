import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { pealCloudState } from "./eu-config.ts";

const githubOwner = "peal-social";
const mainRepository = "peal";

/**
 * The owner approves every job that enters one of these environments. The owner also opens
 * most pull requests, so self-review stays allowed.
 */
const ownerApproval = {
  preventSelfReview: false,
  reviewers: { users: ["maximebrmd"] },
} satisfies Pick<GitHub.EnvironmentProps, "preventSelfReview" | "reviewers">;

/**
 * Global GitHub governance stack persisted in remote Cloudflare state:
 * - External Apache-2.0 Fern SDK repositories (`peal-social/peal-typescript-sdk`
 *   and `peal-social/peal-python-sdk`) outside the AGPL-3.0-only monorepo
 * - Main repository (`peal-social/peal`) branch protection ruleset (`refs/heads/main`),
 *   deployment environments (`site-preview`, `stacks-plan`, `stacks-drift`, `staging`,
 *   `production`, `npm-release`, `publish`), and least-privilege account-owned Cloudflare API tokens
 *   wired into `site-preview`, `stacks-plan`, `stacks-drift`, `staging`, and `production`.
 * - Release tag ruleset (`refs/tags/v*`): only repository admins create, move, or delete them.
 *
 * Every token below reaches the account that also holds production Workers and the shared Alchemy
 * state, so each environment waits for the owner's approval. `stacks-drift` runs on a schedule and
 * is limited to `main` instead, which only takes changes that passed `ci` and the merge queue.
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
    // No review is required: the owner opens most pull requests and can't approve their own, and
    // the admin bypass would skip `ci` and the merge queue as well.
    repository: mainRepository,
    requiredStatusChecks: {
      checks: [{ context: "ci", integrationId: 15368 }],
      strictRequiredStatusChecksPolicy: false,
    },
    target: "branch",
  }).pipe(adopt(true));

  // Releases, `:latest` images, and staging deploys all start from a `v*` tag.
  yield* GitHub.Ruleset("PealReleaseTagRuleset", {
    bypassActors: [
      {
        actorId: 5,
        actorType: "RepositoryRole",
        bypassMode: "always",
      },
    ],
    conditions: {
      include: ["refs/tags/v*", "refs/tags/v*/**/*"],
    },
    creation: true,
    deletion: true,
    enforcement: "active",
    name: "release tags: admins only",
    owner: githubOwner,
    repository: mainRepository,
    target: "tag",
    update: true,
  });

  const sitePreviewEnv = yield* GitHub.Environment("PealSitePreviewEnv", {
    ...ownerApproval,
    name: "site-preview",
    owner: githubOwner,
    repository: mainRepository,
  });

  // Matches `PealSitePreviewEnv`: deploymentBranchPolicy is omitted so same-repo PR
  // branches and `main` can run read-only `alchemy plan` checks once the owner approves
  // (GitHub blocks fork PRs from environment secrets and workflows gate to same-repo PRs).
  const stacksPlanEnv = yield* GitHub.Environment("PealStacksPlanEnv", {
    ...ownerApproval,
    name: "stacks-plan",
    owner: githubOwner,
    repository: mainRepository,
  });

  // Dedicated `main`-only environment for daily scheduled `alchemy drift` runs so
  // PR-accessible `stacks-plan` stays separated from drift-check credentials.
  const stacksDriftEnv = yield* GitHub.Environment("PealStacksDriftEnv", {
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
    },
    name: "stacks-drift",
    owner: githubOwner,
    repository: mainRepository,
  });

  const stagingEnv = yield* GitHub.Environment("PealStagingEnv", {
    ...ownerApproval,
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
      customTagPolicies: ["v*"],
    },
    name: "staging",
    owner: githubOwner,
    repository: mainRepository,
  });

  const productionEnv = yield* GitHub.Environment("PealProductionEnv", {
    ...ownerApproval,
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
      customTagPolicies: ["v*"],
    },
    name: "production",
    owner: githubOwner,
    repository: mainRepository,
  });

  const npmReleaseEnv = yield* GitHub.Environment("PealNpmReleaseEnv", {
    ...ownerApproval,
    deploymentBranchPolicy: {
      customTagPolicies: ["v*"],
    },
    name: "npm-release",
    owner: githubOwner,
    repository: mainRepository,
  });

  // Holds the tokens that write to GHCR and Fern, so that a workflow on another branch cannot
  // publish. The owner creates both tokens, because GitHub and Fern have no API for them.
  const publishEnv = yield* GitHub.Environment("PealPublishEnv", {
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
      customTagPolicies: ["v*"],
    },
    name: "publish",
    owner: githubOwner,
    repository: mainRepository,
  });

  // Always provision dedicated account-owned least-privilege Cloudflare API tokens
  // rather than mirroring caller env vars, so running `alchemy plan` / `alchemy drift`
  // on `PealGlobal` inside CI (where `CLOUDFLARE_API_TOKEN` is set for provider auth)
  // reconciles cleanly with zero false drift.
  const pealZone = Cloudflare.Zone.Zone.lookup({ name: "peal.social" });
  const pealAccountIdSecret = pealZone.accountId.pipe(Output.map(Redacted.make));

  const provisionCloudflareEnvironmentToken = (config: {
    readonly accountIdSecretLogicalId: string;
    readonly accountPermissionGroups: Cloudflare.ApiToken.PermissionGroupRef[];
    readonly apiTokenSecretLogicalId: string;
    readonly environment: GitHub.Environment;
    readonly tokenLogicalId: string;
    readonly tokenName: string;
    readonly zonePermissionGroups: Cloudflare.ApiToken.PermissionGroupRef[];
  }) =>
    Effect.gen(function* () {
      // Pass the name, never the environment itself. When the environment changes, the plan sees
      // it without its name, takes the secret for a moved one, and deletes it after replacing it.
      const environmentName = config.environment.name;
      const token = yield* Cloudflare.ApiToken.AccountApiToken(config.tokenLogicalId, {
        name: config.tokenName,
        policies: [
          pealZone.accountId.pipe(
            Output.map((accountId) => ({
              effect: "allow" as const,
              permissionGroups: config.accountPermissionGroups,
              resources: {
                [`com.cloudflare.api.account.${accountId}`]: "*",
              },
            })),
          ),
          pealZone.zoneId.pipe(
            Output.map((zoneId) => ({
              effect: "allow" as const,
              permissionGroups: config.zonePermissionGroups,
              resources: {
                [`com.cloudflare.api.account.zone.${zoneId}`]: "*",
              },
            })),
          ),
        ],
      });

      yield* GitHub.Secret(config.apiTokenSecretLogicalId, {
        environment: environmentName,
        name: "CLOUDFLARE_API_TOKEN",
        owner: githubOwner,
        repository: mainRepository,
        value: token.value,
      });

      yield* GitHub.Secret(config.accountIdSecretLogicalId, {
        environment: environmentName,
        name: "CLOUDFLARE_ACCOUNT_ID",
        owner: githubOwner,
        repository: mainRepository,
        value: pealAccountIdSecret,
      });

      return token;
    });

  // Ephemeral PR site previews (`pr-<N>.peal.social`).
  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealSitePreviewCloudflareAccountId",
    accountPermissionGroups: [
      "Account Settings Read",
      "Secrets Store Write",
      "Workers Scripts Write",
    ],
    apiTokenSecretLogicalId: "PealSitePreviewCloudflareApiToken",
    environment: sitePreviewEnv,
    tokenLogicalId: "PealSitePreviewCloudflareToken",
    tokenName: "peal-site-preview-ci",
    zonePermissionGroups: ["DNS Write", "Workers Routes Write", "Zone Read"],
  });

  // Read-only PR `alchemy plan` checks across `site`, `telemetry`, and `app`
  // Cloudflare resources. `Secrets Store Write` + `Workers Scripts Write` are
  // required by Alchemy's remote Cloudflare state bootstrap/auth probe
  // (`loginWithCloudflare`) on fresh CI runners.
  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealStacksPlanCloudflareAccountId",
    accountPermissionGroups: [
      "Account Settings Read",
      "Cloudflare Tunnel Read",
      "Secrets Store Write",
      "Workers R2 Storage Read",
      "Workers Scripts Write",
    ],
    apiTokenSecretLogicalId: "PealStacksPlanCloudflareApiToken",
    environment: stacksPlanEnv,
    tokenLogicalId: "PealStacksPlanCloudflareToken",
    tokenName: "peal-stacks-plan-ci",
    zonePermissionGroups: ["DNS Read", "Workers Routes Read", "Zone Read"],
  });

  // Dedicated `main`-restricted token for daily `alchemy drift` runs.
  // `Cloudflare Tunnel Write` is required because Alchemy's `Tunnel.read` calls
  // `GET /accounts/{account_id}/cfd_tunnel/{tunnel_id}/token` (which Cloudflare
  // gates on tunnel Write permission) and swallows 403s as missing (`create`).
  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealStacksDriftCloudflareAccountId",
    accountPermissionGroups: [
      "Account API Tokens Read",
      "Account Settings Read",
      "Cloudflare Tunnel Write",
      "Secrets Store Write",
      "Workers R2 Storage Read",
      "Workers Scripts Write",
    ],
    apiTokenSecretLogicalId: "PealStacksDriftCloudflareApiToken",
    environment: stacksDriftEnv,
    tokenLogicalId: "PealStacksDriftCloudflareToken",
    tokenName: "peal-stacks-drift-ci",
    zonePermissionGroups: ["DNS Read", "Workers Routes Read", "Zone Read"],
  });

  // Scoped deploy token for staging promotions (`site`, `app`, `telemetry`).
  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealStagingCloudflareAccountId",
    accountPermissionGroups: [
      "Account API Tokens Write",
      "Account Settings Read",
      "Cloudflare Tunnel Write",
      "Secrets Store Write",
      "Workers R2 Storage Write",
      "Workers Scripts Write",
    ],
    apiTokenSecretLogicalId: "PealStagingCloudflareApiToken",
    environment: stagingEnv,
    tokenLogicalId: "PealStagingCloudflareToken",
    tokenName: "peal-staging-ci",
    zonePermissionGroups: ["DNS Write", "Workers Routes Write", "Zone Read"],
  });

  // Scoped deploy token for approval-gated production promotions (`site`, `app`, `telemetry`).
  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealProductionCloudflareAccountId",
    accountPermissionGroups: [
      "Account API Tokens Write",
      "Account Settings Read",
      "Cloudflare Tunnel Write",
      "Secrets Store Write",
      "Workers R2 Storage Write",
      "Workers Scripts Write",
    ],
    apiTokenSecretLogicalId: "PealProductionCloudflareApiToken",
    environment: productionEnv,
    tokenLogicalId: "PealProductionCloudflareToken",
    tokenName: "peal-production-ci",
    zonePermissionGroups: ["DNS Write", "Workers Routes Write", "Zone Read"],
  });

  return {
    mainRulesetId: mainRuleset.rulesetId,
    mainRulesetName: mainRuleset.name,
    npmReleaseEnvironmentName: npmReleaseEnv.name,
    npmReleaseEnvironmentUrl: npmReleaseEnv.htmlUrl,
    productionCloudflareTokenManaged: true,
    productionEnvironmentName: productionEnv.name,
    productionEnvironmentUrl: productionEnv.htmlUrl,
    publishEnvironmentName: publishEnv.name,
    publishEnvironmentUrl: publishEnv.htmlUrl,
    pythonSdkUrl: pythonSdkRepo.htmlUrl,
    sitePreviewCloudflareAccountIdConfigured: true,
    sitePreviewCloudflareApiTokenConfigured: true,
    sitePreviewCloudflareTokenManaged: true,
    sitePreviewEnvironmentName: sitePreviewEnv.name,
    sitePreviewEnvironmentUrl: sitePreviewEnv.htmlUrl,
    stacksDriftCloudflareTokenManaged: true,
    stacksDriftEnvironmentName: stacksDriftEnv.name,
    stacksDriftEnvironmentUrl: stacksDriftEnv.htmlUrl,
    stacksPlanCloudflareTokenManaged: true,
    stacksPlanEnvironmentName: stacksPlanEnv.name,
    stacksPlanEnvironmentUrl: stacksPlanEnv.htmlUrl,
    stagingCloudflareTokenManaged: true,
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
