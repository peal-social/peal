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
import { AuthProvidersLive } from "alchemy/Auth";
import * as Drift from "alchemy/Drift";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import AppStackDefault, { AppStack, appStackProgram } from "../src/app.stack.ts";
import CloudStackDefault, { CloudStack } from "../src/cloud.stack.ts";
import GlobalStackDefault, { GlobalStack, globalStackProgram } from "../src/global.stack.ts";
import {
  buildPostgresUrl,
  normalizeDockerSshEndpoint,
  PEAL_EU_RESIDENCY,
  resolveDockerSshEndpoint,
  resolveServerImage,
  resolveStageProviderSecret,
  resolveStageSecret,
  stackNames,
} from "../src/index.ts";
import { BACKUP_LOCK_DAYS, BACKUP_RETENTION_DAYS } from "../src/postgres-backup.ts";
import SiteStackDefault, { SiteStack, siteStackProgram } from "../src/site.stack.ts";
import TelemetryStackDefault, {
  BACKUP_MISSING_RANGE_MINUTES,
  OVERDUE_POSTS_LOG_BODY,
  TELEMETRY_STACK_NAME,
  TelemetryStack,
  telemetryAxiomProviders,
  telemetryStackProgram,
} from "../src/telemetry.stack.ts";
import UptimeStackDefault, {
  buildMonitorConfig,
  buildStatusConfig,
  buildUptimeCaddyfile,
  CADDY_BASE_IMAGE,
  encodeLogoDataUri,
  GATUS_BASE_IMAGE,
  SITE_FAVICON_PATH,
  UPTIME_STATUS_BUTTONS,
  UPTIME_STATUS_CSS,
  UptimeStack,
  uptimeStackProgram,
} from "../src/uptime.stack.ts";
import {
  makeTestHarness,
  readProp,
  STAGE_SECRETS,
  upstreamResourceIds,
} from "./support/harness.ts";

const assertValidStripeBillingPortals = (
  stageLabel: string,
  resources: Record<string, Alchemy.ResourceLike>,
) => {
  const expectedPriceIds = [
    "PealAgencyPlanPrice",
    "PealProPlanPrice",
    "PealScalePlanPrice",
  ] as const;

  for (const priceId of expectedPriceIds) {
    const planName = priceId.slice("Peal".length, -"PlanPrice".length);
    const productId = `Peal${planName}Product`;
    assert.deepEqual(
      upstreamResourceIds(readProp(resources, { key: "product", logicalId: priceId })),
      [productId],
    );
    // Buyers see this at checkout, so it has to say which plan they are paying for.
    assert.equal(
      readProp(resources, { key: "description", logicalId: productId }),
      `${planName} plan`,
    );
    // Managed Payments refuses to sell a product without an eligible tax code.
    assert.equal(readProp(resources, { key: "taxCode", logicalId: productId }), "txcd_10103001");
    assert.equal(
      readProp(resources, { key: "taxBehavior", logicalId: priceId }),
      "exclusive",
      `${stageLabel}: VAT must be added to ${priceId}, not taken out of it`,
    );
  }

  // The server raises the Scale quantity to the account count, so a flat unit price would overcharge.
  assert.isUndefined(readProp(resources, { key: "unitAmount", logicalId: "PealScalePlanPrice" }));
  assert.equal(
    readProp(resources, { key: "tiersMode", logicalId: "PealScalePlanPrice" }),
    "graduated",
  );
  assert.deepEqual(readProp(resources, { key: "tiers", logicalId: "PealScalePlanPrice" }), [
    { flatAmount: 9900, unitAmount: 0, upTo: 100 },
    { unitAmount: 100, upTo: "inf" },
  ]);

  const portalResources = Object.entries(resources).filter(
    ([, resource]) => resource.Type === "Stripe.BillingPortalConfiguration",
  );
  const enabledPortalCoveredPrices: string[] = [];
  let enabledPortalCount = 0;

  for (const [logicalId, resource] of portalResources) {
    const rawProps: unknown = resource.Props;
    assert.isTrue(Predicate.isObject(rawProps), `${stageLabel}: Expected Props for ${logicalId}`);
    if (!Predicate.isObject(rawProps)) {
      continue;
    }

    const features = rawProps["features"];
    assert.isTrue(
      Predicate.isObject(features),
      `${stageLabel}: Expected features for ${logicalId}`,
    );
    if (!Predicate.isObject(features)) {
      continue;
    }

    const subUpdate = features["subscriptionUpdate"];
    if (!Predicate.isObject(subUpdate) || subUpdate["enabled"] !== true) {
      continue;
    }

    enabledPortalCount += 1;
    const products = subUpdate["products"];
    assert.isTrue(
      Array.isArray(products),
      `${stageLabel}: ${logicalId} must list products when subscriptionUpdate is enabled`,
    );
    if (!Array.isArray(products)) {
      continue;
    }

    const seenKeys = new Set<string>();
    for (const entry of products) {
      assert.isTrue(
        Predicate.isObject(entry),
        `${stageLabel}: ${logicalId} product entry must be an object`,
      );
      if (!Predicate.isObject(entry)) {
        continue;
      }

      const rawPrices = entry["prices"];
      const priceLogicalIds = Array.isArray(rawPrices)
        ? rawPrices.flatMap((priceRef) => upstreamResourceIds(priceRef))
        : upstreamResourceIds(rawPrices);
      assert.isAbove(
        priceLogicalIds.length,
        0,
        `${stageLabel}: ${logicalId} product entry must reference at least one Stripe.Price`,
      );

      for (const priceLogicalId of priceLogicalIds) {
        const productIds = upstreamResourceIds(
          readProp(resources, { key: "product", logicalId: priceLogicalId }),
        );
        const currency = readProp(resources, { key: "currency", logicalId: priceLogicalId });
        const recurring = readProp(resources, { key: "recurring", logicalId: priceLogicalId });
        const interval = Predicate.isObject(recurring) ? recurring["interval"] : undefined;

        assert.equal(productIds.length, 1, `${stageLabel}: ${priceLogicalId} must have 1 product`);
        assert.isTrue(Predicate.isString(currency), `${stageLabel}: ${priceLogicalId} currency`);
        assert.isTrue(Predicate.isString(interval), `${stageLabel}: ${priceLogicalId} interval`);

        const uniquenessKey = `${productIds[0] ?? ""}|${String(currency)}|${String(interval)}`;
        assert.isFalse(
          seenKeys.has(uniquenessKey),
          `${stageLabel}: ${logicalId} offers multiple prices with the same product|currency|interval (${uniquenessKey})`,
        );
        seenKeys.add(uniquenessKey);
        enabledPortalCoveredPrices.push(`${logicalId}:${priceLogicalId}`);

        // Confirmed against Stripe: "quantity" in the allowed updates lets Peal's link set it. An
        // adjustable quantity would let customers edit it, and Stripe refuses a maximum of 1.
        assert.isUndefined(
          entry["adjustableQuantity"],
          `${stageLabel}: ${logicalId} must not let customers edit the quantity`,
        );
      }
    }
  }

  assert.equal(
    enabledPortalCount,
    3,
    `${stageLabel}: expected exactly 3 enabled plan-switch BillingPortalConfigurations`,
  );
  assert.deepEqual(
    enabledPortalCoveredPrices.toSorted(),
    [
      "PealSwitchToAgencyPortal:PealAgencyPlanPrice",
      "PealSwitchToProPortal:PealProPlanPrice",
      "PealSwitchToScalePortal:PealScalePlanPrice",
    ],
    `${stageLabel}: enabled plan-switch portals must each point at their matching paid plan price`,
  );

  assert.isUndefined(
    resources["PealBillingPortal"],
    `${stageLabel}: legacy PealBillingPortal logical ID must be absent`,
  );
  const customerFeatures = readProp(resources, {
    key: "features",
    logicalId: "PealCustomerPortal",
  });
  assert.isTrue(Predicate.isObject(customerFeatures));
  if (Predicate.isObject(customerFeatures)) {
    assert.deepEqual(customerFeatures["subscriptionUpdate"], { enabled: false });
  }

  const srvEnv = readProp(resources, { key: "environment", logicalId: "PealServer" });
  assert.isTrue(Predicate.isObject(srvEnv));
  if (Predicate.isObject(srvEnv)) {
    assert.deepEqual(upstreamResourceIds(srvEnv["STRIPE_BILLING_PORTAL_CONFIGURATION"]), [
      "PealCustomerPortal",
    ]);
    assert.deepEqual(upstreamResourceIds(srvEnv["STRIPE_PORTAL_SWITCH_PRO"]), [
      "PealSwitchToProPortal",
    ]);
    assert.deepEqual(upstreamResourceIds(srvEnv["STRIPE_PORTAL_SWITCH_AGENCY"]), [
      "PealSwitchToAgencyPortal",
    ]);
    assert.deepEqual(upstreamResourceIds(srvEnv["STRIPE_PORTAL_SWITCH_SCALE"]), [
      "PealSwitchToScalePortal",
    ]);
  }
};

describe("@peal/stacks EU-first Alchemy IaE definitions", () => {
  it("exports default and named Alchemy stacks for all 6 entrypoints with EU residency defaults", () => {
    assert.deepEqual([...stackNames], ["app", "cloud", "site", "telemetry", "global", "uptime"]);

    assert.strictEqual(AppStackDefault, AppStack);
    assert.strictEqual(CloudStackDefault, CloudStack);
    assert.strictEqual(SiteStackDefault, SiteStack);
    assert.strictEqual(TelemetryStackDefault, TelemetryStack);
    assert.strictEqual(GlobalStackDefault, GlobalStack);
    assert.strictEqual(UptimeStackDefault, UptimeStack);

    assert.equal(AppStack.stackName, "PealApp");
    assert.equal(CloudStack.stackName, "PealCloud");
    assert.equal(SiteStack.stackName, "PealSite");
    assert.equal(TelemetryStack.stackName, "PealTelemetry");
    assert.equal(GlobalStack.stackName, "PealGlobal");
    assert.equal(UptimeStack.stackName, "PealUptime");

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
        ["cloud.stack.ts", "PealCloud"],
        ["site.stack.ts", "PealSite"],
        ["telemetry.stack.ts", "PealTelemetry"],
        ["global.stack.ts", "PealGlobal"],
        ["uptime.stack.ts", "PealUptime"],
      ] as const;

      for (const [file, expectedName] of entrypoints) {
        const loaded = yield* Alchemist.importStack(resolve(import.meta.dirname, "../src", file));
        assert.equal(loaded.stackName, expectedName);
      }
    }).pipe(Effect.provide(PlatformServices)),
  );

  it("uses remote Cloudflare state across all stacks with zero Alchemy.localState() calls", () => {
    const stackFiles = [
      "app.stack.ts",
      "cloud.stack.ts",
      "site.stack.ts",
      "telemetry.stack.ts",
      "global.stack.ts",
      "uptime.stack.ts",
    ];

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

  it("enforces fail-closed secrets in every stage and a remote Docker SSH host in prod", () => {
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
        name: "BETTER_AUTH_SECRET",
      }).parse(emptyProvider),
    );
    assert.isTrue(Exit.isFailure(missingProdSecret));

    const placeholderProdSecret = Effect.runSyncExit(
      resolveStageSecret({
        name: "BETTER_AUTH_SECRET",
      }).parse(placeholderProvider),
    );
    assert.isTrue(Exit.isFailure(placeholderProdSecret));

    const weakPgPassword = Effect.runSyncExit(
      resolveStageSecret({
        name: "PEAL_POSTGRES_PASSWORD",
      }).parse(placeholderProvider),
    );
    assert.isTrue(Exit.isFailure(weakPgPassword));

    const validSecret = Effect.runSync(
      resolveStageSecret({
        name: "BETTER_AUTH_SECRET",
      }).parse(validProdProvider),
    );
    assert.equal(Redacted.value(validSecret), "prod-secret-9f8e7d6c5b4a32109f8e7d6c5b4a3210");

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

  it("enforces immutable digest or explicit non-latest tag for PEAL_SERVER_IMAGE in prod while keeping dev default", () => {
    const sampleDigest =
      "ghcr.io/peal-social/peal@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const taggedDigest =
      "ghcr.io/peal-social/peal:v1.2.3@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    // Non-prod keeps the default when unset and accepts explicit values
    assert.equal(
      Effect.runSync(resolveServerImage(false).parse(ConfigProvider.fromUnknown({}))),
      "ghcr.io/peal-social/peal:latest",
    );
    assert.equal(
      Effect.runSync(
        resolveServerImage(false).parse(
          ConfigProvider.fromUnknown({ PEAL_SERVER_IMAGE: "  peal-dev:local  " }),
        ),
      ),
      "peal-dev:local",
    );

    // Prod fails closed when unset, empty, untagged, :latest, or malformed digest
    const rejectedProdConfigs: readonly Record<string, string>[] = [
      {},
      { PEAL_SERVER_IMAGE: "   " },
      { PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal" },
      { PEAL_SERVER_IMAGE: "registry.example.com:5000/peal-social/peal" },
      { PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:latest" },
      { PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:LATEST" },
      {
        PEAL_SERVER_IMAGE:
          "ghcr.io/peal-social/peal:latest@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      },
      { PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal@sha256:not-a-valid-hex-digest" },
      { PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3 extra" },
    ];

    for (const env of rejectedProdConfigs) {
      const exit = Effect.runSyncExit(
        resolveServerImage(true).parse(ConfigProvider.fromUnknown(env)),
      );
      assert.isTrue(
        Exit.isFailure(exit),
        `Expected prod resolveServerImage to reject ${JSON.stringify(env)}`,
      );
    }

    // Prod accepts immutable @sha256: digests and explicit non-latest release tags
    for (const validImage of [
      sampleDigest,
      "ghcr.io/peal-social/peal:v1.2.3",
      taggedDigest,
      "registry.example.com:5000/peal-social/peal:v1.2.3",
    ]) {
      const resolved = Effect.runSync(
        resolveServerImage(true).parse(
          ConfigProvider.fromUnknown({ PEAL_SERVER_IMAGE: validImage }),
        ),
      );
      assert.equal(resolved, validImage);
    }
  });

  it("declares drift scripts for all 6 stacks and pins base images + /readyz healthchecks", () => {
    const pkgRaw: unknown = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"),
    );
    assert.isTrue(Predicate.isObject(pkgRaw));

    if (Predicate.isObject(pkgRaw)) {
      const scripts = pkgRaw["scripts"];
      assert.isTrue(Predicate.isObject(scripts));

      if (Predicate.isObject(scripts)) {
        assert.equal(scripts["drift:app"], "alchemy drift --config src/app.stack.ts");
        assert.equal(scripts["drift:cloud"], "alchemy drift --config src/cloud.stack.ts");
        assert.equal(scripts["drift:global"], "alchemy drift --config src/global.stack.ts");
        assert.equal(scripts["drift:site"], "alchemy drift --config src/site.stack.ts");
        assert.equal(scripts["drift:telemetry"], "alchemy drift --config src/telemetry.stack.ts");
        assert.equal(scripts["drift:uptime"], "alchemy drift --config src/uptime.stack.ts");
        assert.equal(scripts["plan:cloud"], "alchemy plan --config src/cloud.stack.ts");
        assert.equal(scripts["deploy:cloud"], "alchemy deploy --config src/cloud.stack.ts");
        assert.equal(scripts["plan:uptime"], "alchemy plan --config src/uptime.stack.ts");
        assert.equal(scripts["deploy:uptime"], "alchemy deploy --config src/uptime.stack.ts");
      }
    }

    const dockerfile = readFileSync(resolve(import.meta.dirname, "../../../Dockerfile"), "utf8");
    const fromOvenLines = dockerfile
      .split("\n")
      .filter((line) => line.startsWith("FROM oven/bun:"));
    assert.isAtLeast(fromOvenLines.length, 2);

    for (const line of fromOvenLines) {
      assert.isTrue(
        /@sha256:[a-f0-9]{64}\b/u.test(line),
        `Dockerfile base image must pin an immutable @sha256: digest: ${line}`,
      );
    }

    assert.isTrue(dockerfile.includes("http://127.0.0.1:3001/readyz"));
    assert.isFalse(dockerfile.includes("http://127.0.0.1:3001/healthz"));

    const compose = readFileSync(
      resolve(import.meta.dirname, "../../../docker-compose.yaml"),
      "utf8",
    );
    assert.isTrue(
      /image:\s+postgres:18@sha256:[a-f0-9]{64}\b/u.test(compose),
      "docker-compose.yaml postgres image must pin an immutable @sha256: digest",
    );
    assert.isTrue(compose.includes("http://127.0.0.1:3001/readyz"));
    assert.isFalse(compose.includes("http://127.0.0.1:3001/healthz"));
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

        const assetsProp = readProp(compiled.resources, { key: "assets", logicalId: "Site" });
        assert.isTrue(Predicate.isObject(assetsProp));

        if (Predicate.isObject(assetsProp)) {
          assert.equal(assetsProp["htmlHandling"], "drop-trailing-slash");
          assert.equal(assetsProp["notFoundHandling"], "404-page");
        }

        assert.equal(
          readProp(compiled.resources, { key: "domain", logicalId: "Site" }),
          "peal.social",
        );
        assert.equal(readProp(compiled.resources, { key: "workersDev", logicalId: "Site" }), false);

        const sourceProp = readProp(compiled.resources, { key: "source", logicalId: "Site" });
        assert.isTrue(Predicate.isObject(sourceProp));

        if (Predicate.isObject(sourceProp)) {
          const sourceOptions = sourceProp["options"];
          assert.isTrue(Predicate.isObject(sourceOptions));
          if (Predicate.isObject(sourceOptions)) {
            assert.equal(sourceOptions["prerenderEnvironment"], "node");
            const astroOptions = sourceOptions["astro"];
            assert.isTrue(Predicate.isObject(astroOptions));
            if (Predicate.isObject(astroOptions)) {
              assert.equal(astroOptions["output"], "static");
              assert.equal(astroOptions["site"], "https://peal.social");
              assert.equal(astroOptions["trailingSlash"], "never");
            }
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

        // Non-prod stage evaluates with its own secrets and omits account-global Stripe.TaxSettings
        const devCompiled = yield* testAppStack.pipe(
          Effect.provide(makeTestHarness("staging", STAGE_SECRETS)),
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
        assertValidStripeBillingPortals("staging", devCompiled.resources);

        // Staging must not collide with ServerConfig's rejected dev placeholders
        // and must pin per-stage Axiom datasets so NODE_ENV=production never routes to peal-prod-*.
        const devSrvEnv = readProp(devCompiled.resources, {
          key: "environment",
          logicalId: "PealServer",
        });
        assert.isTrue(Predicate.isObject(devSrvEnv));

        if (Predicate.isObject(devSrvEnv)) {
          assert.equal(devSrvEnv["AXIOM_TRACES_DATASET"], "peal-staging-traces");
          assert.equal(devSrvEnv["AXIOM_LOGS_DATASET"], "peal-staging-logs");
          assert.equal(devSrvEnv["AXIOM_METRICS_DATASET"], "peal-staging-metrics");
          assert.isUndefined(devSrvEnv["AXIOM_API_TOKEN"]);
          assert.isUndefined(devSrvEnv["AXIOM_OTLP_ENDPOINT"]);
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

        const prodBaseSecrets = {
          AXIOM_API_TOKEN: "xaat-synthetic-prod-token-0123456789",
          AXIOM_OTLP_ENDPOINT: "https://eu-central-1.aws.edge.axiom.co",
          BETTER_AUTH_SECRET: "prod-better-auth-secret-0123456789abcdef",
          PEAL_DOCKER_SSH_HOST: "ssh://deploy@scaleway-eu.peal.example",
          PEAL_ENCRYPTION_KEY: "prod-encryption-key-0123456789abcdef",
          PEAL_POSTGRES_PASSWORD: "prod-pg-p@ss:word/123456",
          RESEND_API_KEY: "re_test_synthetic_peal_stacks_01",
          STRIPE_API_KEY: "sk_test_synthetic_peal_stacks_01",
        };

        // Staging must reject any override targeting peal-prod-* or legacy peal-production-* datasets (case-insensitive)
        for (const forbiddenDataset of [
          "peal-prod-traces",
          "PEAL-PROD-LOGS",
          "peal-production-traces",
          "Peal-Production-Metrics",
        ]) {
          const stagingProdDatasetExit = yield* testAppStack.pipe(
            Effect.provide(
              makeTestHarness("staging", {
                ...STAGE_SECRETS,
                AXIOM_TRACES_DATASET: forbiddenDataset,
              }),
            ),
            Effect.scoped,
            Effect.exit,
          );
          assert.isTrue(
            Exit.isFailure(stagingProdDatasetExit),
            `Expected staging to reject production dataset override "${forbiddenDataset}"`,
          );
        }

        // Prod stage fails closed when neither TelemetryStack state nor Axiom deploy env is set
        const {
          AXIOM_API_TOKEN: _omitToken,
          AXIOM_OTLP_ENDPOINT: _omitEndpoint,
          ...prodWithoutAxiom
        } = prodBaseSecrets;
        const prodMissingAxiomExit = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodWithoutAxiom,
              PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
            }),
          ),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(prodMissingAxiomExit));

        // Partial Axiom deploy env (token without endpoint) or non-HTTPS endpoint fails closed
        const prodPartialAxiomExit = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodWithoutAxiom,
              AXIOM_API_TOKEN: "xaat-synthetic-prod-token-0123456789",
              PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
            }),
          ),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(prodPartialAxiomExit));

        const prodHttpAxiomExit = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodBaseSecrets,
              AXIOM_OTLP_ENDPOINT: "http://eu-central-1.aws.edge.axiom.co",
              PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
            }),
          ),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(prodHttpAxiomExit));

        // Prod stage fails closed when PEAL_SERVER_IMAGE is unset or uses :latest
        const prodUnsetImageExit = yield* testAppStack.pipe(
          Effect.provide(makeTestHarness("prod", prodBaseSecrets)),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(prodUnsetImageExit));

        const prodLatestImageExit = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodBaseSecrets,
              PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:latest",
            }),
          ),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(prodLatestImageExit));

        // Prod stage accepts explicit non-latest release tags (e.g. v1.2.3)
        const prodTaggedCompiled = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodBaseSecrets,
              PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
            }),
          ),
          Effect.scoped,
        );
        assert.equal(
          readProp(prodTaggedCompiled.resources, { key: "image", logicalId: "PealServer" }),
          "ghcr.io/peal-social/peal:v1.2.3",
        );

        const prodPinnedServerImage =
          "ghcr.io/peal-social/peal@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

        // Prod stage compiles cleanly with real secrets, Scaleway SSH host, and pinned @sha256: image
        const prodCompiled = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodBaseSecrets,
              PEAL_SERVER_IMAGE: prodPinnedServerImage,
            }),
          ),
          Effect.scoped,
        );

        const prodIds = Object.keys(prodCompiled.resources);
        assert.isTrue(prodIds.includes("PealStripeTaxSettings"));
        assert.equal(prodCompiled.resources["PealPostgresData"]?.RemovalPolicy, "protect");
        assert.equal(prodCompiled.resources["PealMediaBucket"]?.RemovalPolicy, "protect");

        assert.equal(
          readProp(prodCompiled.resources, { key: "start", logicalId: "PealPostgres" }),
          true,
        );
        assert.isDefined(
          readProp(prodCompiled.resources, { key: "healthcheck", logicalId: "PealPostgres" }),
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "init", logicalId: "PealPostgres" }),
          true,
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "stopTimeout", logicalId: "PealPostgres" }),
          "60 seconds",
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "noNewPrivileges", logicalId: "PealPostgres" }),
          true,
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "capDrop", logicalId: "PealPostgres" }),
          ["ALL"],
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "capAdd", logicalId: "PealPostgres" }),
          ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"],
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "logDriver", logicalId: "PealPostgres" }),
          "json-file",
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "logOptions", logicalId: "PealPostgres" }),
          {
            "max-file": "5",
            "max-size": "25m",
          },
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "memory", logicalId: "PealPostgres" }),
          "8g",
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "pidsLimit", logicalId: "PealPostgres" }),
          512,
        );
        const pgImage = readProp(prodCompiled.resources, {
          key: "image",
          logicalId: "PealPostgres",
        });
        assert.isTrue(
          Predicate.isString(pgImage) && /^postgres:18@sha256:[a-f0-9]{64}$/u.test(pgImage),
        );

        assert.equal(
          readProp(prodCompiled.resources, { key: "start", logicalId: "PealServer" }),
          true,
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "image", logicalId: "PealServer" }),
          prodPinnedServerImage,
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "init", logicalId: "PealServer" }),
          true,
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "stopTimeout", logicalId: "PealServer" }),
          "30 seconds",
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "noNewPrivileges", logicalId: "PealServer" }),
          true,
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "capDrop", logicalId: "PealServer" }),
          ["ALL"],
        );
        assert.isUndefined(
          readProp(prodCompiled.resources, { key: "capAdd", logicalId: "PealServer" }),
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "logDriver", logicalId: "PealServer" }),
          "json-file",
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "logOptions", logicalId: "PealServer" }),
          {
            "max-file": "5",
            "max-size": "25m",
          },
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "memory", logicalId: "PealServer" }),
          "4g",
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "pidsLimit", logicalId: "PealServer" }),
          512,
        );
        const serverHealthcheck = readProp(prodCompiled.resources, {
          key: "healthcheck",
          logicalId: "PealServer",
        });
        assert.isTrue(Predicate.isObject(serverHealthcheck));
        if (Predicate.isObject(serverHealthcheck)) {
          const command = serverHealthcheck["cmd"];
          assert.isTrue(
            Array.isArray(command) && command.some((arg) => String(arg).includes("/readyz")),
          );
          assert.isFalse(
            Array.isArray(command) && command.some((arg) => String(arg).includes("/healthz")),
          );
        }
        assert.isUndefined(
          readProp(prodCompiled.resources, { key: "ports", logicalId: "PealServer" }),
        );

        assert.equal(
          readProp(prodCompiled.resources, { key: "start", logicalId: "PealCloudflared" }),
          true,
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "init", logicalId: "PealCloudflared" }),
          true,
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "stopTimeout", logicalId: "PealCloudflared" }),
          "30 seconds",
        );
        assert.equal(
          readProp(prodCompiled.resources, {
            key: "noNewPrivileges",
            logicalId: "PealCloudflared",
          }),
          true,
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "capDrop", logicalId: "PealCloudflared" }),
          ["ALL"],
        );
        assert.isUndefined(
          readProp(prodCompiled.resources, { key: "capAdd", logicalId: "PealCloudflared" }),
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "logDriver", logicalId: "PealCloudflared" }),
          "json-file",
        );
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "logOptions", logicalId: "PealCloudflared" }),
          {
            "max-file": "5",
            "max-size": "25m",
          },
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "memory", logicalId: "PealCloudflared" }),
          "512m",
        );
        assert.equal(
          readProp(prodCompiled.resources, { key: "pidsLimit", logicalId: "PealCloudflared" }),
          128,
        );
        const cloudflaredLabels = readProp(prodCompiled.resources, {
          key: "labels",
          logicalId: "PealCloudflared",
        });
        assert.isTrue(Predicate.isObject(cloudflaredLabels));
        if (Predicate.isObject(cloudflaredLabels)) {
          assert.isUndefined(cloudflaredLabels["peal.server-container-id"]);
          assert.equal(cloudflaredLabels["peal.stage"], "prod");
          assert.isDefined(cloudflaredLabels["peal.tunnel-id"]);
        }
        const cfImage = readProp(prodCompiled.resources, {
          key: "image",
          logicalId: "PealCloudflared",
        });
        assert.isTrue(
          Predicate.isString(cfImage) &&
            /^cloudflare\/cloudflared:2026\.2\.0@sha256:[a-f0-9]{64}$/u.test(cfImage),
        );
        const r2Cors = readProp(prodCompiled.resources, {
          key: "cors",
          logicalId: "PealMediaBucket",
        });
        const uploadRules = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              allowedHeaders: Schema.Array(Schema.String),
              allowedMethods: Schema.Array(Schema.String),
            }),
          ),
        )(r2Cors).filter((rule) => rule.allowedMethods.includes("PUT"));
        // The browser asks the bucket about each of these before it sends a file.
        assert.includeMembers(
          uploadRules.flatMap((rule) => rule.allowedHeaders),
          ["content-type", "content-length", "if-none-match"],
        );

        // Networks download media from the address the server hands out.
        assert.deepEqual(
          readProp(prodCompiled.resources, { key: "domains", logicalId: "PealMediaBucket" }),
          [{ minTLS: "1.2", name: "media.peal.social" }],
        );

        const srvEnv = readProp(prodCompiled.resources, {
          key: "environment",
          logicalId: "PealServer",
        });
        assert.isTrue(Predicate.isObject(srvEnv));

        if (Predicate.isObject(srvEnv)) {
          assert.equal(srvEnv["S3_PUBLIC_BASE_URL"], "https://media.peal.social");
          assert.equal(
            srvEnv["TIKTOK_REDIRECT_URI"],
            "https://app.peal.social/connect/tiktok/callback",
          );
          assert.isDefined(srvEnv["S3_ENDPOINT"]);
          assert.isDefined(srvEnv["S3_ACCESS_KEY_ID"]);
          assert.isDefined(srvEnv["S3_SECRET_ACCESS_KEY"]);
          assert.isDefined(srvEnv["STRIPE_BILLING_PORTAL_CONFIGURATION"]);
          assert.isDefined(srvEnv["STRIPE_PORTAL_SWITCH_PRO"]);
          assert.isDefined(srvEnv["STRIPE_PORTAL_SWITCH_AGENCY"]);
          assert.isDefined(srvEnv["STRIPE_PORTAL_SWITCH_SCALE"]);
          assert.isDefined(srvEnv["STRIPE_PRICE_PRO"]);
          assert.isDefined(srvEnv["STRIPE_PRICE_AGENCY"]);
          assert.isDefined(srvEnv["STRIPE_PRICE_SCALE"]);
          assert.isDefined(srvEnv["STRIPE_WEBHOOK_SECRET"]);
          assert.isDefined(srvEnv["STRIPE_API_KEY"]);
          assert.isDefined(srvEnv["RESEND_API_KEY"]);
          assert.isUndefined(srvEnv["RESEND_WEBHOOK_SECRET"]);
          assert.equal(srvEnv["POSTHOG_API_HOST"], "https://eu.posthog.com");
          assert.equal(srvEnv["PEAL_API_URL"], "https://api.peal.social");
          assert.equal(srvEnv["PEAL_APP_URL"], "https://app.peal.social");
          assert.equal(srvEnv["PEAL_SERVER_IMAGE"], prodPinnedServerImage);
          assert.equal(srvEnv["AXIOM_OTLP_ENDPOINT"], "https://eu-central-1.aws.edge.axiom.co");
          assert.equal(srvEnv["AXIOM_TRACES_DATASET"], "peal-prod-traces");
          assert.equal(srvEnv["AXIOM_LOGS_DATASET"], "peal-prod-logs");
          assert.equal(srvEnv["AXIOM_METRICS_DATASET"], "peal-prod-metrics");
          assert.isTrue(Redacted.isRedacted(srvEnv["AXIOM_API_TOKEN"]));
        }

        assertValidStripeBillingPortals("prod", prodCompiled.resources);

        // Optional RESEND_WEBHOOK_SECRET is forwarded cleanly when set without breaking prod deploys when unset
        const prodWithResendWebhook = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodBaseSecrets,
              PEAL_SERVER_IMAGE: prodPinnedServerImage,
              RESEND_WEBHOOK_SECRET: "whsec_synthetic_resend_stack_01",
            }),
          ),
          Effect.scoped,
        );
        const srvEnvWithResendWebhook = readProp(prodWithResendWebhook.resources, {
          key: "environment",
          logicalId: "PealServer",
        });
        assert.isTrue(Predicate.isObject(srvEnvWithResendWebhook));
        if (Predicate.isObject(srvEnvWithResendWebhook)) {
          assert.isDefined(srvEnvWithResendWebhook["RESEND_WEBHOOK_SECRET"]);
        }

        // Prefers persisted PealTelemetry state references over deploy env vars when available
        const makeCreatedTelemetryResource = (
          fqn: string,
          {
            attr,
            resourceType,
          }: {
            readonly attr:
              | { readonly name: string }
              | { readonly name: string; readonly otelEndpoint: string }
              | { readonly id: string; readonly token: Redacted.Redacted<string> };
            readonly resourceType: string;
          },
        ) => ({
          attr,
          bindings: [],
          downstream: [],
          fqn,
          instanceId: `${fqn}-inst`,
          logicalId: fqn,
          namespace: undefined,
          props: {},
          providerVersion: 1,
          resourceType,
          status: "created" as const,
        });

        const stackWithTelemetryState = Alchemy.Stack(
          "PealApp",
          {
            providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()).pipe(
              Layer.provideMerge(Stripe.providers()),
            ),
            state: Alchemy.inMemoryState({
              PealTelemetry: {
                staging: {
                  LogsDataset: makeCreatedTelemetryResource("LogsDataset", {
                    attr: {
                      name: "peal-staging-logs",
                    },
                    resourceType: "Axiom.Dataset",
                  }),
                  MetricsDataset: makeCreatedTelemetryResource("MetricsDataset", {
                    attr: {
                      name: "peal-staging-metrics",
                    },
                    resourceType: "Axiom.Dataset",
                  }),
                  OtelIngestToken: makeCreatedTelemetryResource("OtelIngestToken", {
                    attr: {
                      id: "tok_staging",
                      token: Redacted.make("xaat-from-telemetry-state"),
                    },
                    resourceType: "Axiom.ApiToken",
                  }),
                  TracesDataset: makeCreatedTelemetryResource("TracesDataset", {
                    attr: {
                      name: "peal-staging-traces",
                      otelEndpoint: "https://eu-central-1.aws.edge.axiom.co",
                    },
                    resourceType: "Axiom.Dataset",
                  }),
                },
              },
            }),
          },
          appStackProgram,
        );

        const stateWiredCompiled = yield* stackWithTelemetryState.pipe(
          Effect.provide(
            makeTestHarness("staging", {
              ...STAGE_SECRETS,
              AXIOM_API_TOKEN: "xaat-should-not-win-over-stack",
              AXIOM_OTLP_ENDPOINT: "https://override.peal.example",
            }),
          ),
          Effect.scoped,
        );

        const stateWiredEnv = readProp(stateWiredCompiled.resources, {
          key: "environment",
          logicalId: "PealServer",
        });
        assert.isTrue(Predicate.isObject(stateWiredEnv));
        if (Predicate.isObject(stateWiredEnv)) {
          assert.isTrue(Output.isOutput(stateWiredEnv["AXIOM_API_TOKEN"]));
          assert.isTrue(Output.isOutput(stateWiredEnv["AXIOM_OTLP_ENDPOINT"]));
          assert.isTrue(Output.isOutput(stateWiredEnv["AXIOM_TRACES_DATASET"]));
          assert.isTrue(Output.isOutput(stateWiredEnv["AXIOM_LOGS_DATASET"]));
          assert.isTrue(Output.isOutput(stateWiredEnv["AXIOM_METRICS_DATASET"]));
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
        Output.isOutput(
          readProp(compiled.resources, {
            key: "datasetCapabilities",
            logicalId: "OtelIngestToken",
          }),
        ),
      );

      // Verify monitor APL queries match Axiom's otel:traces:v1 / otel:logs:v1 schema
      const serverMonitorApl = yield* Output.evaluate(
        readProp(compiled.resources, { key: "aplQuery", logicalId: "ServerErrorSpansMonitor" }),
        { TracesDataset: { name: "peal-prod-traces" } },
      ).pipe(Effect.provide(Alchemy.inMemoryState()));
      const domainMonitorApl = yield* Output.evaluate(
        readProp(compiled.resources, { key: "aplQuery", logicalId: "DomainHandlerErrorsMonitor" }),
        { TracesDataset: { name: "peal-prod-traces" } },
      ).pipe(Effect.provide(Alchemy.inMemoryState()));
      const logsMonitorApl = yield* Output.evaluate(
        readProp(compiled.resources, { key: "aplQuery", logicalId: "ErrorLogsSpikeMonitor" }),
        { LogsDataset: { name: "peal-prod-logs" } },
      ).pipe(Effect.provide(Alchemy.inMemoryState()));
      const backupFailedApl = yield* Output.evaluate(
        readProp(compiled.resources, { key: "aplQuery", logicalId: "BackupFailedMonitor" }),
        { LogsDataset: { name: "peal-prod-logs" } },
      ).pipe(Effect.provide(Alchemy.inMemoryState()));
      const backupMissingApl = yield* Output.evaluate(
        readProp(compiled.resources, { key: "aplQuery", logicalId: "BackupMissingMonitor" }),
        { LogsDataset: { name: "peal-prod-logs" } },
      ).pipe(Effect.provide(Alchemy.inMemoryState()));

      assert.isTrue(Predicate.isString(serverMonitorApl));
      if (Predicate.isString(serverMonitorApl)) {
        assert.include(serverMonitorApl, `tostring(column_ifexists("status.code", "")) == "ERROR"`);
        assert.include(
          serverMonitorApl,
          `not(tostring(column_ifexists("kind", "")) == "client" and strlen(tostring(column_ifexists("attributes.rpc.method", ""))) > 0)`,
        );
        assert.include(serverMonitorApl, `"NotSignedIn"`);
        assert.include(serverMonitorApl, `"PlanRequired"`);
        assert.notInclude(serverMonitorApl, `['status.code']`);
        assert.notInclude(serverMonitorApl, "== 2");
      }

      assert.isTrue(Predicate.isString(domainMonitorApl));
      if (Predicate.isString(domainMonitorApl)) {
        assert.include(
          domainMonitorApl,
          `extend _custom = column_ifexists("attributes.custom", dynamic({}))`,
        );
        assert.include(domainMonitorApl, `isnotnull(_custom['domain.policy'])`);
        assert.include(domainMonitorApl, `isnotnull(_custom['domain.saga'])`);
        assert.include(domainMonitorApl, `isnotnull(_custom['domain.projection'])`);
        assert.include(domainMonitorApl, `isnotnull(_custom['domain.view'])`);
        assert.include(domainMonitorApl, `tostring(column_ifexists("status.code", "")) == "ERROR"`);
        assert.notInclude(domainMonitorApl, `['attributes.custom']`);
        assert.notInclude(domainMonitorApl, `['status.code']`);
        assert.notInclude(domainMonitorApl, "['attributes.domain.");
        assert.notInclude(domainMonitorApl, "== 2");
      }

      assert.isTrue(Predicate.isString(logsMonitorApl));
      if (Predicate.isString(logsMonitorApl)) {
        assert.include(logsMonitorApl, `column_ifexists("severity_number", 0) >= 17`);
        assert.notInclude(logsMonitorApl, `['severity_number']`);
        assert.notInclude(logsMonitorApl, "severityText");
      }

      assert.isTrue(Predicate.isString(backupFailedApl));
      if (Predicate.isString(backupFailedApl)) {
        assert.include(
          backupFailedApl,
          `tostring(column_ifexists("service.name", "")) == "peal-backup"`,
        );
        assert.include(backupFailedApl, `column_ifexists("severity_number", 0) >= 17`);
      }
      assert.equal(
        readProp(compiled.resources, { key: "operator", logicalId: "BackupFailedMonitor" }),
        "Above",
      );
      assert.equal(
        readProp(compiled.resources, { key: "threshold", logicalId: "BackupFailedMonitor" }),
        0,
      );
      assert.equal(
        readProp(compiled.resources, { key: "alertOnNoData", logicalId: "BackupFailedMonitor" }),
        false,
      );

      assert.isTrue(Predicate.isString(backupMissingApl));
      if (Predicate.isString(backupMissingApl)) {
        assert.include(
          backupMissingApl,
          `tostring(column_ifexists("service.name", "")) == "peal-backup"`,
        );
        assert.include(
          backupMissingApl,
          `tostring(column_ifexists("body", "")) == "peal-backup: backup completed"`,
        );
        assert.include(backupMissingApl, "| summarize count()");
        assert.notInclude(backupMissingApl, "bin_auto");
      }
      assert.equal(
        readProp(compiled.resources, { key: "operator", logicalId: "BackupMissingMonitor" }),
        "Below",
      );
      assert.equal(
        readProp(compiled.resources, { key: "threshold", logicalId: "BackupMissingMonitor" }),
        1,
      );
      assert.equal(
        readProp(compiled.resources, { key: "alertOnNoData", logicalId: "BackupMissingMonitor" }),
        true,
      );
      assert.equal(
        readProp(compiled.resources, { key: "rangeMinutes", logicalId: "BackupMissingMonitor" }),
        BACKUP_MISSING_RANGE_MINUTES,
      );
      const serverBackupScope = readFileSync(
        resolve(import.meta.dirname, "../../server/src/backup/BackupScope.ts"),
        "utf8",
      );
      assert.include(
        serverBackupScope,
        `export const BACKUP_HEALTH_MAX_AGE_HOURS = ${String(BACKUP_MISSING_RANGE_MINUTES / 60)};`,
      );

      const overduePostsApl = yield* Output.evaluate(
        readProp(compiled.resources, { key: "aplQuery", logicalId: "OverduePostsMonitor" }),
        { LogsDataset: { name: "peal-prod-logs" } },
      ).pipe(Effect.provide(Alchemy.inMemoryState()));
      assert.equal(
        overduePostsApl,
        `['peal-prod-logs']\n| where tostring(column_ifexists("service.name", "")) == "peal-server"\n| where tostring(column_ifexists("body", "")) == "Scheduled posts are overdue"\n| summarize count() by bin_auto(_time)`,
      );
      assert.include(
        readFileSync(
          resolve(import.meta.dirname, "../../server/src/workers/OverduePostsWorker.ts"),
          "utf8",
        ),
        `Effect.logWarning("${OVERDUE_POSTS_LOG_BODY}")`,
      );
      for (const [key, expected] of [
        ["alertOnNoData", false],
        ["operator", "Above"],
        ["rangeMinutes", 15],
        ["threshold", 0],
      ] as const) {
        assert.equal(
          readProp(compiled.resources, { key, logicalId: "OverduePostsMonitor" }),
          expected,
        );
      }

      // Non-HTTPS and credentialed alert webhook URLs must fail closed
      for (const badUrl of [
        "http://alerts.peal.example/hook",
        "https://user:pass@alerts.peal.example/hook",
        "not-a-url",
      ]) {
        const badExit = yield* testTelemetryStack.pipe(
          Effect.provide(makeTestHarness("prod", { AXIOM_ALERT_WEBHOOK_URL: badUrl })),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(badExit), `Expected rejection for ${badUrl}`);
      }

      // HTTPS URL alone keeps the standard webhook notifier
      const plainWebhookCompiled = yield* testTelemetryStack.pipe(
        Effect.provide(
          makeTestHarness("prod", {
            AXIOM_ALERT_WEBHOOK_URL: "https://alerts.peal.example/hook",
          }),
        ),
        Effect.scoped,
      );
      const plainProps = readProp(plainWebhookCompiled.resources, {
        key: "properties",
        logicalId: "OpsAlertWebhookNotifier",
      });
      assert.isTrue(Predicate.isObject(plainProps));
      if (Predicate.isObject(plainProps)) {
        assert.isDefined(plainProps["webhook"]);
        assert.isUndefined(plainProps["customWebhook"]);
      }

      // HTTPS URL + optional AXIOM_ALERT_WEBHOOK_SECRET uses customWebhook with redacted secretHeaders
      const secretWebhookCompiled = yield* testTelemetryStack.pipe(
        Effect.provide(
          makeTestHarness("prod", {
            AXIOM_ALERT_WEBHOOK_SECRET: "synthetic-alert-bearer-token",
            AXIOM_ALERT_WEBHOOK_URL: "https://alerts.peal.example/hook",
          }),
        ),
        Effect.scoped,
      );
      const customProps = readProp(secretWebhookCompiled.resources, {
        key: "properties",
        logicalId: "OpsAlertWebhookNotifier",
      });
      assert.isTrue(Predicate.isObject(customProps));
      if (Predicate.isObject(customProps)) {
        const customWebhook = customProps["customWebhook"];
        assert.isTrue(Predicate.isObject(customWebhook));
        if (Predicate.isObject(customWebhook)) {
          assert.equal(customWebhook["url"], "https://alerts.peal.example/hook");
          const secretHeaders = customWebhook["secretHeaders"];
          assert.isTrue(Predicate.isObject(secretHeaders));
          if (Predicate.isObject(secretHeaders)) {
            assert.isTrue(Redacted.isRedacted(secretHeaders["Authorization"]));
          }
        }
      }

      // Partial Telegram alert config must fail closed
      for (const partialTelegramEnv of [
        { AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-telegram-bot-credential" },
        { AXIOM_TELEGRAM_CHAT_ID: "-1000000000001" },
      ]) {
        const partialExit = yield* testTelemetryStack.pipe(
          Effect.provide(makeTestHarness("prod", partialTelegramEnv)),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(
          Exit.isFailure(partialExit),
          `Expected failure for partial Telegram env ${Object.keys(partialTelegramEnv).join(",")}`,
        );
      }

      // Malformed Telegram token or chat ID must fail closed
      for (const badTelegramEnv of [
        {
          AXIOM_TELEGRAM_BOT_TOKEN: "bad/token?injected=1",
          AXIOM_TELEGRAM_CHAT_ID: "-1000000000001",
        },
        {
          AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-telegram-bot-credential",
          AXIOM_TELEGRAM_CHAT_ID: "not a chat id",
        },
      ]) {
        const badTelegramExit = yield* testTelemetryStack.pipe(
          Effect.provide(makeTestHarness("prod", badTelegramEnv)),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(
          Exit.isFailure(badTelegramExit),
          "Expected failure for malformed Telegram config",
        );
      }

      // Valid Telegram pair creates TelegramAlertNotifier with Axiom's Go template and attaches to every monitor
      const telegramCompiled = yield* testTelemetryStack.pipe(
        Effect.provide(
          makeTestHarness("prod", {
            AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-telegram-bot-credential",
            AXIOM_TELEGRAM_CHAT_ID: "-1000000000001",
          }),
        ),
        Effect.scoped,
      );
      assert.equal(
        readProp(telegramCompiled.resources, { key: "name", logicalId: "TelegramAlertNotifier" }),
        "peal-prod-telegram",
      );
      const tgProps = readProp(telegramCompiled.resources, {
        key: "properties",
        logicalId: "TelegramAlertNotifier",
      });
      assert.isTrue(Predicate.isObject(tgProps));
      if (Predicate.isObject(tgProps)) {
        const tgWebhook = tgProps["customWebhook"];
        assert.isTrue(Predicate.isObject(tgWebhook));
        if (Predicate.isObject(tgWebhook)) {
          assert.equal(
            tgWebhook["url"],
            "https://api.telegram.org/botsynthetic-telegram-bot-credential/sendMessage",
          );
          assert.deepEqual(tgWebhook["headers"], { "Content-Type": "application/json" });
          assert.isUndefined(tgWebhook["secretHeaders"]);
          assert.equal(
            tgWebhook["body"],
            `{"chat_id": "-1000000000001", "text": "Peal: {{.Name}}, {{.Action}} at {{.Timestamp}}. Read it in Axiom."}`,
          );
        }
      }
      for (const monitorId of [
        "ServerErrorSpansMonitor",
        "DomainHandlerErrorsMonitor",
        "ErrorLogsSpikeMonitor",
        "BackupFailedMonitor",
        "BackupMissingMonitor",
        "OverduePostsMonitor",
      ]) {
        const ids = readProp(telegramCompiled.resources, {
          key: "notifierIds",
          logicalId: monitorId,
        });
        assert.isTrue(Array.isArray(ids));
        if (Array.isArray(ids)) {
          assert.equal(ids.length, 1);
        }
      }

      // Setting both webhook URL and Telegram pair attaches both notifiers to every monitor
      const bothCompiled = yield* testTelemetryStack.pipe(
        Effect.provide(
          makeTestHarness("prod", {
            AXIOM_ALERT_WEBHOOK_URL: "https://alerts.peal.example/hook",
            AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-telegram-bot-credential",
            AXIOM_TELEGRAM_CHAT_ID: "-1000000000001",
          }),
        ),
        Effect.scoped,
      );
      for (const monitorId of [
        "ServerErrorSpansMonitor",
        "DomainHandlerErrorsMonitor",
        "ErrorLogsSpikeMonitor",
        "BackupFailedMonitor",
        "BackupMissingMonitor",
        "OverduePostsMonitor",
      ]) {
        const ids = readProp(bothCompiled.resources, { key: "notifierIds", logicalId: monitorId });
        assert.isTrue(Array.isArray(ids));
        if (Array.isArray(ids)) {
          assert.equal(ids.length, 2);
        }
      }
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

        // Default config: SDK repos + main governance + managed least-privilege Cloudflare preview token
        const unsetCompiled = yield* testGlobalStack.pipe(
          Effect.provide(makeTestHarness("prod", {})),
          Effect.scoped,
        );

        for (const id of ["PealTypeScriptSdkRepo", "PealPythonSdkRepo"]) {
          assert.equal(readProp(unsetCompiled.resources, { key: "autoInit", logicalId: id }), true);
          assert.equal(
            readProp(unsetCompiled.resources, { key: "licenseTemplate", logicalId: id }),
            "apache-2.0",
          );
        }

        const unsetIds = Object.keys(unsetCompiled.resources);
        assert.isTrue(unsetIds.includes("PealTypeScriptSdkMainProtection"));
        assert.isTrue(unsetIds.includes("PealPythonSdkMainProtection"));
        assert.isTrue(unsetIds.includes("PealMainRuleset"));
        assert.isTrue(unsetIds.includes("PealSitePreviewEnv"));
        assert.isTrue(unsetIds.includes("PealStacksPlanEnv"));
        assert.isTrue(unsetIds.includes("PealDeployPlanEnv"));
        assert.isTrue(unsetIds.includes("PealStacksDriftEnv"));
        assert.isTrue(unsetIds.includes("PealStagingEnv"));
        assert.isTrue(unsetIds.includes("PealProductionEnv"));
        assert.isTrue(unsetIds.includes("PealNpmReleaseEnv"));
        assert.isTrue(unsetIds.includes("PealSitePreviewCloudflareToken"));
        assert.isTrue(unsetIds.includes("PealSitePreviewCloudflareApiToken"));
        assert.isTrue(unsetIds.includes("PealSitePreviewCloudflareAccountId"));
        assert.isTrue(unsetIds.includes("PealStacksPlanCloudflareToken"));
        assert.isTrue(unsetIds.includes("PealStacksPlanCloudflareApiToken"));
        assert.isTrue(unsetIds.includes("PealStacksPlanCloudflareAccountId"));
        assert.isTrue(unsetIds.includes("PealStacksDriftCloudflareToken"));
        assert.isTrue(unsetIds.includes("PealStacksDriftCloudflareApiToken"));
        assert.isTrue(unsetIds.includes("PealStacksDriftCloudflareAccountId"));
        assert.isTrue(unsetIds.includes("PealStagingCloudflareToken"));
        assert.isTrue(unsetIds.includes("PealStagingCloudflareApiToken"));
        assert.isTrue(unsetIds.includes("PealStagingCloudflareAccountId"));
        assert.isTrue(unsetIds.includes("PealProductionCloudflareToken"));
        assert.isTrue(unsetIds.includes("PealProductionCloudflareApiToken"));
        assert.isTrue(unsetIds.includes("PealProductionCloudflareAccountId"));
        assert.isFalse(unsetIds.includes("PealCiDriftEnv"));
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "name",
            logicalId: "PealSitePreviewCloudflareToken",
          }),
          "peal-site-preview-ci",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "name",
            logicalId: "PealStacksPlanCloudflareToken",
          }),
          "peal-stacks-plan-ci",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "name",
            logicalId: "PealStacksDriftCloudflareToken",
          }),
          "peal-stacks-drift-ci",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "name",
            logicalId: "PealStagingCloudflareToken",
          }),
          "peal-staging-ci",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "name",
            logicalId: "PealProductionCloudflareToken",
          }),
          "peal-production-ci",
        );

        // PealMainRuleset adopts and reconciles GitHub's live "main: CI must pass" squash merge-queue ruleset
        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealMainRuleset" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealMainRuleset" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealMainRuleset" }),
          "main: CI must pass",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "target", logicalId: "PealMainRuleset" }),
          "branch",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "enforcement", logicalId: "PealMainRuleset" }),
          "active",
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, { key: "conditions", logicalId: "PealMainRuleset" }),
          {
            include: ["~DEFAULT_BRANCH"],
          },
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, { key: "bypassActors", logicalId: "PealMainRuleset" }),
          [
            {
              actorId: 5,
              actorType: "RepositoryRole",
              bypassMode: "pull_request",
            },
          ],
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, { key: "mergeQueue", logicalId: "PealMainRuleset" }),
          {
            checkResponseTimeoutMinutes: 60,
            groupingStrategy: "ALLGREEN",
            maxEntriesToBuild: 5,
            maxEntriesToMerge: 5,
            mergeMethod: "SQUASH",
            minEntriesToMerge: 1,
            minEntriesToMergeWaitMinutes: 0,
          },
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, {
            key: "requiredStatusChecks",
            logicalId: "PealMainRuleset",
          }),
          {
            checks: [{ context: "ci", integrationId: 15368 }],
            strictRequiredStatusChecksPolicy: false,
          },
        );

        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealSitePreviewEnv" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealSitePreviewEnv" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealSitePreviewEnv" }),
          "site-preview",
        );

        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealStacksPlanEnv" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealStacksPlanEnv" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealStacksPlanEnv" }),
          "stacks-plan",
        );
        assert.isUndefined(
          readProp(unsetCompiled.resources, {
            key: "deploymentBranchPolicy",
            logicalId: "PealStacksPlanEnv",
          }),
        );

        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealStacksDriftEnv" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealStacksDriftEnv" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealStacksDriftEnv" }),
          "stacks-drift",
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, {
            key: "deploymentBranchPolicy",
            logicalId: "PealStacksDriftEnv",
          }),
          {
            customBranchPolicies: ["main"],
          },
        );

        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealStagingEnv" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealStagingEnv" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealStagingEnv" }),
          "staging",
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, {
            key: "deploymentBranchPolicy",
            logicalId: "PealStagingEnv",
          }),
          {
            customBranchPolicies: ["main"],
            customTagPolicies: ["v*"],
          },
        );

        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealProductionEnv" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealProductionEnv" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealProductionEnv" }),
          "production",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "preventSelfReview",
            logicalId: "PealProductionEnv",
          }),
          false,
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, { key: "reviewers", logicalId: "PealProductionEnv" }),
          {
            users: ["maximebrmd"],
          },
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, {
            key: "deploymentBranchPolicy",
            logicalId: "PealProductionEnv",
          }),
          {
            customBranchPolicies: ["main"],
            customTagPolicies: ["v*"],
          },
        );

        assert.equal(
          readProp(unsetCompiled.resources, { key: "owner", logicalId: "PealNpmReleaseEnv" }),
          "peal-social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "repository", logicalId: "PealNpmReleaseEnv" }),
          "peal",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealNpmReleaseEnv" }),
          "npm-release",
        );
        assert.deepEqual(
          readProp(unsetCompiled.resources, {
            key: "deploymentBranchPolicy",
            logicalId: "PealNpmReleaseEnv",
          }),
          {
            customTagPolicies: ["v*"],
          },
        );

        // An unknown branch makes the plan replace the protection, which then deletes the new one.
        for (const logicalId of [
          "PealTypeScriptSdkMainProtection",
          "PealPythonSdkMainProtection",
        ]) {
          assert.equal(readProp(unsetCompiled.resources, { key: "branch", logicalId }), "main");
        }

        // Metadata outputs preserve SDK URLs and report managed preview secrets cleanly
        assert.isTrue(Output.isOutput(unsetCompiled.output.argoSmartRoutingValue));
        assert.isTrue(Output.isOutput(unsetCompiled.output.cacheReserveValue));
        assert.isTrue(Output.isOutput(unsetCompiled.output.customWafRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.leakedCredentialCheckEnabled));
        assert.isTrue(Output.isOutput(unsetCompiled.output.typescriptSdkUrl));
        assert.isTrue(Output.isOutput(unsetCompiled.output.pythonSdkUrl));
        assert.isTrue(Output.isOutput(unsetCompiled.output.mainRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.mainRulesetName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.managedWafRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.rateLimitRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.siteCacheRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.siteRedirectsRulesetId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.wwwDnsRecordId));
        assert.isTrue(Output.isOutput(unsetCompiled.output.sitePreviewEnvironmentName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.stacksPlanEnvironmentName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.stacksDriftEnvironmentName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.stagingEnvironmentName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.productionEnvironmentName));
        assert.isTrue(Output.isOutput(unsetCompiled.output.npmReleaseEnvironmentName));
        assert.equal(unsetCompiled.output.sitePreviewCloudflareApiTokenConfigured, true);
        assert.equal(unsetCompiled.output.sitePreviewCloudflareAccountIdConfigured, true);
        assert.equal(unsetCompiled.output.sitePreviewCloudflareTokenManaged, true);
        assert.equal(unsetCompiled.output.stacksPlanCloudflareTokenManaged, true);
        assert.equal(unsetCompiled.output.stacksDriftCloudflareTokenManaged, true);
        assert.equal(unsetCompiled.output.stagingCloudflareTokenManaged, true);
        assert.equal(unsetCompiled.output.productionCloudflareTokenManaged, true);

        // Cloudflare DNS record for www -> apex 301 redirect (blog & docs already exist live)
        assert.equal(
          readProp(unsetCompiled.resources, { key: "name", logicalId: "PealWwwDnsRecord" }),
          "www.peal.social",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "type", logicalId: "PealWwwDnsRecord" }),
          "AAAA",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "content", logicalId: "PealWwwDnsRecord" }),
          "100::",
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "proxied", logicalId: "PealWwwDnsRecord" }),
          true,
        );
        assert.equal(
          readProp(unsetCompiled.resources, { key: "ttl", logicalId: "PealWwwDnsRecord" }),
          1,
        );

        // Proxied originless AAAA 100:: DNS records for PealCloud production Worker routes
        for (const [logicalId, hostname] of [
          ["PealApiDnsRecord", "api.peal.social"],
          ["PealAppDnsRecord", "app.peal.social"],
        ] as const) {
          assert.equal(unsetCompiled.resources[logicalId]?.Adopt, true);
          assert.equal(readProp(unsetCompiled.resources, { key: "name", logicalId }), hostname);
          assert.equal(readProp(unsetCompiled.resources, { key: "type", logicalId }), "AAAA");
          assert.equal(readProp(unsetCompiled.resources, { key: "content", logicalId }), "100::");
          assert.equal(readProp(unsetCompiled.resources, { key: "proxied", logicalId }), true);
          assert.equal(readProp(unsetCompiled.resources, { key: "ttl", logicalId }), 1);
        }

        // Dynamic redirect ruleset adopts the zone entrypoint with 5 Free-plan 301 rules
        assert.equal(unsetCompiled.resources["PealSiteRedirects"]?.Adopt, true);
        assert.equal(
          readProp(unsetCompiled.resources, { key: "phase", logicalId: "PealSiteRedirects" }),
          "http_request_dynamic_redirect",
        );
        const redirectRules = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              action: Schema.String,
              actionParameters: Schema.Struct({
                fromValue: Schema.Struct({
                  preserveQueryString: Schema.Boolean,
                  statusCode: Schema.Finite,
                  targetUrl: Schema.Struct({
                    expression: Schema.optional(Schema.String),
                    value: Schema.optional(Schema.String),
                  }),
                }),
              }),
              enabled: Schema.Boolean,
              expression: Schema.String,
            }),
          ),
        )(readProp(unsetCompiled.resources, { key: "rules", logicalId: "PealSiteRedirects" }));
        assert.equal(redirectRules.length, 5);
        for (const rule of redirectRules) {
          assert.equal(rule.action, "redirect");
          assert.equal(rule.enabled, true);
          assert.equal(rule.actionParameters.fromValue.statusCode, 301);
          assert.equal(rule.actionParameters.fromValue.preserveQueryString, true);
          assert.isFalse(
            rule.expression.includes("regex_replace"),
            "Free plan redirect rules must not use Business+ regex_replace",
          );
        }
        assert.equal(
          redirectRules[0]?.actionParameters.fromValue.targetUrl.expression,
          'concat("https://peal.social", http.request.uri.path)',
        );
        assert.equal(
          redirectRules[1]?.actionParameters.fromValue.targetUrl.value,
          "https://peal.social/docs",
        );
        assert.equal(
          redirectRules[2]?.actionParameters.fromValue.targetUrl.expression,
          'concat("https://peal.social/docs", http.request.uri.path)',
        );
        assert.equal(
          redirectRules[3]?.actionParameters.fromValue.targetUrl.value,
          "https://peal.social/blog",
        );
        assert.equal(
          redirectRules[4]?.actionParameters.fromValue.targetUrl.expression,
          'concat("https://peal.social/blog", http.request.uri.path)',
        );

        // Cache ruleset adopts the zone entrypoint with 5 Free-plan rules ordered general -> specific
        assert.equal(unsetCompiled.resources["PealSiteCacheRules"]?.Adopt, true);
        assert.equal(
          readProp(unsetCompiled.resources, { key: "phase", logicalId: "PealSiteCacheRules" }),
          "http_request_cache_settings",
        );
        const cacheRules = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              action: Schema.String,
              actionParameters: Schema.Struct({
                browserTtl: Schema.optional(Schema.Struct({ mode: Schema.String })),
                cache: Schema.Boolean,
                edgeTtl: Schema.Struct({
                  default: Schema.optional(Schema.Finite),
                  mode: Schema.String,
                }),
                serveStale: Schema.optional(
                  Schema.Struct({ disableStaleWhileUpdating: Schema.Boolean }),
                ),
              }),
              enabled: Schema.Boolean,
              expression: Schema.String,
            }),
          ),
        )(readProp(unsetCompiled.resources, { key: "rules", logicalId: "PealSiteCacheRules" }));
        assert.equal(cacheRules.length, 6);
        for (const rule of cacheRules) {
          assert.equal(rule.action, "set_cache_settings");
          assert.equal(rule.enabled, true);
          assert.equal(rule.actionParameters.cache, true);
          assert.isFalse(
            rule.expression.includes("ends_with("),
            "Use http.request.uri.path.extension instead of ends_with for Free plan compatibility",
          );
          assert.isFalse(
            rule.expression.includes("/api/v1/openapi.json"),
            "Dead /api/v1/openapi.json cache rule must stay removed",
          );
        }
        // HTML rule comes before static icons/images so last-match-wins gives icons 30d and /_astro/ 1y
        assert.deepEqual(cacheRules[0]?.actionParameters.serveStale, {
          disableStaleWhileUpdating: false,
        });
        assert.equal(cacheRules[0]?.actionParameters.edgeTtl.default, 3600);
        assert.include(
          cacheRules[1]?.expression ?? "",
          'http.request.uri.path.extension in {"md" "xml" "txt"}',
        );
        assert.equal(cacheRules[1]?.actionParameters.edgeTtl.default, 3600);
        assert.equal(cacheRules[2]?.actionParameters.edgeTtl.default, 2_592_000);
        assert.equal(cacheRules[3]?.actionParameters.edgeTtl.default, 31_536_000);
        assert.include(
          cacheRules[4]?.expression ?? "",
          'starts_with(http.request.uri.path, "/assets/")',
        );
        assert.equal(cacheRules[4]?.actionParameters.edgeTtl.mode, "respect_origin");
        assert.include(cacheRules[5]?.expression ?? "", 'http.host eq "api.peal.social"');
        assert.equal(cacheRules[5]?.actionParameters.edgeTtl.mode, "respect_origin");

        // Managed WAF adopts zone entrypoint with Cloudflare Managed and OWASP Core rulesets
        assert.equal(unsetCompiled.resources["PealSiteManagedWaf"]?.Adopt, true);
        assert.equal(
          readProp(unsetCompiled.resources, { key: "phase", logicalId: "PealSiteManagedWaf" }),
          "http_request_firewall_managed",
        );
        const managedWafRules = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              action: Schema.String,
              actionParameters: Schema.Struct({ id: Schema.String }),
              enabled: Schema.Boolean,
              expression: Schema.String,
            }),
          ),
        )(readProp(unsetCompiled.resources, { key: "rules", logicalId: "PealSiteManagedWaf" }));
        assert.equal(managedWafRules.length, 2);
        assert.equal(managedWafRules[0]?.action, "execute");
        assert.equal(managedWafRules[0]?.actionParameters.id, "efb7b8c949ac4650a09736fc376e9aee");
        for (const managedExcluded of [
          '"/webhooks/stripe"',
          '"/api/webhooks/resend"',
          '"/api/data-deletion/"',
          '"/api/auth/sso/saml2/"',
          '"/api/mcp"',
          '"/rpc"',
          '"/rpc/"',
          '"/v1/"',
          '"/api/public/"',
          '"/api/workspaces/"',
        ]) {
          assert.include(
            managedWafRules[0]?.expression ?? "",
            managedExcluded,
            `Cloudflare Managed Ruleset must exclude ${managedExcluded} to avoid false positives`,
          );
        }
        assert.equal(managedWafRules[1]?.action, "execute");
        assert.equal(managedWafRules[1]?.actionParameters.id, "4814384a9e5d4991b9815dcfc25d2f1f");
        for (const excludedPath of [
          '"/webhooks/stripe"',
          '"/api/webhooks/resend"',
          '"/api/data-deletion/"',
          '"/api/oauth/"',
          '"/connect/tiktok/callback"',
          '"/api/auth/callback/"',
          '"/api/auth/sso/saml2/"',
          '"/api/auth/sso/callback/"',
          '"/api/auth/scim/"',
          '"/api/mcp"',
          '"/rpc"',
          '"/rpc/"',
          '"/v1/"',
          '"/pulse/site/e/"',
          '"/api/public/"',
          '"/api/workspaces/"',
          '"/api/enterprise/"',
          '"media.peal.social"',
          '"staging-media.peal.social"',
        ]) {
          assert.include(
            managedWafRules[1]?.expression ?? "",
            excludedPath,
            `OWASP ruleset must exclude ${excludedPath} to avoid false positives`,
          );
        }

        // Native Leaked Credential Check replaces deprecated Exposed Credentials Check ruleset
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "enabled",
            logicalId: "PealZoneLeakedCredentialCheck",
          }),
          true,
        );

        // Custom WAF blocks scanner probes without touching /.well-known/*
        assert.equal(unsetCompiled.resources["PealSiteCustomWaf"]?.Adopt, true);
        assert.equal(
          readProp(unsetCompiled.resources, { key: "phase", logicalId: "PealSiteCustomWaf" }),
          "http_request_firewall_custom",
        );
        const customWafRules = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              action: Schema.String,
              enabled: Schema.Boolean,
              expression: Schema.String,
            }),
          ),
        )(readProp(unsetCompiled.resources, { key: "rules", logicalId: "PealSiteCustomWaf" }));
        assert.equal(customWafRules.length, 1);
        assert.equal(customWafRules[0]?.action, "block");
        assert.include(
          customWafRules[0]?.expression ?? "",
          'starts_with(lower(http.request.uri.path), "/.env")',
        );
        assert.include(customWafRules[0]?.expression ?? "", '"/.git"');
        assert.include(customWafRules[0]?.expression ?? "", '"/.aws"');
        assert.isFalse(customWafRules[0]?.expression.includes(".well-known"));

        // Rate limits use portable IP-based 60s windows (no Enterprise-only characteristics or periods)
        assert.equal(unsetCompiled.resources["PealSiteRateLimits"]?.Adopt, true);
        assert.equal(
          readProp(unsetCompiled.resources, { key: "phase", logicalId: "PealSiteRateLimits" }),
          "http_ratelimit",
        );
        const rateLimitRules = Schema.decodeUnknownSync(
          Schema.Array(
            Schema.Struct({
              action: Schema.String,
              enabled: Schema.Boolean,
              expression: Schema.String,
              ratelimit: Schema.Struct({
                characteristics: Schema.Array(Schema.String),
                mitigationTimeout: Schema.Finite,
                period: Schema.Finite,
                requestsPerPeriod: Schema.Finite,
              }),
            }),
          ),
        )(readProp(unsetCompiled.resources, { key: "rules", logicalId: "PealSiteRateLimits" }));
        assert.equal(rateLimitRules.length, 5);
        for (const rule of rateLimitRules) {
          assert.equal(rule.action, "block");
          assert.equal(rule.enabled, true);
          assert.deepEqual([...rule.ratelimit.characteristics], ["cf.colo.id", "ip.src"]);
          assert.equal(rule.ratelimit.period, 60);
          assert.equal(rule.ratelimit.mitigationTimeout, 60);
          assert.include(rule.expression, '"staging-api.peal.social"');
        }
        assert.include(
          rateLimitRules[0]?.expression ?? "",
          'not starts_with(http.request.uri.path, "/api/auth/oauth2/")',
        );
        assert.include(
          rateLimitRules[0]?.expression ?? "",
          'not starts_with(http.request.uri.path, "/api/auth/scim/")',
        );
        assert.include(
          rateLimitRules[0]?.expression ?? "",
          'not starts_with(http.request.uri.path, "/api/auth/sso/callback/")',
        );
        assert.include(rateLimitRules[1]?.expression ?? "", '"/api/data-deletion/"');
        assert.include(rateLimitRules[2]?.expression ?? "", '"/api/public/"');
        assert.include(rateLimitRules[3]?.expression ?? "", '"/rpc/"');
        assert.include(rateLimitRules[3]?.expression ?? "", '"/api/auth/oauth2/"');
        assert.include(rateLimitRules[3]?.expression ?? "", '"/api/auth/scim/"');
        assert.include(rateLimitRules[4]?.expression ?? "", '"/pulse/site/e/"');

        // Zone speed, transport & security settings (leaving ssl, min_tls_version, polish, speed_brain untouched)
        const expectedZoneSettings = [
          ["PealZoneEarlyHints", "early_hints", "on"],
          ["PealZoneZeroRtt", "0rtt", "on"],
          ["PealZoneBrotli", "brotli", "on"],
          ["PealZoneHttp3", "http3", "on"],
          ["PealZoneH2Prioritization", "h2_prioritization", "on"],
          ["PealZoneAlwaysUseHttps", "always_use_https", "on"],
          ["PealZoneAutomaticHttpsRewrites", "automatic_https_rewrites", "on"],
          ["PealZoneSecurityLevel", "security_level", "medium"],
          ["PealZoneBrowserCheck", "browser_check", "off"],
          ["PealZoneEmailObfuscation", "email_obfuscation", "off"],
          ["PealZoneRocketLoader", "rocket_loader", "off"],
        ] as const;

        for (const [logicalId, settingId, value] of expectedZoneSettings) {
          assert.equal(
            readProp(unsetCompiled.resources, { key: "settingId", logicalId }),
            settingId,
          );
          assert.equal(readProp(unsetCompiled.resources, { key: "value", logicalId }), value);
        }

        const managedSettingIds = Object.values(unsetCompiled.resources)
          .filter((resource) => resource.Type === "Cloudflare.Zone.Setting")
          .map((resource) =>
            Predicate.isObject(resource.Props) ? resource.Props["settingId"] : undefined,
          );
        assert.notInclude(managedSettingIds, "ssl");
        assert.notInclude(managedSettingIds, "min_tls_version");
        assert.notInclude(managedSettingIds, "polish");
        assert.notInclude(managedSettingIds, "speed_brain");

        // Smart Tiered Cache, Cache Reserve, and Argo Smart Routing enabled
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "enabled",
            logicalId: "PealZoneSmartTieredCache",
          }),
          true,
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "enabled",
            logicalId: "PealZoneCacheReserve",
          }),
          true,
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "clearOnDelete",
            logicalId: "PealZoneCacheReserve",
          }),
          true,
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "enabled",
            logicalId: "PealZoneArgoSmartRouting",
          }),
          true,
        );

        // Pro/Business/Enterprise-portable Bot Management keeps crawlers, agents, webhooks & media fetchers unblocked
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "sbfmDefinitelyAutomated",
            logicalId: "PealZoneBotManagement",
          }),
          "allow",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "sbfmVerifiedBots",
            logicalId: "PealZoneBotManagement",
          }),
          "allow",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "sbfmStaticResourceProtection",
            logicalId: "PealZoneBotManagement",
          }),
          false,
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "aiSearch",
            logicalId: "PealZoneBotManagement",
          }),
          "disabled",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "aiUser",
            logicalId: "PealZoneBotManagement",
          }),
          "disabled",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "aiTraining",
            logicalId: "PealZoneBotManagement",
          }),
          "disabled",
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "botPreferenceSyncEnabled",
            logicalId: "PealZoneBotManagement",
          }),
          false,
        );
        assert.equal(
          readProp(unsetCompiled.resources, {
            key: "crawlerProtection",
            logicalId: "PealZoneBotManagement",
          }),
          "disabled",
        );
        for (const nonPortableBotField of [
          "fightMode",
          "sbfmLikelyAutomated",
          "optimizeWordpress",
          "autoUpdateModel",
          "bmCookieEnabled",
          "suppressSessionScore",
        ]) {
          assert.isUndefined(
            readProp(unsetCompiled.resources, {
              key: nonPortableBotField,
              logicalId: "PealZoneBotManagement",
            }),
            `PealZoneBotManagement must not set non-portable field ${nonPortableBotField}`,
          );
        }

        // Plan & drift tokens carry read permissions for the managed zone settings, WAF, rate limits, and bot config
        const expectedReadZonePermissions = [
          "Bot Management Read",
          "Cache Settings Read",
          "DNS Read",
          "Dynamic URL Redirects Read",
          "Firewall Services Read",
          "Workers Routes Read",
          "Zone Read",
          "Zone Settings Read",
          "Zone WAF Read",
        ];
        const PolicyListSchema = Schema.Array(
          Schema.Struct({
            permissionGroups: Schema.Array(Schema.String),
            resources: Schema.Record(Schema.String, Schema.String),
          }),
        );
        for (const tokenLogicalId of [
          "PealDeployPlanCloudflareToken",
          "PealStacksPlanCloudflareToken",
          "PealStacksDriftCloudflareToken",
        ] as const) {
          const rawPolicies = readProp(unsetCompiled.resources, {
            key: "policies",
            logicalId: tokenLogicalId,
          });
          assert.isTrue(Array.isArray(rawPolicies));
          if (Array.isArray(rawPolicies)) {
            const zonePolicyExpr: unknown = rawPolicies[1];
            assert.isTrue(Output.isOutput(zonePolicyExpr) && Output.isApplyExpr(zonePolicyExpr));
            if (Output.isOutput(zonePolicyExpr) && Output.isApplyExpr(zonePolicyExpr)) {
              const zonePolicy: unknown = zonePolicyExpr.f("zone_synthetic");
              const decoded = Schema.decodeUnknownSync(PolicyListSchema)([zonePolicy]);
              assert.deepEqual(decoded[0]?.permissionGroups, expectedReadZonePermissions);
              assert.deepEqual(decoded[0]?.resources, {
                "com.cloudflare.api.account.zone.zone_synthetic": "*",
              });
            }
            const accountPolicyExpr: unknown = rawPolicies[0];
            assert.isTrue(
              Output.isOutput(accountPolicyExpr) && Output.isApplyExpr(accountPolicyExpr),
            );
            if (Output.isOutput(accountPolicyExpr) && Output.isApplyExpr(accountPolicyExpr)) {
              const accountPolicy: unknown = accountPolicyExpr.f("acct_synthetic");
              const decodedAcct = Schema.decodeUnknownSync(PolicyListSchema)([accountPolicy]);
              assert.include(
                decodedAcct[0]?.permissionGroups ?? [],
                "Account API Tokens Read",
                `${tokenLogicalId} must carry Account API Tokens Read`,
              );
              assert.include(
                decodedAcct[0]?.permissionGroups ?? [],
                "Workers Containers Read",
                `${tokenLogicalId} must carry Workers Containers Read`,
              );
            }
          }
        }

        for (const deployTokenId of [
          "PealStagingCloudflareToken",
          "PealProductionCloudflareToken",
        ] as const) {
          const rawPolicies = readProp(unsetCompiled.resources, {
            key: "policies",
            logicalId: deployTokenId,
          });
          assert.isTrue(Array.isArray(rawPolicies));
          if (Array.isArray(rawPolicies)) {
            const accountPolicyExpr: unknown = rawPolicies[0];
            assert.isTrue(
              Output.isOutput(accountPolicyExpr) && Output.isApplyExpr(accountPolicyExpr),
            );
            if (Output.isOutput(accountPolicyExpr) && Output.isApplyExpr(accountPolicyExpr)) {
              const accountPolicy: unknown = accountPolicyExpr.f("acct_synthetic");
              const decodedAcct = Schema.decodeUnknownSync(PolicyListSchema)([accountPolicy]);
              assert.include(
                decodedAcct[0]?.permissionGroups ?? [],
                "Workers Containers Write",
                `${deployTokenId} must carry Workers Containers Write`,
              );
            }
          }
        }

        const assertEnvSecretWiring = (
          resources: Record<string, Alchemy.ResourceLike>,
          {
            expectedEnvId,
            expectedName,
            logicalId,
          }: {
            readonly expectedEnvId: string;
            readonly expectedName: string;
            readonly logicalId: string;
          },
        ) => {
          assert.equal(readProp(resources, { key: "owner", logicalId }), "peal-social");
          assert.equal(readProp(resources, { key: "repository", logicalId }), "peal");
          assert.equal(readProp(resources, { key: "name", logicalId }), expectedName);

          const envRef = readProp(resources, { key: "environment", logicalId });
          assert.deepEqual(upstreamResourceIds(envRef), [expectedEnvId]);

          assert.isTrue(Output.isOutput(readProp(resources, { key: "value", logicalId })));
        };

        for (const [prefix, envId] of [
          ["PealSitePreview", "PealSitePreviewEnv"],
          ["PealStacksPlan", "PealStacksPlanEnv"],
          ["PealDeployPlan", "PealDeployPlanEnv"],
          ["PealStacksDrift", "PealStacksDriftEnv"],
          ["PealStaging", "PealStagingEnv"],
          ["PealProduction", "PealProductionEnv"],
        ] as const) {
          assertEnvSecretWiring(unsetCompiled.resources, {
            expectedEnvId: envId,
            expectedName: "CLOUDFLARE_API_TOKEN",
            logicalId: `${prefix}CloudflareApiToken`,
          });
          assertEnvSecretWiring(unsetCompiled.resources, {
            expectedEnvId: envId,
            expectedName: "CLOUDFLARE_ACCOUNT_ID",
            logicalId: `${prefix}CloudflareAccountId`,
          });
        }

        // Caller Cloudflare provider env vars (as set in CI plan/drift runs) must NOT
        // drop or replace managed environment tokens with caller credentials.
        const ciEnvCompiled = yield* testGlobalStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              CLOUDFLARE_ACCOUNT_ID: "synthetic-cf-account-id-01",
              CLOUDFLARE_API_TOKEN: "synthetic-cf-caller-token-01",
            }),
          ),
          Effect.scoped,
        );
        assert.deepEqual(Object.keys(ciEnvCompiled.resources).sort(), unsetIds.toSorted());
      }).pipe(Effect.asVoid),
  );

  it("builds PealUptime monitor, status, and Caddy configs with /readyz, 1.1.1.1 DNS, Telegram routing, and Obsidian styling", () => {
    assert.isTrue(/@sha256:[a-f0-9]{64}\b/u.test(GATUS_BASE_IMAGE));
    assert.isTrue(/@sha256:[a-f0-9]{64}\b/u.test(CADDY_BASE_IMAGE));

    const monitorJson = buildMonitorConfig({ hasProdTelegram: true, hasStagingTelegram: true });
    assert.isFalse(monitorJson.includes("/api/ready"));
    assert.isFalse(monitorJson.includes("9.9.9.9"));

    const monitor: unknown = JSON.parse(monitorJson);
    assert.isTrue(Predicate.isObject(monitor));
    if (!Predicate.isObject(monitor)) {
      return;
    }

    const alerting = monitor["alerting"];
    assert.isTrue(Predicate.isObject(alerting));
    if (Predicate.isObject(alerting)) {
      const telegram = alerting["telegram"];
      assert.isTrue(Predicate.isObject(telegram));
      if (Predicate.isObject(telegram)) {
        assert.equal(telegram["token"], "${AXIOM_TELEGRAM_BOT_TOKEN}");
        assert.equal(telegram["id"], "${AXIOM_TELEGRAM_CHAT_ID}");
        const overrides = telegram["overrides"];
        assert.isTrue(Array.isArray(overrides));
        if (Array.isArray(overrides)) {
          assert.deepEqual(overrides, [
            {
              group: "staging",
              id: "${STAGING_AXIOM_TELEGRAM_CHAT_ID}",
              token: "${STAGING_AXIOM_TELEGRAM_BOT_TOKEN}",
            },
          ]);
        }
      }
    }

    const rawEndpoints = monitor["endpoints"];
    assert.isTrue(Array.isArray(rawEndpoints));
    if (Array.isArray(rawEndpoints)) {
      const endpoints = rawEndpoints.filter(Predicate.isObject);
      const findByName = (name: string) => endpoints.find((entry) => entry["name"] === name);

      const api = findByName("API");
      assert.isDefined(api);
      assert.equal(api?.["url"], "https://api.peal.social/readyz");
      assert.equal(api?.["group"], "production");
      assert.deepEqual(api?.["conditions"], [
        "[STATUS] == 200",
        "[BODY].ok == true",
        "[RESPONSE_TIME] < 1000",
      ]);

      const website = findByName("Website");
      assert.equal(website?.["url"], "https://peal.social/");
      assert.deepEqual(website?.["conditions"], ["[STATUS] == 200", "[RESPONSE_TIME] < 2000"]);

      const webApp = findByName("Web App");
      assert.equal(webApp?.["url"], "https://app.peal.social/login");
      assert.deepEqual(webApp?.["conditions"], ["[STATUS] == 200", "[RESPONSE_TIME] < 2000"]);

      const stagingApi = findByName("Staging API");
      assert.equal(stagingApi?.["url"], "https://staging-api.peal.social/readyz");
      assert.equal(stagingApi?.["group"], "staging");
      assert.deepEqual(stagingApi?.["conditions"], [
        "[STATUS] == 200",
        "[BODY].ok == true",
        "[RESPONSE_TIME] < 1000",
      ]);
      assert.isDefined(findByName("Staging Website"));
      assert.isDefined(findByName("Staging Web App"));

      for (const host of ["peal.social", "app.peal.social", "api.peal.social"]) {
        const dns = findByName(`DNS ${host}`);
        assert.isDefined(dns, `Missing DNS check for ${host}`);
        assert.equal(dns?.["url"], "1.1.1.1");
        assert.deepEqual(dns?.["dns"], { "query-name": host, "query-type": "A" });
      }
    }

    // Prod-only alerting keeps staging silent; unset alerting omits the alerting block entirely
    const prodOnly: unknown = JSON.parse(
      buildMonitorConfig({ hasProdTelegram: true, hasStagingTelegram: false }),
    );
    if (Predicate.isObject(prodOnly) && Array.isArray(prodOnly["endpoints"])) {
      const stagingEntry = prodOnly["endpoints"]
        .filter(Predicate.isObject)
        .find((entry) => entry["name"] === "Staging API");
      assert.deepEqual(stagingEntry?.["alerts"], []);
    }

    const noAlerts: unknown = JSON.parse(
      buildMonitorConfig({ hasProdTelegram: false, hasStagingTelegram: false }),
    );
    if (Predicate.isObject(noAlerts)) {
      assert.isUndefined(noAlerts["alerting"]);
    }

    // Public status page exposes only production HTTP checks and Obsidian styling
    const logoDataUri = encodeLogoDataUri(readFileSync(SITE_FAVICON_PATH, "utf8"));
    const statusRaw = buildStatusConfig(UPTIME_STATUS_CSS, logoDataUri);
    assert.isFalse(statusRaw.includes("/api/ready"));
    assert.isFalse(statusRaw.includes("9.9.9.9"));
    assert.isFalse(statusRaw.includes("staging.peal.social"));
    assert.isFalse(statusRaw.includes("AXIOM_TELEGRAM"));

    const statusConfig: unknown = JSON.parse(statusRaw);
    assert.isTrue(Predicate.isObject(statusConfig));
    if (Predicate.isObject(statusConfig)) {
      assert.isUndefined(statusConfig["alerting"]);
      const ui = statusConfig["ui"];
      assert.isTrue(Predicate.isObject(ui));
      if (Predicate.isObject(ui)) {
        assert.equal(ui["title"], "Peal Status");
        assert.equal(ui["header"], "Peal Status");
        assert.equal(ui["link"], "https://peal.social");
        assert.equal(ui["dark-mode"], true);
        assert.equal(ui["logo"], logoDataUri);
        assert.isTrue(logoDataUri.startsWith("data:image/svg+xml;base64,"));
        assert.deepEqual(ui["buttons"], [...UPTIME_STATUS_BUTTONS]);
      }

      const statusEndpoints = statusConfig["endpoints"];
      assert.isTrue(Array.isArray(statusEndpoints));
      if (Array.isArray(statusEndpoints)) {
        assert.equal(statusEndpoints.length, 3);
        const names = statusEndpoints.filter(Predicate.isObject).map((entry) => entry["name"]);
        assert.deepEqual(names, ["Website", "Web App", "API"]);
        for (const entry of statusEndpoints.filter(Predicate.isObject)) {
          assert.deepEqual(entry["ui"], {
            "hide-conditions": true,
            "hide-errors": true,
            "hide-hostname": true,
            "hide-port": true,
            "hide-url": true,
          });
        }
      }
    }

    // Obsidian theme CSS has zero external asset URLs, zero unescaped $, and mobile rules
    assert.isFalse(UPTIME_STATUS_CSS.includes("$"));
    assert.isFalse(UPTIME_STATUS_CSS.includes("fonts.googleapis"));
    assert.isFalse(UPTIME_STATUS_CSS.includes("/peal/geist"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("#000000"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("#08080a"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("#1c1c1c"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("#6c83f3"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("1180px"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("overflow-x: clip"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("max-width: 640px"));
    assert.isTrue(UPTIME_STATUS_CSS.includes("prefers-reduced-motion"));

    const caddy = buildUptimeCaddyfile();
    assert.isTrue(caddy.includes("protocols tls1.3"));
    assert.isTrue(caddy.includes("disable_http_challenge"));
    assert.isFalse(caddy.includes("Set-Cookie"));
    assert.isFalse(caddy.includes("theme=dark"));
    assert.isTrue(caddy.includes("Strict-Transport-Security"));
    assert.isTrue(caddy.includes('X-Content-Type-Options "nosniff"'));
    assert.isTrue(caddy.includes('Referrer-Policy "strict-origin-when-cross-origin"'));
    assert.isTrue(caddy.includes("status.peal.social"));
    assert.isTrue(caddy.includes("uptime.peal.social"));
  });

  it.live(
    "compiles UptimeStack with retained data volumes, fail-closed prod SSH, and fail-closed Telegram pairs",
    () =>
      Effect.gen(function* () {
        const testUptimeStack = Alchemy.Stack(
          "PealUptime",
          {
            providers: Layer.mergeAll(Cloudflare.providers(), Docker.providers()),
            state: Alchemy.inMemoryState(),
          },
          uptimeStackProgram,
        );

        // Prod fails closed when neither UPTIME_DOCKER_SSH_HOST nor PEAL_DOCKER_SSH_HOST is set
        const missingHostExit = yield* testUptimeStack.pipe(
          Effect.provide(makeTestHarness("prod", {})),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(missingHostExit));

        // Partial Telegram pairs fail closed
        for (const partialEnv of [
          {
            AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-prod-bot-credential",
            UPTIME_DOCKER_SSH_HOST: "ssh://ops@sandbox-ssh.peal.example",
          },
          {
            STAGING_AXIOM_TELEGRAM_CHAT_ID: "-1000000000002",
            UPTIME_DOCKER_SSH_HOST: "ssh://ops@sandbox-ssh.peal.example",
          },
        ]) {
          const partialExit = yield* testUptimeStack.pipe(
            Effect.provide(makeTestHarness("prod", partialEnv)),
            Effect.scoped,
            Effect.exit,
          );
          assert.isTrue(Exit.isFailure(partialExit));
        }

        // Valid prod compilation prioritizes UPTIME_DOCKER_SSH_HOST and retains data volumes
        const compiled = yield* testUptimeStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-prod-bot-credential",
              AXIOM_TELEGRAM_CHAT_ID: "-1000000000001",
              PEAL_DOCKER_SSH_HOST: "ssh://deploy@wrong-scaleway.peal.example",
              STAGING_AXIOM_TELEGRAM_BOT_TOKEN: "synthetic-staging-bot-credential",
              STAGING_AXIOM_TELEGRAM_CHAT_ID: "-1000000000002",
              UPTIME_DOCKER_SSH_HOST: "ssh://ops@sandbox-ssh.peal.example",
            }),
          ),
          Effect.scoped,
        );

        assert.equal(
          readProp(compiled.resources, { key: "docker", logicalId: "PealUptimeDockerHost" }),
          "host=ssh://ops@sandbox-ssh.peal.example",
        );
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "PealUptimeDockerHost" }),
          "peal-uptime-host",
        );
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "MonitorData" }),
          "peal-uptime-monitor",
        );
        assert.equal(compiled.resources["MonitorData"]?.RemovalPolicy, "retain");
        assert.equal(compiled.resources["MonitorData"]?.Adopt, true);
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "StatusData" }),
          "peal-uptime-status",
        );
        assert.equal(compiled.resources["StatusData"]?.RemovalPolicy, "retain");
        assert.isUndefined(compiled.resources["StatusData"]?.Adopt);
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "CaddyData" }),
          "peal-uptime-caddy-data",
        );
        assert.equal(compiled.resources["CaddyData"]?.RemovalPolicy, "retain");
        assert.equal(compiled.resources["CaddyData"]?.Adopt, true);
        assert.equal(compiled.output.dnsResolver, "1.1.1.1");
        assert.equal(compiled.output.prodAlerting, "telegram");
        assert.equal(compiled.output.stagingAlerting, "telegram");
      }).pipe(Effect.asVoid),
  );

  it.live(
    "ignores volatile Axiom.ApiToken usage timestamps during drift while keeping real drift and deletions",
    () =>
      Effect.gen(function* () {
        const baseToken = {
          datasetCapabilities: {
            "peal-prod-logs": { ingest: ["create"] },
            "peal-prod-metrics": { ingest: ["create"] },
            "peal-prod-traces": { ingest: ["create"] },
          },
          description: "Scoped OTEL ingest token for Peal prod",
          id: "tok_synthetic_prod",
          name: "peal-prod-otel-ingest",
          orgCapabilities: {},
        };

        let responseMode: "used" | "renamed" | "missing" = "used";

        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              fetch(request) {
                const pathname = new URL(request.url).pathname;

                if (pathname !== `/v2/tokens/${baseToken.id}`) {
                  return Response.json({ message: "not found" }, { status: 404 });
                }

                if (responseMode === "missing") {
                  return Response.json({ message: "token not found" }, { status: 404 });
                }

                if (responseMode === "renamed") {
                  return Response.json({
                    ...baseToken,
                    ingestLastUsed: "2026-12-21T15:38:20Z",
                    name: "peal-prod-otel-ingest-drifted",
                  });
                }

                return Response.json({
                  ...baseToken,
                  apiLastUsed: "2026-12-21T15:30:00Z",
                  ingestLastUsed: "2026-12-21T15:38:20Z",
                });
              },
              hostname: "127.0.0.1",
              port: 0,
            }),
          ),
          (started) => Effect.promise(() => started.stop(true)),
        );

        const apiBaseUrl = `http://127.0.0.1:${String(server.port)}`;
        const axiomCredentials = Layer.succeed(
          Axiom.Credentials,
          Effect.succeed({
            apiBaseUrl,
            apiKey: Redacted.make("synthetic-axiom-admin-key"),
            orgId: "synthetic-org",
          }),
        );

        const makeTokenState = (ingestLastUsed: string | null | undefined) =>
          Alchemy.inMemoryState({
            [TELEMETRY_STACK_NAME]: {
              prod: {
                OtelIngestToken: {
                  attr: {
                    ...baseToken,
                    ...(ingestLastUsed !== undefined ? { ingestLastUsed } : {}),
                    token: Redacted.make("synthetic-otel-ingest-bearer"),
                  },
                  bindings: [],
                  downstream: [],
                  fqn: "OtelIngestToken",
                  instanceId: "inst_otel_ingest_token",
                  kind: "resource" as const,
                  logicalId: "OtelIngestToken",
                  namespace: undefined,
                  props: {
                    datasetCapabilities: baseToken.datasetCapabilities,
                    description: baseToken.description,
                    name: baseToken.name,
                  },
                  providerVersion: 0,
                  resourceType: Axiom.ApiToken.Type,
                  status: "created" as const,
                },
              },
            },
          });

        const runDrift = (
          providers:
            | ReturnType<typeof Axiom.providers>
            | ReturnType<typeof telemetryAxiomProviders>,
          ingestLastUsed: string | null | undefined,
        ) => {
          const stackLayer = Layer.succeed(Stack, {
            actions: {},
            bindings: {},
            name: TELEMETRY_STACK_NAME,
            resources: {},
            stage: "prod",
          });
          const runtimeDeps = Layer.mergeAll(AuthProvidersLive, axiomCredentials, stackLayer).pipe(
            Layer.provideMerge(makeTestHarness("prod", {})),
          );

          return Drift.detect({ name: TELEMETRY_STACK_NAME, stage: "prod" }).pipe(
            Effect.provide(
              Layer.mergeAll(providers, makeTokenState(ingestLastUsed)).pipe(
                Layer.provideMerge(runtimeDeps),
              ),
            ),
          );
        };

        // Upstream Axiom.providers() reports false-positive drift once ingestLastUsed/apiLastUsed move
        responseMode = "used";
        const upstreamResult = yield* runDrift(Axiom.providers(), undefined);
        assert.equal(upstreamResult.resources["OtelIngestToken"]?.action, "drifted");

        // TelemetryStack's wrapped provider stays unchanged when only usage timestamps advance
        const cleanFromUnset = yield* runDrift(telemetryAxiomProviders(), undefined);
        assert.equal(cleanFromUnset.resources["OtelIngestToken"]?.action, "unchanged");

        const cleanFromNull = yield* runDrift(telemetryAxiomProviders(), null);
        assert.equal(cleanFromNull.resources["OtelIngestToken"]?.action, "unchanged");

        const cleanFromPreviousTimestamp = yield* runDrift(
          telemetryAxiomProviders(),
          "2026-12-19T22:28:39Z",
        );
        assert.equal(cleanFromPreviousTimestamp.resources["OtelIngestToken"]?.action, "unchanged");

        // Real configuration drift still surfaces as drifted
        responseMode = "renamed";
        const configDrift = yield* runDrift(telemetryAxiomProviders(), undefined);
        assert.equal(configDrift.resources["OtelIngestToken"]?.action, "drifted");

        // Deleted token still surfaces as missing
        responseMode = "missing";
        const missingToken = yield* runDrift(telemetryAxiomProviders(), undefined);
        assert.equal(missingToken.resources["OtelIngestToken"]?.action, "missing");
      }).pipe(Effect.scoped, Effect.asVoid),
  );

  it.live(
    "plans automated encrypted PostgreSQL backups only when PEAL_BACKUP_ENCRYPTION_KEY is set, enforcing EU R2 lock < lifecycle, least-privilege token, container hardening, and secret isolation (T5)",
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

        const prodPinnedServerImage =
          "ghcr.io/peal-social/peal@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        const prodBaseEnv = {
          AXIOM_API_TOKEN: "xaat-synthetic-prod-token-0123456789",
          AXIOM_OTLP_ENDPOINT: "https://eu-central-1.aws.edge.axiom.co",
          BETTER_AUTH_SECRET: "prod-better-auth-secret-0123456789abcdef",
          PEAL_DOCKER_SSH_HOST: "ssh://deploy@scaleway-eu.peal.example",
          PEAL_ENCRYPTION_KEY: "prod-encryption-key-0123456789abcdef",
          PEAL_POSTGRES_PASSWORD: "prod-pg-p@ss:word/123456",
          PEAL_SERVER_IMAGE: prodPinnedServerImage,
          RESEND_API_KEY: "re_test_synthetic_peal_stacks_01",
          STRIPE_API_KEY: "sk_test_synthetic_peal_stacks_01",
        };
        const validBackupKey = "prod-backup-encryption-key-separate-0123456789abcdef";

        // 1. Without PEAL_BACKUP_ENCRYPTION_KEY: zero backup resources in staging and prod
        for (const [stage, env] of [
          ["staging", STAGE_SECRETS],
          ["prod", prodBaseEnv],
        ] as const) {
          const compiled = yield* testAppStack.pipe(
            Effect.provide(makeTestHarness(stage, env)),
            Effect.scoped,
          );
          const ids = Object.keys(compiled.resources);
          assert.deepEqual(
            ids.filter((id) => id.startsWith("PealBackup") || id === "PealPostgresBackup"),
            [],
            `Expected no backup resources in ${stage} when PEAL_BACKUP_ENCRYPTION_KEY is unset`,
          );
        }

        // 2. Weak, placeholder, or reused keys fail the plan
        for (const badBackupKey of [
          "short-key",
          "dev-only-backup-encryption-key-0123456789abcdef",
          "replace-me-backup-encryption-key-0123456789abcdef",
          prodBaseEnv.PEAL_ENCRYPTION_KEY,
          prodBaseEnv.PEAL_POSTGRES_PASSWORD,
          prodBaseEnv.BETTER_AUTH_SECRET,
        ]) {
          const badExit = yield* testAppStack.pipe(
            Effect.provide(
              makeTestHarness("prod", {
                ...prodBaseEnv,
                PEAL_BACKUP_ENCRYPTION_KEY: badBackupKey,
              }),
            ),
            Effect.scoped,
            Effect.exit,
          );
          assert.isTrue(
            Exit.isFailure(badExit),
            `Expected AppStack plan to reject invalid/reused PEAL_BACKUP_ENCRYPTION_KEY`,
          );
          assert.isFalse(
            String(badExit).includes(badBackupKey),
            "Plan error message must never leak secret values",
          );
        }

        // 3. Enabled in staging: backup bucket is NOT RemovalPolicy.protect
        const stagingEnabled = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("staging", {
              ...STAGE_SECRETS,
              PEAL_BACKUP_ENCRYPTION_KEY: validBackupKey,
            }),
          ),
          Effect.scoped,
        );
        assert.notEqual(stagingEnabled.resources["PealBackupBucket"]?.RemovalPolicy, "protect");

        // 4. Enabled in prod: verify all 5 backup resources, EU R2 rules, token scope, hardening, and server isolation
        const prodEnabled = yield* testAppStack.pipe(
          Effect.provide(
            makeTestHarness("prod", {
              ...prodBaseEnv,
              PEAL_BACKUP_ENCRYPTION_KEY: validBackupKey,
            }),
          ),
          Effect.scoped,
        );

        const prodIds = Object.keys(prodEnabled.resources);
        assert.isTrue(prodIds.includes("PealBackupBucket"));
        assert.isTrue(prodIds.includes("PealBackupS3Token"));
        assert.isTrue(prodIds.includes("PealBackupImage"));
        assert.isTrue(prodIds.includes("PealBackupWork"));
        assert.isTrue(prodIds.includes("PealPostgresBackup"));

        // Bucket: EU + weur + protected in prod + lifecycle 432000s + lock 345600s + lock < lifecycle
        assert.equal(prodEnabled.resources["PealBackupBucket"]?.RemovalPolicy, "protect");
        assert.equal(
          readProp(prodEnabled.resources, { key: "jurisdiction", logicalId: "PealBackupBucket" }),
          "eu",
        );
        assert.equal(
          readProp(prodEnabled.resources, { key: "locationHint", logicalId: "PealBackupBucket" }),
          "weur",
        );
        assert.equal(
          readProp(prodEnabled.resources, { key: "name", logicalId: "PealBackupBucket" }),
          "peal-prod-postgres-backups",
        );

        // 5. A published backup image runs as it is. Building one costs every plan a build on the server.
        const publishedImage = `ghcr.io/peal-social/peal@sha256:${"b".repeat(64)}`;
        const planWithImage = (image: string) =>
          testAppStack.pipe(
            Effect.provide(
              makeTestHarness("prod", {
                ...prodBaseEnv,
                PEAL_BACKUP_ENCRYPTION_KEY: validBackupKey,
                PEAL_BACKUP_IMAGE: image,
              }),
            ),
            Effect.scoped,
          );
        const prodPublished = yield* planWithImage(publishedImage);
        assert.isUndefined(prodPublished.resources["PealBackupImage"]);
        assert.equal(
          readProp(prodPublished.resources, { key: "image", logicalId: "PealPostgresBackup" }),
          publishedImage,
        );
        const prodWithoutImage = yield* planWithImage("");
        assert.isDefined(prodWithoutImage.resources["PealBackupImage"]);
        const movableTag = yield* Effect.exit(
          planWithImage("ghcr.io/peal-social/peal:backup-sha-111111111111"),
        );
        assert.isTrue(Exit.isFailure(movableTag));

        const lifecycleRules = readProp(prodEnabled.resources, {
          key: "lifecycleRules",
          logicalId: "PealBackupBucket",
        });
        assert.isTrue(Array.isArray(lifecycleRules));
        let expireMaxAge = -1;
        let abortMaxAge = -1;
        if (Array.isArray(lifecycleRules)) {
          for (const rule of lifecycleRules) {
            if (!Predicate.isObject(rule)) continue;
            if (
              rule["id"] === "expire-backups" &&
              Predicate.isObject(rule["deleteObjectsTransition"])
            ) {
              const cond = rule["deleteObjectsTransition"]["condition"];
              if (Predicate.isObject(cond) && Predicate.isNumber(cond["maxAge"])) {
                expireMaxAge = cond["maxAge"];
              }
            }
            if (
              rule["id"] === "abort-incomplete-uploads" &&
              Predicate.isObject(rule["abortMultipartUploadsTransition"])
            ) {
              const cond = rule["abortMultipartUploadsTransition"]["condition"];
              if (Predicate.isObject(cond) && Predicate.isNumber(cond["maxAge"])) {
                abortMaxAge = cond["maxAge"];
              }
            }
          }
        }
        assert.equal(abortMaxAge, 86_400);
        assert.equal(expireMaxAge, 432_000);

        const locks = readProp(prodEnabled.resources, {
          key: "locks",
          logicalId: "PealBackupBucket",
        });
        assert.isTrue(Array.isArray(locks));
        let lockMaxAge = -1;
        if (Array.isArray(locks) && Predicate.isObject(locks[0])) {
          const cond = locks[0]["condition"];
          if (Predicate.isObject(cond) && Predicate.isNumber(cond["maxAgeSeconds"])) {
            lockMaxAge = cond["maxAgeSeconds"];
          }
        }
        assert.equal(lockMaxAge, 345_600);
        assert.isTrue(lockMaxAge < expireMaxAge, "R2 object lock must stay shorter than lifecycle");
        assert.equal(BACKUP_LOCK_DAYS, 4);

        // Retention constant parity with packages/server/src/backup/BackupScope.ts
        const serverBackupScope = readFileSync(
          resolve(import.meta.dirname, "../../server/src/backup/BackupScope.ts"),
          "utf8",
        );
        const retentionMatch = /export const BACKUP_RETENTION_DAYS = (?<days>\d+);/u.exec(
          serverBackupScope,
        );
        assert.isDefined(retentionMatch?.groups?.["days"]);
        assert.equal(BACKUP_RETENTION_DAYS, Number(retentionMatch?.groups?.["days"] ?? "-1"));

        // Backup S3 token policy references ONLY the backup bucket (resolved via Output graph)
        const tokenPolicies = readProp(prodEnabled.resources, {
          key: "policies",
          logicalId: "PealBackupS3Token",
        });
        assert.isTrue(Array.isArray(tokenPolicies) && tokenPolicies.length === 1);
        if (Array.isArray(tokenPolicies) && tokenPolicies[0] !== undefined) {
          const resolvedPolicy: unknown = yield* Output.evaluate(tokenPolicies[0], {
            PealBackupBucket: {
              accountId: "acct_eu_01",
              bucketName: "peal-prod-postgres-backups",
              jurisdiction: "eu",
            },
          }).pipe(Effect.provide(Alchemy.inMemoryState()));
          assert.isTrue(Predicate.isObject(resolvedPolicy));
          if (
            Predicate.isObject(resolvedPolicy) &&
            Predicate.isObject(resolvedPolicy["resources"])
          ) {
            assert.deepEqual(Object.keys(resolvedPolicy["resources"]), [
              "com.cloudflare.edge.r2.bucket.acct_eu_01_eu_peal-prod-postgres-backups",
            ]);
          }
        }

        // Sidecar container hardening: no ports, no added caps, capDrop ALL, readOnlyRootFilesystem, user 999:999
        assert.isUndefined(
          readProp(prodEnabled.resources, { key: "ports", logicalId: "PealPostgresBackup" }),
        );
        assert.isUndefined(
          readProp(prodEnabled.resources, { key: "capAdd", logicalId: "PealPostgresBackup" }),
        );
        assert.deepEqual(
          readProp(prodEnabled.resources, { key: "capDrop", logicalId: "PealPostgresBackup" }),
          ["ALL"],
        );
        assert.equal(
          readProp(prodEnabled.resources, {
            key: "noNewPrivileges",
            logicalId: "PealPostgresBackup",
          }),
          true,
        );
        assert.equal(
          readProp(prodEnabled.resources, {
            key: "readOnlyRootFilesystem",
            logicalId: "PealPostgresBackup",
          }),
          true,
        );
        assert.equal(
          readProp(prodEnabled.resources, { key: "user", logicalId: "PealPostgresBackup" }),
          "999:999",
        );
        assert.deepEqual(
          readProp(prodEnabled.resources, { key: "tmpfs", logicalId: "PealPostgresBackup" }),
          [
            { path: "/tmp", size: "64m" },
            { path: "/var/lib/postgresql", size: "1m" },
          ],
        );
        assert.notEqual(prodEnabled.resources["PealBackupWork"]?.RemovalPolicy, "protect");

        // PealServer NEVER receives PEAL_BACKUP_ENCRYPTION_KEY or backup S3 token/bucket credentials
        const serverEnv = readProp(prodEnabled.resources, {
          key: "environment",
          logicalId: "PealServer",
        });
        assert.isTrue(Predicate.isObject(serverEnv));
        if (Predicate.isObject(serverEnv)) {
          assert.isUndefined(serverEnv["PEAL_BACKUP_ENCRYPTION_KEY"]);
          const mediaRefs = {
            PealBackupBucket: {
              accountId: "acct_eu_01",
              bucketName: "peal-prod-postgres-backups",
              jurisdiction: "eu",
            },
            PealBackupS3Token: {
              tokenId: "backup_token_id_forbidden",
              value: Redacted.make("backup_token_secret_forbidden"),
            },
            PealMediaBucket: {
              accountId: "acct_eu_01",
              bucketName: "peal-prod-media",
              jurisdiction: "eu",
            },
            PealMediaS3Token: {
              tokenId: "media_token_id_expected",
              value: Redacted.make("media_token_secret_expected"),
            },
          };
          const resolvedServerBucket: unknown = yield* Output.evaluate(
            serverEnv["S3_BUCKET"],
            mediaRefs,
          ).pipe(Effect.provide(Alchemy.inMemoryState()));
          const resolvedServerKeyId: unknown = yield* Output.evaluate(
            serverEnv["S3_ACCESS_KEY_ID"],
            mediaRefs,
          ).pipe(Effect.provide(Alchemy.inMemoryState()));
          assert.equal(resolvedServerBucket, "peal-prod-media");
          assert.isTrue(Redacted.isRedacted(resolvedServerKeyId));
          if (Redacted.isRedacted(resolvedServerKeyId)) {
            assert.equal(Redacted.value(resolvedServerKeyId), "media_token_id_expected");
          }
        }
      }).pipe(Effect.asVoid),
  );
});
