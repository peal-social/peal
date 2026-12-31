import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import {
  BACKUP_CRON_EXPRESSION,
  BACKUP_INSTANCE_TYPE,
  constantTimeTokenEquals,
  KEEPALIVE_CRON_EXPRESSION,
  PEAL_BACKUP_CONTAINER_KEY,
  PEAL_CLOUD_BACKUP_OBJECT_NAME,
  PEAL_CLOUD_JURISDICTION,
  PEAL_CLOUD_LOCATION_HINT,
  PEAL_CLOUD_PRIMARY_OBJECT_NAME,
  PEAL_SERVER_CONTAINER_KEY,
  PRIMARY_INACTIVITY_TIMEOUT_MS,
  PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS,
} from "../src/cloud-constants.ts";
import {
  CLOUD_POSTGRES_MAX_CONNECTIONS,
  CLOUD_STACK_NAME,
  cloudStackProgram,
  resolveCloudInstanceType,
  resolveDirectPlanetScaleUrl,
} from "../src/cloud.stack.ts";
import { PEAL_EU_RESIDENCY } from "../src/eu-config.ts";
import { BACKUP_LOCK_DAYS, BACKUP_RETENTION_DAYS } from "../src/postgres-backup.ts";
import { makeTestHarness, readProp, upstreamResourceIds } from "./support/harness.ts";

const CLOUD_STAGING_ENV = {
  BETTER_AUTH_SECRET: "synthetic-cloud-better-auth-3f9c2b7a6d5e4f10",
  DATABASE_URL:
    "postgresql://peal_staging:synthetic-ps-pass-9876543210@eu-central-1.pg.psdb.cloud:5432/peal?sslmode=verify-full",
  PEAL_BACKUP_ENCRYPTION_KEY: "synthetic-cloud-backup-key-9c4e1b7a2d8f6e30",
  PEAL_ENCRYPTION_KEY: "synthetic-cloud-encryption-7a1d9e8c5b4f3a20",
} satisfies Record<string, string>;

const compileCloudStage = (stage: string, env: Record<string, string>) =>
  Alchemy.Stack(
    CLOUD_STACK_NAME,
    {
      providers: Cloudflare.providers(),
      state: Alchemy.inMemoryState(),
    },
    cloudStackProgram,
  ).pipe(Effect.provide(makeTestHarness(stage, env)), Effect.scoped);

describe("PealCloud EU Cloudflare Containers + PlanetScale stack", () => {
  it("resolves PEAL_CLOUD_INSTANCE_TYPE with standard-1 default, supports standard-2, and rejects basic/lite/dev", () => {
    const defaultType = Effect.runSync(
      resolveCloudInstanceType.parse(ConfigProvider.fromUnknown({})),
    );
    assert.equal(defaultType, "standard-1");

    const standard1 = Effect.runSync(
      resolveCloudInstanceType.parse(
        ConfigProvider.fromUnknown({ PEAL_CLOUD_INSTANCE_TYPE: "standard-1" }),
      ),
    );
    assert.equal(standard1, "standard-1");

    const standard2 = Effect.runSync(
      resolveCloudInstanceType.parse(
        ConfigProvider.fromUnknown({ PEAL_CLOUD_INSTANCE_TYPE: "standard-2" }),
      ),
    );
    assert.equal(standard2, "standard-2");

    for (const forbidden of ["basic", "lite", "dev", "nano", "standard-99"]) {
      const exit = Effect.runSyncExit(
        resolveCloudInstanceType.parse(
          ConfigProvider.fromUnknown({ PEAL_CLOUD_INSTANCE_TYPE: forbidden }),
        ),
      );
      assert.isTrue(
        Exit.isFailure(exit),
        `Expected PEAL_CLOUD_INSTANCE_TYPE="${forbidden}" to be rejected for the app server`,
      );
    }
  });

  it("enforces direct :5432 PostgreSQL DATABASE_URL and rejects pooled :6432 or malformed URLs", () => {
    const explicit5432 = Effect.runSync(
      resolveDirectPlanetScaleUrl.parse(
        ConfigProvider.fromUnknown({
          DATABASE_URL:
            "postgresql://peal:synthetic-pass-012345@aws.connect.psdb.cloud:5432/peal?sslmode=verify-full",
        }),
      ),
    );
    assert.isTrue(Redacted.isRedacted(explicit5432));

    const implicit5432 = Effect.runSync(
      resolveDirectPlanetScaleUrl.parse(
        ConfigProvider.fromUnknown({
          DATABASE_URL: "postgres://peal:synthetic-pass-012345@aws.connect.psdb.cloud/peal",
        }),
      ),
    );
    assert.isTrue(Redacted.isRedacted(implicit5432));

    for (const invalidUrl of [
      "",
      "https://aws.connect.psdb.cloud:5432/peal",
      "postgresql://peal:synthetic-pass@aws.connect.psdb.cloud:6432/peal?sslmode=verify-full",
      "postgresql://peal@aws.connect.psdb.cloud:5432/peal",
      "postgresql://peal:synthetic-pass@aws.connect.psdb.cloud:5432/",
    ]) {
      const exit = Effect.runSyncExit(
        resolveDirectPlanetScaleUrl.parse(ConfigProvider.fromUnknown({ DATABASE_URL: invalidUrl })),
      );
      assert.isTrue(Exit.isFailure(exit), `Expected DATABASE_URL="${invalidUrl}" to be rejected`);
    }
  });

  it.live("compares ops tokens in constant time and rejects empty or mismatched tokens", () =>
    Effect.promise(async () => {
      assert.isTrue(
        await constantTimeTokenEquals({
          expected: "synthetic-ops-token-0123456789abcdef",
          provided: "synthetic-ops-token-0123456789abcdef",
        }),
      );
      assert.isFalse(
        await constantTimeTokenEquals({
          expected: "synthetic-ops-token-0123456789abcdef",
          provided: "synthetic-ops-token-0123456789abcde0",
        }),
      );
      assert.isFalse(
        await constantTimeTokenEquals({
          expected: "synthetic-ops-token-0123456789abcdef",
          provided: "short",
        }),
      );
      assert.isFalse(await constantTimeTokenEquals({ expected: "", provided: "" }));
      assert.isFalse(await constantTimeTokenEquals({ expected: "token", provided: "" }));
    }),
  );

  it.live(
    "provisions EU Cloudflare Containers (durable_object), EU R2 media & backup buckets (4d lock < 5d expiry), Worker routes, crons, disabled Cloudflare logging, and PEAL_POSTGRES_MAX_CONNECTIONS=16",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          AXIOM_API_TOKEN: "xaat-synthetic-staging-token-0123456789",
          AXIOM_OTLP_ENDPOINT: "https://eu-central-1.aws.edge.axiom.co",
          PEAL_CLOUD_INSTANCE_TYPE: "standard-2",
          PEAL_CLOUD_OPS_TOKEN: "synthetic-staging-ops-token-0123456789abcdef",
        });

        const resourceIds = Object.keys(compiled.resources);
        assert.isTrue(resourceIds.includes("PealCloudMediaBucket"));
        assert.isTrue(resourceIds.includes("PealCloudMediaS3Token"));
        assert.isTrue(resourceIds.includes("PealCloudBackupBucket"));
        assert.isTrue(resourceIds.includes("PealCloudBackupS3Token"));
        assert.isTrue(resourceIds.includes(PEAL_SERVER_CONTAINER_KEY));
        assert.isTrue(resourceIds.includes(PEAL_BACKUP_CONTAINER_KEY));
        assert.isTrue(resourceIds.includes("PealCloudWorker"));

        // Must never provision Hyperdrive, Scaleway/Docker, Cloudflare Tunnel, or DNS records.
        for (const resource of Object.values(compiled.resources)) {
          assert.isFalse(
            resource.Type.startsWith("Docker."),
            `PealCloud must not provision Docker resources (found ${resource.Type})`,
          );
          assert.isFalse(
            resource.Type.includes("Hyperdrive"),
            `PealCloud must not provision Hyperdrive (found ${resource.Type})`,
          );
          assert.isFalse(
            resource.Type.includes("Tunnel"),
            `PealCloud must not touch Cloudflare Tunnel (found ${resource.Type})`,
          );
          assert.isFalse(
            resource.Type.includes("DNS"),
            `PealCloud must not modify DNS records (found ${resource.Type})`,
          );
        }

        // Scheduling policy must strictly be durable_object (never fleet default) and logs disabled.
        for (const containerId of [PEAL_SERVER_CONTAINER_KEY, PEAL_BACKUP_CONTAINER_KEY]) {
          assert.equal(
            readProp(compiled.resources, { key: "schedulingPolicy", logicalId: containerId }),
            "durable_object",
          );
          assert.deepEqual(
            readProp(compiled.resources, { key: "observability", logicalId: containerId }),
            { logs: { enabled: false } },
          );
        }

        // Worker configuration: both staging routes, both crons, zero logpush/observability.
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "PealCloudWorker" }),
          "peal-cloud-staging",
        );
        assert.equal(
          readProp(compiled.resources, { key: "logpush", logicalId: "PealCloudWorker" }),
          false,
        );
        assert.equal(
          readProp(compiled.resources, { key: "workersDev", logicalId: "PealCloudWorker" }),
          false,
        );
        assert.deepEqual(
          readProp(compiled.resources, { key: "observability", logicalId: "PealCloudWorker" }),
          {
            enabled: false,
            logs: { enabled: false, invocationLogs: false },
            traces: { enabled: false },
          },
        );
        assert.deepEqual(
          readProp(compiled.resources, { key: "crons", logicalId: "PealCloudWorker" }),
          [KEEPALIVE_CRON_EXPRESSION, BACKUP_CRON_EXPRESSION],
        );
        assert.deepEqual(
          readProp(compiled.resources, { key: "routes", logicalId: "PealCloudWorker" }),
          [
            { pattern: "staging-api.peal.social/*", zoneName: "peal.social" },
            { pattern: "staging-app.peal.social/*", zoneName: "peal.social" },
          ],
        );

        // EU R2 Media bucket
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "PealCloudMediaBucket" }),
          "peal-cloud-staging-media",
        );
        assert.equal(
          readProp(compiled.resources, { key: "jurisdiction", logicalId: "PealCloudMediaBucket" }),
          PEAL_EU_RESIDENCY.cloudflareJurisdiction,
        );
        assert.equal(
          readProp(compiled.resources, { key: "locationHint", logicalId: "PealCloudMediaBucket" }),
          PEAL_EU_RESIDENCY.cloudflareLocationHint,
        );

        // EU R2 Backup bucket: 4d object lock strictly shorter than 5d lifecycle expiry, 1d multipart abort.
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "PealCloudBackupBucket" }),
          "peal-cloud-staging-postgres-backups",
        );
        assert.equal(
          readProp(compiled.resources, { key: "jurisdiction", logicalId: "PealCloudBackupBucket" }),
          PEAL_EU_RESIDENCY.cloudflareJurisdiction,
        );
        assert.equal(
          readProp(compiled.resources, { key: "locationHint", logicalId: "PealCloudBackupBucket" }),
          PEAL_EU_RESIDENCY.cloudflareLocationHint,
        );
        assert.isBelow(BACKUP_LOCK_DAYS, BACKUP_RETENTION_DAYS);

        const lifecycleRules = readProp(compiled.resources, {
          key: "lifecycleRules",
          logicalId: "PealCloudBackupBucket",
        });
        assert.deepEqual(lifecycleRules, [
          {
            abortMultipartUploadsTransition: { condition: { maxAge: 86_400, type: "Age" } },
            enabled: true,
            id: "abort-incomplete-uploads",
            prefix: "",
          },
          {
            deleteObjectsTransition: {
              condition: { maxAge: BACKUP_RETENTION_DAYS * 86_400, type: "Age" },
            },
            enabled: true,
            id: "expire-backups",
            prefix: "",
          },
        ]);

        const locks = readProp(compiled.resources, {
          key: "locks",
          logicalId: "PealCloudBackupBucket",
        });
        assert.deepEqual(locks, [
          {
            condition: { maxAgeSeconds: BACKUP_LOCK_DAYS * 86_400, type: "Age" },
            enabled: true,
            id: "lock-recent-backups",
            prefix: "",
          },
        ]);

        // Worker env bindings: verify instance type, ops token redaction, and container env payloads.
        const workerEnv = readProp(compiled.resources, {
          key: "env",
          logicalId: "PealCloudWorker",
        });
        assert.isTrue(Predicate.isObject(workerEnv));

        if (Predicate.isObject(workerEnv)) {
          assert.equal(workerEnv["PEAL_CLOUD_INSTANCE_TYPE"], "standard-2");
          assert.isTrue(Redacted.isRedacted(workerEnv["PEAL_CLOUD_OPS_TOKEN"]));

          const serverEnvOutput = workerEnv["PEAL_SERVER_CONTAINER_ENV"];
          const backupEnvOutput = workerEnv["PEAL_BACKUP_CONTAINER_ENV"];
          assert.isTrue(Output.isOutput(serverEnvOutput));
          assert.isTrue(Output.isOutput(backupEnvOutput));
          assert.isTrue(upstreamResourceIds(serverEnvOutput).includes("PealCloudMediaBucket"));
          assert.isTrue(upstreamResourceIds(serverEnvOutput).includes("PealCloudMediaS3Token"));
          assert.isTrue(upstreamResourceIds(backupEnvOutput).includes("PealCloudBackupBucket"));
          assert.isTrue(upstreamResourceIds(backupEnvOutput).includes("PealCloudBackupS3Token"));

          const syntheticResources = {
            PealCloudBackupBucket: {
              accountId: "acct-eu-test",
              bucketName: "peal-cloud-staging-postgres-backups",
              jurisdiction: "eu",
            },
            PealCloudBackupS3Token: {
              tokenId: "backup-token-id",
              value: Redacted.make("backup-token-value"),
            },
            PealCloudMediaBucket: {
              accountId: "acct-eu-test",
              bucketName: "peal-cloud-staging-media",
              jurisdiction: "eu",
            },
            PealCloudMediaS3Token: {
              tokenId: "media-token-id",
              value: Redacted.make("media-token-value"),
            },
          };

          const serverEnvResolved = yield* Output.evaluate(
            serverEnvOutput,
            syntheticResources,
          ).pipe(Effect.provide(Alchemy.inMemoryState()));
          assert.isTrue(Redacted.isRedacted(serverEnvResolved));

          if (Redacted.isRedacted(serverEnvResolved)) {
            const parsedServerEnv: unknown = JSON.parse(String(Redacted.value(serverEnvResolved)));
            assert.isTrue(Predicate.isObject(parsedServerEnv));

            if (Predicate.isObject(parsedServerEnv)) {
              assert.equal(
                parsedServerEnv["PEAL_POSTGRES_MAX_CONNECTIONS"],
                CLOUD_POSTGRES_MAX_CONNECTIONS,
              );
              assert.equal(parsedServerEnv["PEAL_POSTGRES_MAX_CONNECTIONS"], "16");
              assert.equal(parsedServerEnv["PEAL_API_URL"], "https://staging-api.peal.social");
              assert.equal(parsedServerEnv["PEAL_APP_URL"], "https://staging-app.peal.social");
              assert.equal(parsedServerEnv["PORT"], "3001");
              assert.equal(parsedServerEnv["S3_BUCKET"], "peal-cloud-staging-media");
              assert.equal(
                parsedServerEnv["S3_ENDPOINT"],
                "https://acct-eu-test.eu.r2.cloudflarestorage.com",
              );
              assert.equal(parsedServerEnv["AXIOM_TRACES_DATASET"], "peal-staging-traces");
              assert.equal(parsedServerEnv["AXIOM_LOGS_DATASET"], "peal-staging-logs");
              assert.equal(parsedServerEnv["AXIOM_METRICS_DATASET"], "peal-staging-metrics");
              assert.equal(
                parsedServerEnv["AXIOM_OTLP_ENDPOINT"],
                "https://eu-central-1.aws.edge.axiom.co",
              );
              assert.equal(
                parsedServerEnv["AXIOM_API_TOKEN"],
                "xaat-synthetic-staging-token-0123456789",
              );
            }
          }

          const backupEnvResolved = yield* Output.evaluate(
            backupEnvOutput,
            syntheticResources,
          ).pipe(Effect.provide(Alchemy.inMemoryState()));
          assert.isTrue(Redacted.isRedacted(backupEnvResolved));

          if (Redacted.isRedacted(backupEnvResolved)) {
            const parsedBackupEnv: unknown = JSON.parse(String(Redacted.value(backupEnvResolved)));
            assert.isTrue(Predicate.isObject(parsedBackupEnv));

            if (Predicate.isObject(parsedBackupEnv)) {
              assert.equal(parsedBackupEnv["DATABASE_URL"], CLOUD_STAGING_ENV["DATABASE_URL"]);
              assert.equal(
                parsedBackupEnv["PEAL_BACKUP_ENCRYPTION_KEY"],
                CLOUD_STAGING_ENV["PEAL_BACKUP_ENCRYPTION_KEY"],
              );
              assert.equal(parsedBackupEnv["S3_BUCKET"], "peal-cloud-staging-postgres-backups");
              assert.equal(
                parsedBackupEnv["S3_ENDPOINT"],
                "https://acct-eu-test.eu.r2.cloudflarestorage.com",
              );
              assert.equal(parsedBackupEnv["AXIOM_LOGS_DATASET"], "peal-staging-logs");
            }
          }
        }
      }).pipe(Effect.asVoid),
  );

  it.live(
    "rejects basic instance type, reused backup keys, and prod dataset overrides in staging",
    () =>
      Effect.gen(function* () {
        const basicInstanceExit = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          PEAL_CLOUD_INSTANCE_TYPE: "basic",
        }).pipe(Effect.exit);
        assert.isTrue(
          Exit.isFailure(basicInstanceExit),
          "PealCloud must reject PEAL_CLOUD_INSTANCE_TYPE=basic for the app server",
        );

        for (const reusedSecretName of ["PEAL_ENCRYPTION_KEY", "BETTER_AUTH_SECRET"] as const) {
          const reusedKeyExit = yield* compileCloudStage("staging", {
            ...CLOUD_STAGING_ENV,
            PEAL_BACKUP_ENCRYPTION_KEY: CLOUD_STAGING_ENV[reusedSecretName] ?? "",
          }).pipe(Effect.exit);
          assert.isTrue(
            Exit.isFailure(reusedKeyExit),
            `PEAL_BACKUP_ENCRYPTION_KEY reusing ${reusedSecretName} must fail closed`,
          );
        }

        const reusedOpsExit = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          PEAL_CLOUD_OPS_TOKEN: CLOUD_STAGING_ENV["PEAL_BACKUP_ENCRYPTION_KEY"] ?? "",
        }).pipe(Effect.exit);
        assert.isTrue(
          Exit.isFailure(reusedOpsExit),
          "PEAL_BACKUP_ENCRYPTION_KEY reusing PEAL_CLOUD_OPS_TOKEN must fail closed",
        );

        const prodDatasetExit = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          AXIOM_LOGS_DATASET: "peal-prod-logs",
        }).pipe(Effect.exit);
        assert.isTrue(
          Exit.isFailure(prodDatasetExit),
          "Staging PealCloud must reject production Axiom dataset names",
        );
      }).pipe(Effect.asVoid),
  );

  it.live(
    "uses published PEAL_BACKUP_IMAGE when set and falls back to Dockerfile build otherwise",
    () =>
      Effect.gen(function* () {
        const publishedBackupImage =
          "ghcr.io/peal-social/peal-backup@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

        const withPublished = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          PEAL_BACKUP_IMAGE: publishedBackupImage,
        });
        assert.equal(
          readProp(withPublished.resources, {
            key: "image",
            logicalId: PEAL_BACKUP_CONTAINER_KEY,
          }),
          publishedBackupImage,
        );
        assert.isUndefined(
          readProp(withPublished.resources, {
            key: "dockerfile",
            logicalId: PEAL_BACKUP_CONTAINER_KEY,
          }),
        );

        const withoutPublished = yield* compileCloudStage("staging", CLOUD_STAGING_ENV);
        assert.isUndefined(
          readProp(withoutPublished.resources, {
            key: "image",
            logicalId: PEAL_BACKUP_CONTAINER_KEY,
          }),
        );
        const dockerfile = readProp(withoutPublished.resources, {
          key: "dockerfile",
          logicalId: PEAL_BACKUP_CONTAINER_KEY,
        });
        assert.isTrue(
          Predicate.isString(dockerfile) &&
            dockerfile.endsWith("docker/postgres-backup/Dockerfile"),
        );
      }).pipe(Effect.asVoid),
  );

  it.live(
    "omits PEAL_CLOUD_OPS_TOKEN when unset, rejects weak ops tokens, and fails closed in prod without immutable image, Resend, and Axiom telemetry",
    () =>
      Effect.gen(function* () {
        const withoutOps = yield* compileCloudStage("staging", CLOUD_STAGING_ENV);
        const stagingEnv = readProp(withoutOps.resources, {
          key: "env",
          logicalId: "PealCloudWorker",
        });
        assert.isTrue(Predicate.isObject(stagingEnv));

        if (Predicate.isObject(stagingEnv)) {
          assert.isUndefined(stagingEnv["PEAL_CLOUD_OPS_TOKEN"]);
          assert.equal(stagingEnv["PEAL_CLOUD_INSTANCE_TYPE"], "standard-1");
        }

        const weakOpsExit = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          PEAL_CLOUD_OPS_TOKEN: "too-short",
        }).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(weakOpsExit), "Short PEAL_CLOUD_OPS_TOKEN must fail closed");

        const prodMissingTelemetryExit = yield* compileCloudStage("prod", {
          ...CLOUD_STAGING_ENV,
          PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
          RESEND_API_KEY: "re_test_synthetic_peal_cloud_01",
        }).pipe(Effect.exit);
        assert.isTrue(
          Exit.isFailure(prodMissingTelemetryExit),
          "Prod PealCloud must require Axiom telemetry",
        );

        const prodValid = yield* compileCloudStage("prod", {
          ...CLOUD_STAGING_ENV,
          AXIOM_API_TOKEN: "xaat-synthetic-prod-token-0123456789",
          AXIOM_OTLP_ENDPOINT: "https://eu-central-1.aws.edge.axiom.co",
          PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
          RESEND_API_KEY: "re_test_synthetic_peal_cloud_01",
        });
        assert.deepEqual(
          readProp(prodValid.resources, { key: "routes", logicalId: "PealCloudWorker" }),
          [
            { pattern: "api.peal.social/*", zoneName: "peal.social" },
            { pattern: "app.peal.social/*", zoneName: "peal.social" },
          ],
        );
      }).pipe(Effect.asVoid),
  );

  it("enforces EU jurisdiction, weur hint, 6h inactivity timeout, 1m alarm, and single-shot backup execution in the Worker/DO module and compiles cleanly with worker/tsconfig.json", () => {
    const workerSource = readFileSync(
      resolve(import.meta.dirname, "../worker/cloud-worker.ts"),
      "utf8",
    );

    assert.equal(PEAL_CLOUD_JURISDICTION, "eu");
    assert.equal(PEAL_CLOUD_LOCATION_HINT, "weur");
    assert.equal(PEAL_CLOUD_PRIMARY_OBJECT_NAME, "peal-primary");
    assert.equal(PEAL_CLOUD_BACKUP_OBJECT_NAME, "peal-backup");
    assert.equal(PRIMARY_INACTIVITY_TIMEOUT_MS, 21_600_000);
    assert.equal(PRIMARY_KEEPALIVE_ALARM_INTERVAL_MS, 60_000);
    assert.equal(BACKUP_INSTANCE_TYPE, "basic");

    assert.isTrue(
      workerSource.includes(
        "env.PEAL_CLOUD_PRIMARY.jurisdiction(PEAL_CLOUD_JURISDICTION).getByName(\n    PEAL_CLOUD_PRIMARY_OBJECT_NAME,\n    { locationHint: PEAL_CLOUD_LOCATION_HINT }",
      ),
      "Primary DO must be accessed exclusively via EU jurisdiction and weur locationHint",
    );
    assert.isTrue(
      workerSource.includes(
        "env.PEAL_CLOUD_BACKUP.jurisdiction(PEAL_CLOUD_JURISDICTION).getByName(\n    PEAL_CLOUD_BACKUP_OBJECT_NAME,\n    { locationHint: PEAL_CLOUD_LOCATION_HINT }",
      ),
      "Backup DO must be accessed exclusively via EU jurisdiction and weur locationHint",
    );
    assert.isTrue(workerSource.includes('["peal-backup", "once"]'));
    assert.isTrue(workerSource.includes("setInactivityTimeout(PRIMARY_INACTIVITY_TIMEOUT_MS)"));
    assert.isTrue(workerSource.includes("container.signal(SIGTERM_SIGNAL)"));
    assert.isTrue(workerSource.includes("await container.destroy()"));

    const result = Bun.spawnSync(
      ["bun", "x", "tsrs", "--noEmit", "--fast", "-p", "worker/tsconfig.json"],
      {
        cwd: resolve(import.meta.dirname, ".."),
        stderr: "pipe",
        stdout: "pipe",
      },
    );
    assert.equal(
      result.exitCode,
      0,
      `Worker TypeScript compilation failed:\n${result.stdout.toString()}\n${result.stderr.toString()}`,
    );
  });
});
