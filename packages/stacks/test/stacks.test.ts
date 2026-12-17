import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as GitHub from "@alchemy.run/github";
import * as Stripe from "@alchemy.run/stripe";
import { describe, expect, it } from "@effect/vitest";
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
  expect(Predicate.isObject(rawProps), `Expected object Props for ${logicalId}`).toBe(true);

  return Predicate.isObject(rawProps) ? rawProps[key] : undefined;
};

describe("@peal/stacks EU-first Alchemy IaE definitions", () => {
  it("exports default and named Alchemy stacks for all 4 entrypoints with EU residency defaults", () => {
    expect([...stackNames]).toEqual(["app", "site", "telemetry", "global"]);

    expect(AppStackDefault).toBe(AppStack);
    expect(SiteStackDefault).toBe(SiteStack);
    expect(TelemetryStackDefault).toBe(TelemetryStack);
    expect(GlobalStackDefault).toBe(GlobalStack);

    expect(AppStack.stackName).toBe("PealApp");
    expect(SiteStack.stackName).toBe("PealSite");
    expect(TelemetryStack.stackName).toBe("PealTelemetry");
    expect(GlobalStack.stackName).toBe("PealGlobal");

    expect(PEAL_EU_RESIDENCY.cloudflareJurisdiction).toBe("eu");
    expect(PEAL_EU_RESIDENCY.cloudflareLocationHint).toBe("weur");
    expect(PEAL_EU_RESIDENCY.resendRegion).toBe("eu-west-1");
    expect(PEAL_EU_RESIDENCY.axiomEdgeDeployment).toBe("eu-central-1");
    expect(PEAL_EU_RESIDENCY.stripeHeadOfficeCountry).toBe("FR");
    expect(PEAL_EU_RESIDENCY.posthogHost).toBe("https://eu.i.posthog.com");
    expect(PEAL_EU_RESIDENCY.posthogApiHost).toBe("https://eu.posthog.com");
    expect(PEAL_EU_RESIDENCY.scalewayServerModel).toBe("Start-2-L");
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
        expect(loaded.stackName).toBe(expectedName);
      }
    }).pipe(Effect.provide(PlatformServices)),
  );

  it("uses remote Cloudflare state across all stacks with zero Alchemy.localState() calls", () => {
    const stackFiles = ["app.stack.ts", "site.stack.ts", "telemetry.stack.ts", "global.stack.ts"];

    for (const file of stackFiles) {
      const content = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
      expect(
        content.includes("localState("),
        `packages/stacks/src/${file} must use remote Cloudflare state instead of localState()`,
      ).toBe(false);
      expect(
        content.includes("export default "),
        `packages/stacks/src/${file} must default-export its Alchemy.Stack`,
      ).toBe(true);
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
    expect(Exit.isFailure(missingProdSecret)).toBe(true);

    const placeholderProdSecret = Effect.runSyncExit(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "BETTER_AUTH_SECRET",
      }).parse(placeholderProvider),
    );
    expect(Exit.isFailure(placeholderProdSecret)).toBe(true);

    const weakPgPassword = Effect.runSyncExit(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "PEAL_POSTGRES_PASSWORD",
      }).parse(placeholderProvider),
    );
    expect(Exit.isFailure(weakPgPassword)).toBe(true);

    const validSecret = Effect.runSync(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: true,
        name: "BETTER_AUTH_SECRET",
      }).parse(validProdProvider),
    );
    expect(Redacted.value(validSecret)).toBe("prod-secret-9f8e7d6c5b4a32109f8e7d6c5b4a3210");

    const devSecret = Effect.runSync(
      resolveStageSecret({
        devDefault: "dev-fallback",
        isProd: false,
        name: "BETTER_AUTH_SECRET",
      }).parse(emptyProvider),
    );
    expect(Redacted.value(devSecret)).toBe("dev-fallback");

    const missingProdHost = Effect.runSyncExit(resolveDockerSshEndpoint(true).parse(emptyProvider));
    expect(Exit.isFailure(missingProdHost)).toBe(true);

    const validProdHost = Effect.runSync(resolveDockerSshEndpoint(true).parse(validProdProvider));
    expect(validProdHost).toEqual(Option.some("host=ssh://deploy@scaleway-eu.peal.example"));

    const devHost = Effect.runSync(resolveDockerSshEndpoint(false).parse(emptyProvider));
    expect(devHost).toEqual(Option.none());

    const invalidSchemeHost = Effect.runSyncExit(
      resolveDockerSshEndpoint(true).parse(badDockerSchemeProvider),
    );
    expect(Exit.isFailure(invalidSchemeHost)).toBe(true);

    const passwordSshHost = Effect.runSyncExit(
      resolveDockerSshEndpoint(false).parse(passwordDockerSshProvider),
    );
    expect(Exit.isFailure(passwordSshHost)).toBe(true);

    expect(normalizeDockerSshEndpoint("host=ssh://deploy@host")).toBe("host=ssh://deploy@host");

    const missingProdStripe = Effect.runSyncExit(
      resolveStageProviderSecret({ isProd: true, name: "STRIPE_API_KEY" }).parse(emptyProvider),
    );
    expect(Exit.isFailure(missingProdStripe)).toBe(true);

    const devStripe = Effect.runSync(
      resolveStageProviderSecret({ isProd: false, name: "STRIPE_API_KEY" }).parse(emptyProvider),
    );
    expect(devStripe).toEqual(Option.none());
  });

  it("URL-encodes special characters in Postgres DATABASE_URL passwords", () => {
    const url = buildPostgresUrl({
      database: "peal",
      host: "postgres",
      password: Redacted.make("p@ss:w/rd#1?2+3%4"),
      user: "peal",
    });

    const parsed = new URL(Redacted.value(url));
    expect(parsed.protocol).toBe("postgres:");
    expect(parsed.hostname).toBe("postgres");
    expect(parsed.port).toBe("5432");
    expect(parsed.username).toBe("peal");
    expect(decodeURIComponent(parsed.password)).toBe("p@ss:w/rd#1?2+3%4");
    expect(parsed.pathname).toBe("/peal");
  });

  it.live("resolves SiteStack rootDir relative to import.meta.url and serves static 404.html", () =>
    Effect.gen(function* () {
      const siteDir = decodeURIComponent(new URL("../../site", import.meta.url).pathname);
      expect(existsSync(resolve(siteDir, "package.json"))).toBe(true);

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
      expect(Predicate.isObject(assetsProp)).toBe(true);

      if (Predicate.isObject(assetsProp)) {
        expect(assetsProp["notFoundHandling"]).toBe("404-page");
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
        expect(devIds.includes("PealDockerHost")).toBe(true);
        expect(devIds.includes("PealMediaBucket")).toBe(true);
        expect(devIds.includes("PealMediaS3Token")).toBe(true);
        expect(devIds.includes("PealPostgres")).toBe(true);
        expect(devIds.includes("PealServer")).toBe(true);
        expect(devIds.includes("PealCloudflared")).toBe(true);
        expect(devIds.includes("PealTunnel")).toBe(true);
        expect(devIds.includes("PealTunnelConfig")).toBe(true);
        expect(devIds.includes("PealApiDns")).toBe(true);
        expect(devIds.includes("PealAppDns")).toBe(true);
        expect(
          devIds.includes("PealStripeTaxSettings"),
          "non-prod stages must not contend on account-global Stripe.TaxSettings",
        ).toBe(false);
        expect(devIds.includes("PealPublishQueue")).toBe(false);
        expect(devIds.includes("PealPublishDlq")).toBe(false);

        // Local staging defaults must not collide with ServerConfig's rejected dev placeholders
        const devSrvEnv = readProp(devCompiled.resources, "PealServer", "environment");
        expect(Predicate.isObject(devSrvEnv)).toBe(true);

        if (Predicate.isObject(devSrvEnv)) {
          const devAuth = devSrvEnv["BETTER_AUTH_SECRET"];
          const devEnc = devSrvEnv["PEAL_ENCRYPTION_KEY"];
          expect(Redacted.isRedacted(devAuth)).toBe(true);
          expect(Redacted.isRedacted(devEnc)).toBe(true);

          if (Redacted.isRedacted(devAuth)) {
            const raw = Redacted.value(devAuth);
            expect(Predicate.isString(raw)).toBe(true);

            if (Predicate.isString(raw)) {
              expect(raw.length).toBeGreaterThanOrEqual(32);
              expect(raw).not.toBe("dev-only-better-auth-secret-replace-in-production");
            }
          }

          if (Redacted.isRedacted(devEnc)) {
            const raw = Redacted.value(devEnc);
            expect(Predicate.isString(raw)).toBe(true);

            if (Predicate.isString(raw)) {
              expect(raw.length).toBeGreaterThanOrEqual(32);
              expect(raw).not.toBe("dev-only-encryption-key-replace-in-production");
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
        expect(Exit.isFailure(remoteStagingMissingSecrets)).toBe(true);

        // Prod stage fails closed when secrets or PEAL_DOCKER_SSH_HOST are missing
        const prodMissingExit = yield* testAppStack.pipe(
          Effect.provide(makeTestHarness("prod", {})),
          Effect.scoped,
          Effect.exit,
        );
        expect(Exit.isFailure(prodMissingExit)).toBe(true);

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
        expect(prodIds.includes("PealStripeTaxSettings")).toBe(true);
        expect(prodCompiled.resources["PealPostgresData"]?.RemovalPolicy).toBe("protect");
        expect(prodCompiled.resources["PealMediaBucket"]?.RemovalPolicy).toBe("protect");

        expect(readProp(prodCompiled.resources, "PealPostgres", "start")).toBe(true);
        expect(readProp(prodCompiled.resources, "PealPostgres", "healthcheck")).toBeDefined();
        expect(readProp(prodCompiled.resources, "PealServer", "start")).toBe(true);
        expect(readProp(prodCompiled.resources, "PealServer", "healthcheck")).toBeDefined();
        expect(readProp(prodCompiled.resources, "PealServer", "ports")).toBeUndefined();
        expect(readProp(prodCompiled.resources, "PealCloudflared", "start")).toBe(true);
        const r2Cors = readProp(prodCompiled.resources, "PealMediaBucket", "cors");
        expect(Array.isArray(r2Cors) && r2Cors.length > 0).toBe(true);

        const srvEnv = readProp(prodCompiled.resources, "PealServer", "environment");
        expect(Predicate.isObject(srvEnv)).toBe(true);

        if (Predicate.isObject(srvEnv)) {
          expect(srvEnv["S3_ENDPOINT"]).toBeDefined();
          expect(srvEnv["S3_ACCESS_KEY_ID"]).toBeDefined();
          expect(srvEnv["S3_SECRET_ACCESS_KEY"]).toBeDefined();
          expect(srvEnv["STRIPE_PRICE_PRO"]).toBeDefined();
          expect(srvEnv["STRIPE_PRICE_AGENCY"]).toBeDefined();
          expect(srvEnv["STRIPE_PRICE_SCALE"]).toBeDefined();
          expect(srvEnv["STRIPE_WEBHOOK_SECRET"]).toBeDefined();
          expect(srvEnv["STRIPE_API_KEY"]).toBeDefined();
          expect(srvEnv["RESEND_API_KEY"]).toBeDefined();
          expect(srvEnv["POSTHOG_API_HOST"]).toBe("https://eu.posthog.com");
          expect(srvEnv["PEAL_API_URL"]).toBe("https://api.peal.social");
          expect(srvEnv["PEAL_APP_URL"]).toBe("https://app.peal.social");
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

      expect(
        Output.isOutput(readProp(compiled.resources, "OtelIngestToken", "datasetCapabilities")),
      ).toBe(true);
    }).pipe(Effect.asVoid),
  );

  it.live("configures GlobalStack SDK repos with autoInit and Apache-2.0 license templates", () =>
    Effect.gen(function* () {
      const testGlobalStack = Alchemy.Stack(
        "PealGlobal",
        {
          providers: GitHub.providers(),
          state: Alchemy.inMemoryState(),
        },
        globalStackProgram,
      );

      const compiled = yield* testGlobalStack.pipe(
        Effect.provide(makeTestHarness("prod", {})),
        Effect.scoped,
      );

      for (const id of ["PealTypeScriptSdkRepo", "PealPythonSdkRepo"]) {
        expect(readProp(compiled.resources, id, "autoInit")).toBe(true);
        expect(readProp(compiled.resources, id, "licenseTemplate")).toBe("apache-2.0");
      }
    }).pipe(Effect.asVoid),
  );
});
