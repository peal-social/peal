import * as Cloudflare from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { pealCloudState } from "./eu-config.ts";

const githubOwner = "peal-social";
const mainRepository = "peal";

/**
 * Named here, not read from the repository. While a repository changes, its outputs are unknown, so
 * the plan replaces the protection of that branch. The old one is deleted after the new one is
 * made, and a branch has only one, so the branch is left unprotected.
 */
const sdkDefaultBranch = "main";

/**
 * The owner approves every job that enters one of these environments: the ones that run code from
 * a pull request branch, production, and npm. The owner also opens most pull requests, so
 * self-review stays allowed.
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
 *   deployment environments (`site-preview`, `stacks-plan`, `deploy-plan`, `stacks-drift`,
 *   `staging`, `production`, `npm-release`, `publish`), and least-privilege account-owned Cloudflare
 *   API tokens wired into all of them but `npm-release` and `publish`.
 * - Release tag ruleset (`refs/tags/v*`): only repository admins create, move, or delete them.
 *
 * Every token below reaches the account that also holds production Workers and the shared Alchemy
 * state, so an environment that a pull request branch can enter waits for the owner's approval, and
 * so does `production`. `deploy-plan`, `staging` and `stacks-drift` don't wait: they are limited to
 * `main`, which only takes changes that passed `ci` and the merge queue, and, for the first two, to
 * the `v*` tags that only admins create. A deployment then asks once, before production.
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
    topics: [
      "openapi",
      "paid-ads",
      "peal",
      "sdk",
      "social-media",
      "social-media-scheduling",
      "typescript",
    ],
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
    topics: [
      "openapi",
      "paid-ads",
      "peal",
      "python",
      "sdk",
      "social-media",
      "social-media-scheduling",
    ],
    visibility: "public",
  });

  yield* GitHub.BranchProtection("PealTypeScriptSdkMainProtection", {
    branch: sdkDefaultBranch,
    owner: githubOwner,
    repository: "peal-typescript-sdk",
    requiredPullRequestReviews: {
      dismissStaleReviews: true,
      requiredApprovingReviewCount: 1,
    },
  });

  yield* GitHub.BranchProtection("PealPythonSdkMainProtection", {
    branch: sdkDefaultBranch,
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

  // The plan job of `deploy.yml`. It runs without an approval, so it can't share `stacks-plan`,
  // which pull request branches enter. GitHub creates an environment without rules the first
  // time a job names it. That one holds no secret, and this sets its rules before its secrets.
  const deployPlanEnv = yield* GitHub.Environment("PealDeployPlanEnv", {
    deploymentBranchPolicy: {
      customBranchPolicies: ["main"],
      customTagPolicies: ["v*"],
    },
    name: "deploy-plan",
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

  // No reviewer: staging is what the owner looks at before approving production.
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

  // `blog.peal.social` and `docs.peal.social` already have proxied `AAAA 100::`
  // records on Cloudflare; only `www.peal.social` needs a DNS record here so
  // the apex 301 redirect ruleset below intercepts it at the edge.
  const wwwDnsRecord = yield* Cloudflare.DNS.Record("PealWwwDnsRecord", {
    comment: "Managed by PealGlobal for www -> apex 301 redirect",
    content: "100::",
    name: "www.peal.social",
    proxied: true,
    ttl: 1,
    type: "AAAA",
    zoneId: pealZone.zoneId,
  });

  const siteRedirectsRuleset = yield* Cloudflare.Ruleset.Ruleset("PealSiteRedirects", {
    description: "Canonical apex, docs, and blog 301 redirects for peal.social",
    name: "Site redirects",
    phase: "http_request_dynamic_redirect",
    rules: [
      {
        action: "redirect",
        actionParameters: {
          fromValue: {
            preserveQueryString: true,
            statusCode: 301,
            targetUrl: {
              expression: 'concat("https://peal.social", http.request.uri.path)',
            },
          },
        },
        description: "Redirect www.peal.social to peal.social",
        enabled: true,
        expression: 'http.host eq "www.peal.social"',
      },
      {
        action: "redirect",
        actionParameters: {
          fromValue: {
            preserveQueryString: true,
            statusCode: 301,
            targetUrl: {
              value: "https://peal.social/docs",
            },
          },
        },
        description: "Redirect docs.peal.social root to peal.social/docs",
        enabled: true,
        expression: 'http.host eq "docs.peal.social" and http.request.uri.path eq "/"',
      },
      {
        action: "redirect",
        actionParameters: {
          fromValue: {
            preserveQueryString: true,
            statusCode: 301,
            targetUrl: {
              expression: 'concat("https://peal.social/docs", http.request.uri.path)',
            },
          },
        },
        description: "Redirect docs.peal.social subpaths to peal.social/docs",
        enabled: true,
        expression: 'http.host eq "docs.peal.social" and http.request.uri.path ne "/"',
      },
      {
        action: "redirect",
        actionParameters: {
          fromValue: {
            preserveQueryString: true,
            statusCode: 301,
            targetUrl: {
              value: "https://peal.social/blog",
            },
          },
        },
        description: "Redirect blog.peal.social root to peal.social/blog",
        enabled: true,
        expression: 'http.host eq "blog.peal.social" and http.request.uri.path eq "/"',
      },
      {
        action: "redirect",
        actionParameters: {
          fromValue: {
            preserveQueryString: true,
            statusCode: 301,
            targetUrl: {
              expression: 'concat("https://peal.social/blog", http.request.uri.path)',
            },
          },
        },
        description: "Redirect blog.peal.social subpaths to peal.social/blog",
        enabled: true,
        expression: 'http.host eq "blog.peal.social" and http.request.uri.path ne "/"',
      },
    ],
    zone: pealZone,
  }).pipe(adopt(true));

  // Cache Rules evaluate every matching rule in order and the last match wins,
  // so broad HTML caching runs first and narrower asset/icon rules override it.
  const siteCacheRuleset = yield* Cloudflare.Ruleset.Ruleset("PealSiteCacheRules", {
    description: "Edge caching rules for peal.social static assets, feeds, HTML, and OpenAPI spec",
    name: "Site cache rules",
    phase: "http_request_cache_settings",
    rules: [
      {
        action: "set_cache_settings",
        actionParameters: {
          browserTtl: { mode: "respect_origin" },
          cache: true,
          edgeTtl: { default: 3600, mode: "override_origin" },
          serveStale: { disableStaleWhileUpdating: false },
        },
        description: "Cache peal.social HTML pages at edge with stale-while-updating",
        enabled: true,
        expression:
          'http.host eq "peal.social" and not starts_with(http.request.uri.path, "/_astro/") and not starts_with(http.request.uri.path, "/images/") and not starts_with(http.request.uri.path, "/docs/screenshots/")',
      },
      {
        action: "set_cache_settings",
        actionParameters: {
          browserTtl: { mode: "respect_origin" },
          cache: true,
          edgeTtl: { default: 3600, mode: "override_origin" },
        },
        description: "Cache peal.social feeds, sitemaps, markdown, llms, and well-known files",
        enabled: true,
        expression:
          'http.host eq "peal.social" and (http.request.uri.path.extension in {"md" "xml" "txt"} or http.request.uri.path in {"/changelog/feed.json" "/search-index.json" "/.well-known/api-catalog"})',
      },
      {
        action: "set_cache_settings",
        actionParameters: {
          browserTtl: { mode: "respect_origin" },
          cache: true,
          edgeTtl: { default: 2_592_000, mode: "override_origin" },
        },
        description: "Cache peal.social static images, screenshots, icons, and web manifest",
        enabled: true,
        expression:
          'http.host eq "peal.social" and (starts_with(http.request.uri.path, "/images/") or starts_with(http.request.uri.path, "/docs/screenshots/") or http.request.uri.path in {"/favicon.svg" "/favicon.ico" "/favicon-48x48.png" "/apple-touch-icon.png" "/og-default.png" "/site.webmanifest"})',
      },
      {
        action: "set_cache_settings",
        actionParameters: {
          browserTtl: { mode: "respect_origin" },
          cache: true,
          edgeTtl: { default: 31_536_000, mode: "override_origin" },
        },
        description: "Cache immutable peal.social /_astro/ assets for 1 year",
        enabled: true,
        expression: 'http.host eq "peal.social" and starts_with(http.request.uri.path, "/_astro/")',
      },
      {
        action: "set_cache_settings",
        actionParameters: {
          cache: true,
          edgeTtl: { mode: "respect_origin" },
        },
        description: "Cache app.peal.social OpenAPI document respecting origin headers",
        enabled: true,
        expression:
          'http.host eq "app.peal.social" and http.request.uri.path eq "/api/v1/openapi.json"',
      },
    ],
    zone: pealZone,
  }).pipe(adopt(true));

  // Free-plan zone speed, transport, and clean-HTML settings.
  // `ssl` ("full") and `min_tls_version` ("1.3") stay untouched, and `speed_brain`
  // is omitted because `@distilled.cloud/cloudflare/zones` does not yet model it.
  const freeZoneSettings: ReadonlyArray<{
    readonly logicalId: string;
    readonly settingId: Cloudflare.Zone.SettingId;
    readonly value: "on" | "off";
  }> = [
    { logicalId: "PealZoneEarlyHints", settingId: "early_hints", value: "on" },
    { logicalId: "PealZoneZeroRtt", settingId: "0rtt", value: "on" },
    { logicalId: "PealZoneBrotli", settingId: "brotli", value: "on" },
    { logicalId: "PealZoneHttp3", settingId: "http3", value: "on" },
    { logicalId: "PealZoneAlwaysUseHttps", settingId: "always_use_https", value: "on" },
    {
      logicalId: "PealZoneAutomaticHttpsRewrites",
      settingId: "automatic_https_rewrites",
      value: "on",
    },
    // Disable Cloudflare's inline `email-decode.min.js` injection on legal pages.
    { logicalId: "PealZoneEmailObfuscation", settingId: "email_obfuscation", value: "off" },
    { logicalId: "PealZoneRocketLoader", settingId: "rocket_loader", value: "off" },
  ];

  for (const setting of freeZoneSettings) {
    yield* Cloudflare.Zone.Setting(setting.logicalId, {
      settingId: setting.settingId,
      value: setting.value,
      zoneId: pealZone.zoneId,
    });
  }

  yield* Cloudflare.Cache.SmartTieredCache("PealZoneSmartTieredCache", {
    enabled: true,
    zoneId: pealZone.zoneId,
  });

  // Free-plan Bot Management: keep search engines, AI search/assistant crawlers,
  // and `packages/site`'s own `robots.txt` unblocked without touching Pro/Enterprise fields.
  yield* Cloudflare.BotManagement.BotManagement("PealZoneBotManagement", {
    aiSearch: "disabled",
    aiTraining: "disabled",
    aiUser: "disabled",
    botPreferenceSyncEnabled: false,
    crawlerProtection: "disabled",
    fightMode: false,
    zoneId: pealZone.zoneId,
  });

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
  const planAccountPermissionGroups: Cloudflare.ApiToken.PermissionGroupRef[] = [
    "Account Settings Read",
    "Cloudflare Tunnel Read",
    "Secrets Store Write",
    "Workers R2 Storage Read",
    "Workers Scripts Write",
  ];

  const planZonePermissionGroups: Cloudflare.ApiToken.PermissionGroupRef[] = [
    "Bot Management Read",
    "Cache Settings Read",
    "DNS Read",
    "Dynamic URL Redirects Read",
    "Workers Routes Read",
    "Zone Read",
    "Zone Settings Read",
  ];

  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealStacksPlanCloudflareAccountId",
    accountPermissionGroups: planAccountPermissionGroups,
    apiTokenSecretLogicalId: "PealStacksPlanCloudflareApiToken",
    environment: stacksPlanEnv,
    tokenLogicalId: "PealStacksPlanCloudflareToken",
    tokenName: "peal-stacks-plan-ci",
    zonePermissionGroups: planZonePermissionGroups,
  });

  // The same read-only plan before a deployment, from `main` and `v*` tags only.
  yield* provisionCloudflareEnvironmentToken({
    accountIdSecretLogicalId: "PealDeployPlanCloudflareAccountId",
    accountPermissionGroups: planAccountPermissionGroups,
    apiTokenSecretLogicalId: "PealDeployPlanCloudflareApiToken",
    environment: deployPlanEnv,
    tokenLogicalId: "PealDeployPlanCloudflareToken",
    tokenName: "peal-deploy-plan-ci",
    zonePermissionGroups: planZonePermissionGroups,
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
    zonePermissionGroups: [
      "Bot Management Read",
      "Cache Settings Read",
      "DNS Read",
      "Dynamic URL Redirects Read",
      "Workers Routes Read",
      "Zone Read",
      "Zone Settings Read",
    ],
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
    deployPlanCloudflareTokenManaged: true,
    deployPlanEnvironmentName: deployPlanEnv.name,
    deployPlanEnvironmentUrl: deployPlanEnv.htmlUrl,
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
    siteCacheRulesetId: siteCacheRuleset.rulesetId,
    sitePreviewCloudflareAccountIdConfigured: true,
    sitePreviewCloudflareApiTokenConfigured: true,
    sitePreviewCloudflareTokenManaged: true,
    sitePreviewEnvironmentName: sitePreviewEnv.name,
    sitePreviewEnvironmentUrl: sitePreviewEnv.htmlUrl,
    siteRedirectsRulesetId: siteRedirectsRuleset.rulesetId,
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
    wwwDnsRecordId: wwwDnsRecord.recordId,
  };
});

/**
 * Work around a drift false positive on `GitHub.Repository`: GitHub moves `updated_at` whenever
 * anything touches the repository, and the provider saves it before it sets the topics, so every
 * deploy would leave drift behind. Keep the saved timestamp on `read`. A renamed, moved or deleted
 * repository still shows up. The provider doesn't read back a description or topics.
 */
export const wrapGitHubRepositoryProvider = (
  provider: Provider.ProviderService<GitHub.Repository>,
): Provider.ProviderService<GitHub.Repository> =>
  provider.read === undefined
    ? provider
    : {
        ...provider,
        read: (input) =>
          (provider.read?.(input) ?? Effect.undefined).pipe(
            Effect.map((observed) =>
              observed === undefined || input.output === undefined
                ? observed
                : { ...observed, updatedAt: input.output.updatedAt },
            ),
          ),
      };

const globalGitHubProviders = () =>
  Provider.effect(
    GitHub.Repository,
    Effect.map(GitHub.Repository.Provider, wrapGitHubRepositoryProvider),
  ).pipe(Layer.provide(GitHub.RepositoryProvider()), Layer.provideMerge(GitHub.providers()));

export const GlobalStack = Alchemy.Stack(
  "PealGlobal",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), globalGitHubProviders()),
    state: pealCloudState(),
  },
  globalStackProgram,
);

export default GlobalStack;
