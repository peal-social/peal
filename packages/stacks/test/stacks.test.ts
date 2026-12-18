import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as GitHub from "@alchemy.run/github";
import * as Stripe from "@alchemy.run/stripe";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import { AlchemyContextLive } from "alchemy/AlchemyContext";
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as Interaction from "alchemy/Interaction";
import * as Output from "alchemy/Output";
import { Stage } from "alchemy/Stage";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import AppStackDefault, { AppStack, appStackProgram } from "../src/app.stack.ts";
import GlobalStackDefault, { GlobalStack, globalStackProgram } from "../src/global.stack.ts";
import {
  buildPostgresUrl,
  normalizeDockerSshEndpoint,
  PEAL_EU_RESIDENCY,
  resolveDockerSshEndpoint,
  resolveStageProviderSecret,
  resolveStageSecret,
  stackNames,
} from "../src/index.ts";
import SiteStackDefault, { SiteStack, siteStackProgram } from "../src/site.stack.ts";
import TelemetryStackDefault, {
  TelemetryStack,
  telemetryStackProgram,
} from "../src/telemetry.stack.ts";

const makeTestHarness = (stage: string, env: Record<string, string>) => {
  const base = Layer.mergeAll(
    PlatformServices,
    FetchHttpClient.layer,
    Layer.succeed(Stage, stage),
    ConfigProvider.layer(ConfigProvider.fromUnknown(env)),
    Layer.succeed(ArtifactStore, createArtifactStore()),
    Interaction.layerNonInteractive(),
  );

  return Layer.mergeAll(AlchemyContextLive, ProfileStoreLive, CredentialsStoreLive).pipe(
    Layer.provideMerge(base),
  );
};

const readProp = (
  resources: Record<string, Alchemy.ResourceLike>,
  logicalId: string,
  key: string,
): unknown => {
  const rawProps: unknown = resources[logicalId]?.Props;
  assert.isTrue(Predicate.isObject(rawProps), `Expected object Props for ${logicalId}`);

  return Predicate.isObject(rawProps) ? rawProps[key] : undefined;
};

describe("@peal/stacks EU-first Alchemy IaE definitions", () => {
  it("exports default and named Alchemy stacks for all 4 entrypoints with EU residency defaults", () => {
    assert.deepEqual([...stackNames], ["app", "site", "telemetry", "global"]);

    assert.strictEqual(AppStackDefault, AppStack);
    assert.strictEqual(SiteStackDefault, SiteStack);
    assert.strictEqual(TelemetryStackDefault, TelemetryStack);
    assert.strictEqual(GlobalStackDefault, GlobalStack);

    assert.equal(AppStack.stackName, "PealApp");
    assert.equal(SiteStack.stackName, "PealSite");
    assert.equal(TelemetryStack.stackName, "PealTelemetry");
    assert.equal(GlobalStack.stackName, "PealGlobal");

    assert.equal(PEAL_EU_RESIDENCY.cloudflareJurisdiction, "eu");
    assert.equal(PEAL_EU_RESIDENCY.cloudflareLocationHint, "weur");
    assert.equal(PEAL_EU_RESIDENCY.resendRegion, "eu-west-1");
    assert.equal(PEAL_EU_RESIDENCY.axiomEdgeDeployment, "cloud.eu-central-1.aws");
    assert.equal(PEAL_EU_RESIDENCY.stripeHeadOfficeCountry, "FR");
    assert.equal(PEAL_EU_RESIDENCY.posthogHost, "https://eu.i.posthog.com");
    assert.equal(PEAL_EU_RESIDENCY.posthogApiHost, "https://eu.posthog.com");
    assert.equal(PEAL_EU_RESIDENCY.scalewayServerModel, "Start-2-L");
  });

  it.live("loads every stack entrypoint through Alchemist.importStack", () =>
    Effect.gen(function* () {
      const entrypoints = [
        ["app.stack.ts", "PealApp"],
        ["site.stack.ts", "PealSite"],
        ["telemetry.stack.ts", "PealTelemetry"],
        ["global.stack.ts", "PealGlobal"],
      ] as const;

      for (const [file, expectedName] of entrypoints) {
        const loaded = yield* Alchemist.importStack(resolve(import.meta.dirname, "../src", file));
        assert.equal(loaded.stackName, expectedName);
      }
    }).pipe(Effect.provide(PlatformServices)),
  );

  it("uses remote Cloudflare state across all stacks with zero Alchemy.localState() calls", () => {
    const stackFiles = ["app.stack.ts", "site.stack.ts", "telemetry.stack.ts", "global.stack.ts"];

    for (const file of stackFiles) {
      const content = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
      assert.isFalse(
        content.includes("localState("),
        `packages/stacks/src/${file} must use remote Cloudflare state instead of localState()`,
      );
      assert.isTrue(
        content.includes("export default "),
        `packages/stacks/src/${file} must default-export its Alchemy.Stack`,
      );
    }
  });

  it("enforces fail-closed secrets and remote Docker SSH host in prod while allowing dev defaults", () => {
    const emptyProvider = ConfigProvider.fromUnknown({});
    const placeholderProvider = ConfigProvider.fromUnknown({
      BETTER_AUTH_SECRET: "dev-only-better-auth-secret-replace-in-production",
      PEAL_POSTGRES_PASSWORD: "peal",
    });
    const validProdProvider = ConfigProvider.fromUnknown({
      BETTER_AUTH_SECRET: "prod-secret-9f8e7d6c5b4a32109f8e7d6c5b4a3210",
      PEAL_DOCKER_SSH_HOST: "ssh://deploy@scaleway-eu.peal.example",
      STRIPE_API_KEY: "sk_test_synthetic_peal_stacks_01",
    });
    const badDockerSchemeProvider = ConfigProvider.fromUnknown({
      PEAL_DOCKER_SSH_HOST: "deploy@scaleway-eu.peal.example",
    });
    const passwordDockerSshProvider = ConfigProvider.fromUnknown({
      PEAL_DOCKER_SSH_HOST: "ssh://deploy:inline-password@scaleway-eu.peal.example",
    });

    const missingProdSecret = Effect.runSyncExit(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "BETTER_AUTH_SECRET",
      }).parse(emptyProvider),
    );
    assert.isTrue(Exit.isFailure(missingProdSecret));

    const placeholderProdSecret = Effect.runSyncExit(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "BETTER_AUTH_SECRET",
      }).parse(placeholderProvider),
    );
    assert.isTrue(Exit.isFailure(placeholderProdSecret));

    const weakPgPassword = Effect.runSyncExit(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "PEAL_POSTGRES_PASSWORD",
      }).parse(placeholderProvider),
    );
    assert.isTrue(Exit.isFailure(weakPgPassword));

    const validSecret = Effect.runSync(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "BETTER_AUTH_SECRET",
      }).parse(validProdProvider),
    );
    assert.equal(Redacted.value(validSecret), "prod-secret-9f8e7d6c5b4a32109f8e7d6c5b4a3210");

    const devSecret = Effect.runSync(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: false,
        name: "BETTER_AUTH_SECRET",
      }).parse(emptyProvider),
    );
    assert.equal(Redacted.value(devSecret), "dev-fallback");

    const missingProdHost = Effect.runSyncExit(resolveDockerSshEndpoint(true).parse(emptyProvider));
    assert.isTrue(Exit.isFailure(missingProdHost));

    const validProdHost = Effect.runSync(resolveDockerSshEndpoint(true).parse(validProdProvider));
    assert.deepEqual(validProdHost, Option.some("host=ssh://deploy@scaleway-eu.peal.example"));

    const devHost = Effect.runSync(resolveDockerSshEndpoint(false).parse(emptyProvider));
    assert.deepEqual(devHost, Option.none());

    const invalidSchemeHost = Effect.runSyncExit(
      resolveDockerSshEndpoint(true).parse(badDockerSchemeProvider),
    );
    assert.isTrue(Exit.isFailure(invalidSchemeHost));

    const passwordSshHost = Effect.runSyncExit(
      resolveDockerSshEndpoint(false).parse(passwordDockerSshProvider),
    );
    assert.isTrue(Exit.isFailure(passwordSshHost));

    assert.equal(normalizeDockerSshEndpoint("host=ssh://deploy@host"), "host=ssh://deploy@host");

    const missingProdStripe = Effect.runSyncExit(
      resolveStageProviderSecret({ isProd: true, name: "STRIPE_API_KEY" }).parse(emptyProvider),
    );
    assert.isTrue(Exit.isFailure(missingProdStripe));

    const devStripe = Effect.runSync(
      resolveStageProviderSecret({ isProd: false, name: "STRIPE_API_KEY" }).parse(emptyProvider),
    );
    assert.deepEqual(devStripe, Option.none());
  });

  it("URL-encodes special characters in Postgres DATABASE_URL passwords", () => {
    const url = buildPostgresUrl({
      database: "peal",
      host: "postgres",
      password: Redacted.make("p@ss:w/rd#1?2+3%4"),
      user: "peal",
    });

    const parsed = new URL(Redacted.value(url));
    assert.equal(parsed.protocol, "postgres:");
    assert.equal(parsed.hostname, "postgres");
    assert.equal(parsed.port, "5432");
    assert.equal(parsed.username, "peal");
    assert.equal(decodeURIComponent(parsed.password), "p@ss:w/rd#1?2+3%4");
    assert.equal(parsed.pathname, "/peal");
  });

  it.live(
    "resolves SiteStack rootDir relative to import.meta.url, configures Node prerendering, and serves static 404.html",
    () =>
      Effect.gen(function* () {
        const siteDir = decodeURIComponent(new URL("../../site", import.meta.url).pathname);
        const sitePkgPath = resolve(siteDir, "package.json");
        assert.isTrue(existsSync(sitePkgPath));

        const sitePkgRaw: unknown = JSON.parse(readFileSync(sitePkgPath, "utf8"));
        assert.isTrue(Predicate.isObject(sitePkgRaw));
        if (Predicate.isObject(sitePkgRaw)) {
          const devDeps = sitePkgRaw["devDependencies"];
          assert.isTrue(Predicate.isObject(devDeps));
          if (Predicate.isObject(devDeps)) {
            assert.isTrue(
              Predicate.isString(devDeps["@alchemy.run/frontend-frameworks"]),
              "packages/site must declare @alchemy.run/frontend-frameworks for Cloudflare Astro deploys",
            );
          }
        }

        const testSiteStack = Alchemy.Stack(
          "PealSite",
          {
            providers: Cloudflare.providers(),
            state: Alchemy.inMemoryState(),
          },
          siteStackProgram,
        );

        const compiled = yield* testSiteStack.pipe(
          Effect.provide(makeTestHarness("prod", {})),
          Effect.scoped,
        );

        const assetsProp = readProp(compiled.resources, "Site", "assets");
        assert.isTrue(Predicate.isObject(assetsProp));

        if (Predicate.isObject(assetsProp)) {
          assert.equal(assetsProp["notFoundHandling"], "404-page");
        }

        const sourceProp = readProp(compiled.resources, "Site", "source");
        assert.isTrue(Predicate.isObject(sourceProp));

        if (Predicate.isObject(sourceProp)) {
          const sourceOptions = sourceProp["options"];
          assert.isTrue(Predicate.isObject(sourceOptions));
          if (Predicate.isObject(sourceOptions)) {
            assert.equal(sourceOptions["prerenderEnvironment"], "node");
          }
        }
      }).pipe(Effect.asVoid),
  );

  it.live(
    "evaluates AppStack in dev and prod stages with running containers, R2 CORS/S3, Tunnel/DNS, Stripe webhook secret, and prod-only TaxSettings",
    () =>
      Effect.gen(function* () {
        const testAppStack = Alchemy.Stack(
          "PealApp",
          {
            providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()).pipe(
              Layer.provideMerge(Stripe.providers()),
            ),
            state: Alchemy.inMemoryState(),
          },
          appStackProgram,
        );

        // Non-prod stage evaluates with dev defaults and omits account-global Stripe.TaxSettings
        const devCompiled = yield* testAppStack.pipe(
          Effect.provide(makeTestHarness("staging", {})),
          Effect.scoped,
        );

        const devIds = Object.keys(devCompiled.resources);
        assert.isTrue(devIds.includes("PealDockerHost"));
        assert.isTrue(devIds.includes("PealMediaBucket"));
        assert.isTrue(devIds.includes("PealMediaS3Token"));
        assert.isTrue(devIds.includes("PealPostgres"));
        assert.isTrue(devIds.includes("PealServer"));
        assert.isTrue(devIds.includes("PealCloudflared"));
        assert.isTrue(devIds.includes("PealTunnel"));
        assert.isTrue(devIds.includes("PealTunnelConfig"));
        assert.isTrue(devIds.includes("PealApiDns"));
        assert.isTrue(devIds.includes("PealAppDns"));
        assert.isFalse(
          devIds.includes("PealStripeTaxSettings"),
          "non-prod stages must not contend on account-global Stripe.TaxSettings",
        );
        assert.isFalse(devIds.includes("PealPublishQueue"));
        assert.isFalse(devIds.includes("PealPublishDlq"));

        // Local staging defaults must not collide with ServerConfig's rejected dev placeholders
        const devSrvEnv = readProp(devCompiled.resources, "PealServer", "environment");
        assert.isTrue(Predicate.isObject(devSrvEnv));

        if (Predicate.isObject(devSrvEnv)) {
          const devAuth = devSrvEnv["BETTER_AUTH_SECRET"];
          const devEnc = devSrvEnv["PEAL_ENCRYPTION_KEY"];
          assert.isTrue(Redacted.isRedacted(devAuth));
          assert.isTrue(Redacted.isRedacted(devEnc));

          if (Redacted.isRedacted(devAuth)) {
            const raw = Redacted.value(devAuth);
            assert.isTrue(Predicate.isString(raw));

            if (Predicate.isString(raw)) {
              assert.isAtLeast(raw.length, 32);
              assert.notEqual(raw, "dev-only-better-auth-secret-replace-in-production");
            }
          }

          if (Redacted.isRedacted(devEnc)) {
            const raw = Redacted.value(devEnc);
            assert.isTrue(Predicate.isString(raw));

            if (Predicate.isString(raw)) {
              assert.isAtLeast(raw.length, 32);
              assert.notEqual(raw, "dev-only-encryption-key-replace-in-production");
            }
          }
        }

        // Remote non-prod stage (PEAL_DOCKER_SSH_HOST set) must ALSO fail closed when secrets are unset
        const remoteStagingMissingSecrets = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("staging", {
              PEAL_DOCKER_SSH_HOST: "ssh://deploy@staging-scaleway.peal.example",
            }),
          ),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(remoteStagingMissingSecrets));

        // Prod stage fails closed when secrets or PEAL_DOCKER_SSH_HOST are missing
        const prodMissingExit = yield* testAppStack.pipe(
          Effect.provide(makeTestHarness("prod", {})),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(prodMissingExit));

        // Prod stage compiles cleanly with real secrets and Scaleway SSH host
        const prodCompiled = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              BETTER_AUTH_SECRET: "prod-better-auth-secret-0123456789abcdef",
              PEAL_DOCKER_SSH_HOST: "ssh://deploy@scaleway-eu.peal.example",
              PEAL_ENCRYPTION_KEY: "prod-encryption-key-0123456789abcdef",
              PEAL_POSTGRES_PASSWORD: "prod-pg-p@ss:word/123456",
              RESEND_API_KEY: "re_test_synthetic_peal_stacks_01",
              STRIPE_API_KEY: "sk_test_synthetic_peal_stacks_01",
            }),
          ),
          Effect.scoped,
        );

        const prodIds = Object.keys(prodCompiled.resources);
        assert.isTrue(prodIds.includes("PealStripeTaxSettings"));
        assert.equal(prodCompiled.resources["PealPostgresData"]?.RemovalPolicy, "protect");
        assert.equal(prodCompiled.resources["PealMediaBucket"]?.RemovalPolicy, "protect");

        assert.equal(readProp(prodCompiled.resources, "PealPostgres", "start"), true);
        assert.isDefined(readProp(prodCompiled.resources, "PealPostgres", "healthcheck"));
        assert.equal(readProp(prodCompiled.resources, "PealServer", "start"), true);
        assert.isDefined(readProp(prodCompiled.resources, "PealServer", "healthcheck"));
        assert.isUndefined(readProp(prodCompiled.resources, "PealServer", "ports"));
        assert.equal(readProp(prodCompiled.resources, "PealCloudflared", "start"), true);
        const r2Cors = readProp(prodCompiled.resources, "PealMediaBucket", "cors");
        assert.isTrue(Array.isArray(r2Cors) && r2Cors.length > 0);

        const srvEnv = readProp(prodCompiled.resources, "PealServer", "environment");
        assert.isTrue(Predicate.isObject(srvEnv));

        if (Predicate.isObject(srvEnv)) {
          assert.isDefined(srvEnv["S3_ENDPOINT"]);
          assert.isDefined(srvEnv["S3_ACCESS_KEY_ID"]);
          assert.isDefined(srvEnv["S3_SECRET_ACCESS_KEY"]);
          assert.isDefined(srvEnv["STRIPE_PRICE_PRO"]);
          assert.isDefined(srvEnv["STRIPE_PRICE_AGENCY"]);
          assert.isDefined(srvEnv["STRIPE_PRICE_SCALE"]);
          assert.isDefined(srvEnv["STRIPE_WEBHOOK_SECRET"]);
          assert.isDefined(srvEnv["STRIPE_API_KEY"]);
          assert.isDefined(srvEnv["RESEND_API_KEY"]);
          assert.equal(srvEnv["POSTHOG_API_HOST"], "https://eu.posthog.com");
          assert.equal(srvEnv["PEAL_API_URL"], "https://api.peal.social");
          assert.equal(srvEnv["PEAL_APP_URL"], "https://app.peal.social");
        }
      }).pipe(Effect.asVoid),
  );

  it.live("wires Axiom dataset Output DAG edges into OtelIngestToken in TelemetryStack", () =>
    Effect.gen(function* () {
      const testTelemetryStack = Alchemy.Stack(
        "PealTelemetry",
        {
          providers: Axiom.providers(),
          state: Alchemy.inMemoryState(),
        },
        telemetryStackProgram,
      );

      const compiled = yield* testTelemetryStack.pipe(
        Effect.provide(makeTestHarness("prod", {})),
        Effect.scoped,
      );

      assert.isTrue(
        Output.isOutput(readProp(compiled.resources, "OtelIngestToken", "datasetCapabilities")),
      );
    }).pipe(Effect.asVoid),
  );

  it.live(
    "configures GlobalStack SDK repos, main ruleset, environments, drift mode variable, managed Cloudflare preview token, and optional secret overrides",
    () =>
      Effect.gen(function* () {
        const testGlobalStack = Alchemy.Stack(
          "PealGlobal",
          {
            providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
            state: Alchemy.inMemoryState(),
          },
          globalStackProgram,
        );

        // Default config: SDK repos + main governance + managed least-privilege Cloudflare preview token, defaults to advisory, zero drift agent token
        const unsetCompiled = yield* testGlobalStack.pipe(
          Effect.provide(makeTestHarness("prod", {})),
          Effect.scoped,
        );

        for (const id of ["PealTypeScriptSdkRepo", "PealPythonSdkRepo"]) {
          assert.equal(readProp(unsetCompiled.resources, id, "autoInit"), true);
          assert.equal(readProp(unsetCompiled.resources, id, "licenseTemplate"), "apache-2.0");
        }

        const unsetIds = Object.keys(unsetCompiled.resources);
        assert.isTrue(unsetIds.includes("PealTypeScriptSdkMainProtection"));
        assert.isTrue(unsetIds.includes("PealPythonSdkMainProtection"));
        assert.isTrue(unsetIds.includes("PealMainRuleset"));
        assert.isTrue(unsetIds.includes("PealCiDriftEnv"));
        assert.isTrue(unsetIds.includes("PealDriftGateMode"));
        assert.isTrue(unsetIds.includes("PealSitePreviewEnv"));
        assert.isTrue(unsetIds.includes("PealSitePreviewCloudflareToken"));
        assert.isTrue(unsetIds.includes("PealSitePreviewCloudflareApiToken"));
        assert.isTrue(unsetIds.includes("PealSitePreviewCloudflareAccountId"));
        assert.isTrue(unsetIds.includes("PealDriftAgyRunnerEnabled"));
        assert.isTrue(unsetIds.includes("PealDriftAgyModel"));
        assert.equal(
          readProp(unsetCompiled.resources, "PealDriftAgyRunnerEnabled", "value"),
          "true",
        );
        assert.equal(
          readProp(unsetCompiled.resources, "PealDriftAgyModel", "value"),
          "gemini-4-neon-high",
        );
        assert.equal(
          readProp(unsetCompiled.resources, "PealSitePreviewCloudflareToken", "name"),
          "peal-site-preview-ci",
        );

        // PealMainRuleset adopts and reconciles GitHub's live "main: CI must pass" squash merge-queue ruleset
        assert.equal(readProp(unsetCompiled.resources, "PealMainRuleset", "owner"), "peal-social");
        assert.equal(readProp(unsetCompiled.resources, "PealMainRuleset", "repository"), "peal");
        assert.equal(
          readProp(unsetCompiled.resources, "PealMainRuleset", "name"),
          "main: CI must pass",
        );
        assert.equal(readProp(unsetCompiled.resources, "PealMainRuleset", "target"), "branch");
        assert.equal(readProp(unsetCompiled.resources, "PealMainRuleset", "enforcement"), "active");
        assert.deepEqual(readProp(unsetCompiled.resources, "PealMainRuleset", "conditions"), {
          include: ["~DEFAULT_BRANCH"],
        });
        assert.deepEqual(readProp(unsetCompiled.resources, "PealMainRuleset", "bypassActors"), [
          {
            actorId: 5,
            actorType: "RepositoryRole",
            bypassMode: "pull_request",
          },
        ]);
        assert.deepEqual(readProp(unsetCompiled.resources, "PealMainRuleset", "mergeQueue"), {
          checkResponseTimeoutMinutes: 60,
          groupingStrategy: "ALLGREEN",
          maxEntriesToBuild: 5,
          maxEntriesToMerge: 5,
          mergeMethod: "SQUASH",
          minEntriesToMerge: 1,
          minEntriesToMergeWaitMinutes: 0,
        });
        assert.deepEqual(
          readProp(unsetCompiled.resources, "PealMainRuleset", "requiredStatusChecks"),
          {
            checks: [{ context: "ci", integrationId: 15368 }],
            strictRequiredStatusChecksPolicy: false,
          },
        );

        // Environments + DRIFT_GATE_MODE variable defaults
        assert.equal(readProp(unsetCompiled.resources, "PealCiDriftEnv", "owner"), "peal-social");
        assert.equal(readProp(unsetCompiled.resources, "PealCiDriftEnv", "repository"), "peal");
        assert.equal(readProp(unsetCompiled.resources, "PealCiDriftEnv", "name"), "ci-drift");

        assert.equal(
          readProp(unsetCompiled.resources, "PealDriftGateMode", "owner"),
          "peal-social",
        );
        assert.equal(readProp(unsetCompiled.resources, "PealDriftGateMode", "repository"), "peal");
        assert.equal(
          readProp(unsetCompiled.resources, "PealDriftGateMode", "name"),
          "DRIFT_GATE_MODE",
        );
        assert.equal(readProp(unsetCompiled.resources, "PealDriftGateMode", "value"), "advisory");

        assert.equal(
          readProp(unsetCompiled.resources, "PealSitePreviewEnv", "owner"),
          "peal-social",
        );
        assert.equal(readProp(unsetCompiled.resources, "PealSitePreviewEnv", "repository"), "peal");
        assert.equal(
          readProp(unsetCompiled.resources, "PealSitePreviewEnv", "name"),
          "site-preview",
        );

        // Metadata outputs preserve SDK URLs and report managed preview secrets cleanly
        assert.isTrue(Output.isOutput(unsetCompiled.output.typescriptSdkUrl));
        assert.isTrue(Output.isOutput(unsetCompiled.output.pythonSdkUrl));
        assert.isTrue(Output.isOutput(unsetCompiled.output.mainRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.mainRulesetName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.ciDriftEnvironmentName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.sitePreviewEnvironmentName));
        assert.equal(unsetCompiled.output.driftGateMode, "advisory");
        assert.equal(unsetCompiled.output.driftAgyRunnerEnabled, true);
        assert.equal(unsetCompiled.output.driftAgyModel, "gemini-4-neon-high");
        assert.equal(unsetCompiled.output.sitePreviewCloudflareApiTokenConfigured, true);
        assert.equal(unsetCompiled.output.sitePreviewCloudflareAccountIdConfigured, true);
        assert.equal(unsetCompiled.output.sitePreviewCloudflareTokenManaged, true);

        // Set optional config: enforce drift gate mode + disable self-hosted agy runner + explicit Cloudflare overrides
        const setCompiled = yield* testGlobalStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              CLOUDFLARE_ACCOUNT_ID: "synthetic-cf-account-id-01",
              CLOUDFLARE_API_TOKEN: "synthetic-cf-preview-token-01",
              PEAL_DRIFT_AGY_MODEL: "gemini-4-neon-medium",
              PEAL_DRIFT_AGY_RUNNER_ENABLED: "false",
              PEAL_DRIFT_GATE_MODE: "enforce",
            }),
          ),
          Effect.scoped,
        );

        const setIds = Object.keys(setCompiled.resources);
        assert.isTrue(setIds.includes("PealDriftAgyRunnerEnabled"));
        assert.isTrue(setIds.includes("PealDriftAgyModel"));
        assert.isFalse(setIds.includes("PealSitePreviewCloudflareToken"));
        assert.isTrue(setIds.includes("PealSitePreviewCloudflareApiToken"));
        assert.isTrue(setIds.includes("PealSitePreviewCloudflareAccountId"));

        assert.equal(readProp(setCompiled.resources, "PealDriftGateMode", "value"), "enforce");
        assert.equal(setCompiled.output.driftGateMode, "enforce");
        assert.equal(setCompiled.output.driftAgyRunnerEnabled, false);
        assert.equal(setCompiled.output.driftAgyModel, "gemini-4-neon-medium");
        assert.equal(setCompiled.output.sitePreviewCloudflareApiTokenConfigured, true);
        assert.equal(setCompiled.output.sitePreviewCloudflareAccountIdConfigured, true);
        assert.equal(setCompiled.output.sitePreviewCloudflareTokenManaged, false);

        assert.equal(
          readProp(setCompiled.resources, "PealDriftAgyRunnerEnabled", "owner"),
          "peal-social",
        );
        assert.equal(
          readProp(setCompiled.resources, "PealDriftAgyRunnerEnabled", "repository"),
          "peal",
        );
        assert.equal(
          readProp(setCompiled.resources, "PealDriftAgyRunnerEnabled", "name"),
          "DRIFT_AGY_RUNNER_ENABLED",
        );
        assert.equal(
          readProp(setCompiled.resources, "PealDriftAgyRunnerEnabled", "value"),
          "false",
        );

        assert.equal(readProp(setCompiled.resources, "PealDriftAgyModel", "owner"), "peal-social");
        assert.equal(readProp(setCompiled.resources, "PealDriftAgyModel", "repository"), "peal");
        assert.equal(
          readProp(setCompiled.resources, "PealDriftAgyModel", "name"),
          "DRIFT_AGY_MODEL",
        );
        assert.equal(
          readProp(setCompiled.resources, "PealDriftAgyModel", "value"),
          "gemini-4-neon-medium",
        );
        const agyModelEnvRef = readProp(setCompiled.resources, "PealDriftAgyModel", "environment");
        assert.isTrue(Predicate.isObject(agyModelEnvRef));
        if (Predicate.isObject(agyModelEnvRef)) {
          assert.equal(agyModelEnvRef["LogicalId"], "PealCiDriftEnv");
        }

        const assertEnvSecret = (
          logicalId: string,
          expectedName: string,
          expectedEnvId: string,
          expectedValue: string,
        ) => {
          assert.equal(readProp(setCompiled.resources, logicalId, "owner"), "peal-social");
          assert.equal(readProp(setCompiled.resources, logicalId, "repository"), "peal");
          assert.equal(readProp(setCompiled.resources, logicalId, "name"), expectedName);

          const envRef = readProp(setCompiled.resources, logicalId, "environment");
          assert.isTrue(Predicate.isObject(envRef));

          if (Predicate.isObject(envRef)) {
            assert.equal(envRef["LogicalId"], expectedEnvId);
          }

          const rawSecret = readProp(setCompiled.resources, logicalId, "value");
          assert.isTrue(Redacted.isRedacted(rawSecret));

          if (Redacted.isRedacted(rawSecret)) {
            assert.equal(Redacted.value(rawSecret), expectedValue);
          }
        };

        assertEnvSecret(
          "PealSitePreviewCloudflareApiToken",
          "CLOUDFLARE_API_TOKEN",
          "PealSitePreviewEnv",
          "synthetic-cf-preview-token-01",
        );
        assertEnvSecret(
          "PealSitePreviewCloudflareAccountId",
          "CLOUDFLARE_ACCOUNT_ID",
          "PealSitePreviewEnv",
          "synthetic-cf-account-id-01",
        );

        // Whitespace-only model and Cloudflare config fall back cleanly to defaults
        const blankSecretsCompiled = yield* testGlobalStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              CLOUDFLARE_ACCOUNT_ID: "",
              CLOUDFLARE_API_TOKEN: "  ",
              PEAL_DRIFT_AGY_MODEL: "   ",
            }),
          ),
          Effect.scoped,
        );
        const blankIds = Object.keys(blankSecretsCompiled.resources);
        assert.equal(blankSecretsCompiled.output.driftAgyModel, "gemini-4-neon-high");
        assert.equal(blankSecretsCompiled.output.driftAgyRunnerEnabled, true);
        assert.isTrue(blankIds.includes("PealSitePreviewCloudflareToken"));
        assert.isTrue(blankIds.includes("PealSitePreviewCloudflareApiToken"));
        assert.isTrue(blankIds.includes("PealSitePreviewCloudflareAccountId"));

        // Invalid PEAL_DRIFT_GATE_MODE fails closed with ConfigError
        const invalidGateModeExit = yield* testGlobalStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              PEAL_DRIFT_GATE_MODE: "strict",
            }),
          ),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(invalidGateModeExit));
      }).pipe(Effect.asVoid),
  );
});
