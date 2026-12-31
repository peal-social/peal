import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Planetscale from "@alchemy.run/planetscale";
import { assert, describe, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import {
  assembleContainerEnvironmentJson,
  BACKUP_CRON_EXPRESSION,
  BACKUP_ENV_CHUNK_KEYS,
  BACKUP_INSTANCE_TYPE,
  constantTimeTokenEquals,
  CONTAINER_ENV_CHUNK_MAX_BYTES,
  DB_RTT_BENCHMARK_SCRIPT,
  KEEPALIVE_CRON_EXPRESSION,
  PEAL_BACKUP_CONTAINER_KEY,
  PEAL_CLOUD_BACKUP_OBJECT_NAME,
  PEAL_CLOUD_JURISDICTION,
  PEAL_CLOUD_LOCATION_HINT,
  PEAL_CLOUD_PRIMARY_OBJECT_NAME,
  PEAL_SERVER_CONTAINER_KEY,
  PRIMARY_BOOT_GRACE_MS,
  PRIMARY_INACTIVITY_TIMEOUT_MS,
  PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS,
  SERVER_ENV_CHUNK_KEYS,
  SERVER_ENV_CHUNK_SLOTS,
  splitUtf8IntoChunks,
} from "../src/cloud-constants.ts";
import type {
  CloudContainerHandle,
  CloudContainerStartOptions,
  CloudDurableObjectState,
  CloudDurableObjectStorage,
  CloudNamespaceHandle,
  CloudRuntimeTiming,
  CloudWorkerEnv,
} from "../src/cloud-runtime.ts";
import {
  handleWorkerFetch,
  handleWorkerScheduled,
  PealCloudBackupController,
  PealCloudPrimaryController,
} from "../src/cloud-runtime.ts";
import {
  CLOUD_DATABASE_MAJOR_VERSION,
  CLOUD_DATABASE_REGION_SLUG,
  CLOUD_POSTGRES_MAX_CONNECTIONS,
  CLOUD_PROD_DB_CLUSTER_SIZE,
  CLOUD_STACK_NAME,
  CLOUD_STAGING_DB_CLUSTER_SIZE,
  cloudStackProgram,
  resolveCloudCutoverActive,
  resolveCloudInstanceType,
} from "../src/cloud.stack.ts";
import { PEAL_EU_RESIDENCY } from "../src/eu-config.ts";
import { BACKUP_LOCK_DAYS, BACKUP_RETENTION_DAYS } from "../src/postgres-backup.ts";
import { makeTestHarness, readProp, upstreamResourceIds } from "./support/harness.ts";

const CLOUD_STAGING_ENV = {
  BETTER_AUTH_SECRET: "synthetic-cloud-better-auth-3f9c2b7a6d5e4f10",
  PEAL_BACKUP_ENCRYPTION_KEY: "synthetic-cloud-backup-key-9c4e1b7a2d8f6e30",
  PEAL_ENCRYPTION_KEY: "synthetic-cloud-encryption-7a1d9e8c5b4f3a20",
} satisfies Record<string, string>;

const CLOUD_PROD_BILLING_ENV = {
  PEAL_BILLING_ENABLED: "true",
  STRIPE_API_KEY: "sk_test_synthetic_peal_cloud_01",
  STRIPE_BILLING_PORTAL_CONFIGURATION: "bpc_synthetic_customer",
  STRIPE_PORTAL_SWITCH_AGENCY: "bpc_synthetic_agency",
  STRIPE_PORTAL_SWITCH_PRO: "bpc_synthetic_pro",
  STRIPE_PORTAL_SWITCH_SCALE: "bpc_synthetic_scale",
  STRIPE_PRICE_AGENCY: "price_synthetic_agency",
  STRIPE_PRICE_PRO: "price_synthetic_pro",
  STRIPE_PRICE_SCALE: "price_synthetic_scale",
  STRIPE_WEBHOOK_SECRET: "whsec_synthetic_peal_cloud_01",
} satisfies Record<string, string>;

const CLOUD_PROD_BASE_ENV = {
  ...CLOUD_STAGING_ENV,
  ...CLOUD_PROD_BILLING_ENV,
  AXIOM_API_TOKEN: "xaat-synthetic-prod-token-0123456789",
  AXIOM_OTLP_ENDPOINT: "https://eu-central-1.aws.edge.axiom.co",
  PEAL_SERVER_IMAGE: "ghcr.io/peal-social/peal:v1.2.3",
  RESEND_API_KEY: "re_test_synthetic_peal_cloud_01",
} satisfies Record<string, string>;

const compileCloudStage = (stage: string, env: Record<string, string>) =>
  Alchemy.Stack(
    CLOUD_STACK_NAME,
    {
      providers: Cloudflare.providers().pipe(Layer.provideMerge(Planetscale.providers())),
      state: Alchemy.inMemoryState(),
    },
    cloudStackProgram,
  ).pipe(Effect.provide(makeTestHarness(stage, env)), Effect.scoped);

interface FakeContainerRecorder {
  readonly container: CloudContainerHandle;
  readonly destroyCount: () => number;
  readonly execCalls: Array<readonly string[]>;
  readonly inactivityTimeouts: Array<number | bigint>;
  readonly portRequests: Array<string>;
  setHealthzStatus: (status: number) => void;
  setReadyzStatus: (status: number) => void;
  setRunning: (value: boolean) => void;
  readonly signals: Array<number>;
  readonly startCalls: Array<CloudContainerStartOptions>;
}

const encodeUtf8Buffer = (text: string): ArrayBuffer => {
  const bytes = new TextEncoder().encode(text);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);

  return buffer;
};

const makeFakeStorage = (): CloudDurableObjectStorage => {
  const entries = new Map<string, string | number>();
  let alarmAt: number | null = null;

  return {
    get: async (key: string) => entries.get(key),
    getAlarm: async () => alarmAt,
    put: async (
      keyOrEntries: string | Record<string, string | number>,
      value?: string | number,
    ): Promise<void> => {
      if (Predicate.isString(keyOrEntries)) {
        if (value !== undefined) {
          entries.set(keyOrEntries, value);
        }

        return;
      }

      for (const [entryKey, entryValue] of Object.entries(keyOrEntries)) {
        entries.set(entryKey, entryValue);
      }
    },
    setAlarm: async (scheduledTime: number) => {
      alarmAt = scheduledTime;
    },
  };
};

const makeFakeContainer = (input: {
  readonly execHandler?: (
    command: readonly string[],
    env?: Record<string, string>,
  ) => Promise<{ readonly exitCode: number; readonly stderr: string; readonly stdout: string }>;
  readonly healthzStatus?: number;
  readonly images: Record<string, string>;
  readonly initiallyRunning?: boolean;
  readonly readyzStatus?: number;
}): FakeContainerRecorder => {
  let running = input.initiallyRunning ?? false;
  let healthzStatus = input.healthzStatus ?? 200;
  let readyzStatus = input.readyzStatus ?? 200;
  let destroyCount = 0;
  const startCalls: Array<CloudContainerStartOptions> = [];
  const signals: Array<number> = [];
  const inactivityTimeouts: Array<number | bigint> = [];
  const portRequests: Array<string> = [];
  const execCalls: Array<readonly string[]> = [];

  const container: CloudContainerHandle = {
    destroy: async () => {
      destroyCount += 1;
      running = false;
    },
    exec: async (command, options) => {
      execCalls.push([...command]);

      if (input.execHandler !== undefined) {
        const result = await input.execHandler(command, options?.env);

        return {
          output: async () => ({
            exitCode: result.exitCode,
            stderr: encodeUtf8Buffer(result.stderr),
            stdout: encodeUtf8Buffer(result.stdout),
          }),
        };
      }

      return {
        output: async () => ({
          exitCode: 0,
          stderr: encodeUtf8Buffer(""),
          stdout: encodeUtf8Buffer("ok"),
        }),
      };
    },
    getTcpPort: () => ({
      fetch: async (target) => {
        const url = Predicate.isString(target) ? target : target.url;
        const pathname = new URL(url).pathname;
        portRequests.push(pathname);

        if (pathname === "/healthz") {
          return new Response(healthzStatus === 200 ? '{"ok":true}' : '{"ok":false}', {
            status: healthzStatus,
          });
        }

        if (pathname === "/readyz") {
          return new Response(readyzStatus === 200 ? '{"ok":true}' : '{"ok":false}', {
            status: readyzStatus,
          });
        }

        return new Response(`proxied:${pathname}`, { status: 200 });
      },
    }),
    images: input.images,
    inspect: async () => (running ? { image: Object.values(input.images)[0] ?? "" } : null),
    monitor: async () => {
      running = false;
    },
    get running() {
      return running;
    },
    setInactivityTimeout: async (durationMs) => {
      inactivityTimeouts.push(durationMs);
    },
    signal: (signo) => {
      signals.push(signo);
    },
    start: (options) => {
      startCalls.push(options);
      running = true;
    },
  };

  return {
    container,
    destroyCount: () => destroyCount,
    execCalls,
    inactivityTimeouts,
    portRequests,
    setHealthzStatus: (status) => {
      healthzStatus = status;
    },
    setReadyzStatus: (status) => {
      readyzStatus = status;
    },
    setRunning: (value) => {
      running = value;
    },
    signals,
    startCalls,
  };
};

const makeFakeState = (container: CloudContainerHandle) => {
  const storage = makeFakeStorage();
  const blockConcurrencyPromises: Array<Promise<unknown>> = [];
  const state: CloudDurableObjectState = {
    blockConcurrencyWhile: <T>(callback: () => Promise<T>) => {
      const promise = callback();
      blockConcurrencyPromises.push(promise);

      return promise;
    },
    container,
    storage,
  };

  return {
    blockConcurrencyPromises,
    state,
  };
};

const makeRecordedNamespace = (handler: (request: Request) => Promise<Response>) => {
  const calls: Array<{
    readonly jurisdiction: string | undefined;
    readonly locationHint: string | undefined;
    readonly name: string;
  }> = [];

  const makeView = (jurisdiction: string | undefined): CloudNamespaceHandle => ({
    getByName: (name, options) => {
      calls.push({ jurisdiction, locationHint: options?.locationHint, name });

      return { fetch: handler };
    },
    jurisdiction: (nextJurisdiction) => makeView(nextJurisdiction),
  });

  return { calls, namespace: makeView(undefined) };
};

const makeFastTiming = (clock: { now: number }): CloudRuntimeTiming => ({
  nowMillis: () => clock.now,
  portReadyAttempts: 3,
  portReadyDelayMs: 0,
  rolloutGraceTimeoutMs: 50,
  sleepMillis: async () => undefined,
  startRetryDelayMs: 0,
});

const makeWorkerEnv = (input: {
  readonly backupEnvJson?: string;
  readonly backupNamespace?: CloudNamespaceHandle;
  readonly instanceType?: string;
  readonly opsToken?: string;
  readonly primaryNamespace?: CloudNamespaceHandle;
  readonly serverEnvJson?: string;
  readonly serverImage?: string;
}): CloudWorkerEnv => {
  const dummyNamespace = makeRecordedNamespace(async () => new Response("ok")).namespace;
  const serverChunks = splitUtf8IntoChunks({
    maxBytesPerChunk: CONTAINER_ENV_CHUNK_MAX_BYTES,
    slots: SERVER_ENV_CHUNK_SLOTS,
    value:
      input.serverEnvJson ??
      JSON.stringify({ DATABASE_URL: "postgresql://u:p@eu-central-1.pg.psdb.cloud:5432/peal" }),
  });
  const backupChunks = splitUtf8IntoChunks({
    maxBytesPerChunk: CONTAINER_ENV_CHUNK_MAX_BYTES,
    slots: 2,
    value:
      input.backupEnvJson ??
      JSON.stringify({
        DATABASE_URL: "postgresql://u:p@eu-central-1.pg.psdb.cloud:5432/peal",
        PGSSLROOTCERT: "system",
      }),
  });

  return {
    PEAL_BACKUP_CONTAINER_ENV_0: backupChunks[0] ?? "",
    PEAL_BACKUP_CONTAINER_ENV_1: backupChunks[1] ?? "",
    PEAL_CLOUD_BACKUP: input.backupNamespace ?? dummyNamespace,
    PEAL_CLOUD_INSTANCE_TYPE: input.instanceType ?? "standard-1",
    ...(input.opsToken !== undefined ? { PEAL_CLOUD_OPS_TOKEN: input.opsToken } : {}),
    PEAL_CLOUD_PRIMARY: input.primaryNamespace ?? dummyNamespace,
    PEAL_SERVER_CONTAINER_ENV_0: serverChunks[0] ?? "",
    PEAL_SERVER_CONTAINER_ENV_1: serverChunks[1] ?? "",
    PEAL_SERVER_CONTAINER_ENV_2: serverChunks[2] ?? "",
    PEAL_SERVER_CONTAINER_ENV_3: serverChunks[3] ?? "",
    PEAL_SERVER_IMAGE: input.serverImage ?? "ghcr.io/peal-social/peal:v1.0.0",
  };
};

describe("PealCloud EU Cloudflare Containers + PlanetScale stack", () => {
  it("resolves PEAL_CLOUD_INSTANCE_TYPE with standard-1 default, supports standard-2, and rejects basic/lite/dev", () => {
    const defaultType = Effect.runSync(
      resolveCloudInstanceType.parse(ConfigProvider.fromUnknown({})),
    );
    assert.equal(defaultType, "standard-1");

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

  it("defaults PEAL_CLOUD_CUTOVER_ACTIVE to true in non-prod and false in prod (H5)", () => {
    const empty = ConfigProvider.fromUnknown({});
    assert.isTrue(Effect.runSync(resolveCloudCutoverActive(false).parse(empty)));
    assert.isFalse(Effect.runSync(resolveCloudCutoverActive(true).parse(empty)));

    assert.isTrue(
      Effect.runSync(
        resolveCloudCutoverActive(true).parse(
          ConfigProvider.fromUnknown({ PEAL_CLOUD_CUTOVER_ACTIVE: "true" }),
        ),
      ),
    );
    assert.isFalse(
      Effect.runSync(
        resolveCloudCutoverActive(false).parse(
          ConfigProvider.fromUnknown({ PEAL_CLOUD_CUTOVER_ACTIVE: "false" }),
        ),
      ),
    );
  });

  it("splits >5 KB UTF-8 container env payloads into <=4 KB chunks and reassembles them losslessly (M4)", () => {
    const largePayload = JSON.stringify({
      BIG_A: "a".repeat(3_500),
      BIG_B: "é".repeat(1_500),
      BIG_C: "c".repeat(2_000),
    });
    const encoder = new TextEncoder();
    assert.isAbove(encoder.encode(largePayload).byteLength, 5_120);

    const chunks = splitUtf8IntoChunks({
      maxBytesPerChunk: CONTAINER_ENV_CHUNK_MAX_BYTES,
      slots: SERVER_ENV_CHUNK_SLOTS,
      value: largePayload,
    });
    assert.equal(chunks.length, SERVER_ENV_CHUNK_SLOTS);

    for (const chunk of chunks) {
      assert.isAtMost(encoder.encode(chunk).byteLength, CONTAINER_ENV_CHUNK_MAX_BYTES);
    }

    assert.equal(assembleContainerEnvironmentJson(chunks), largePayload);
  });

  it("installs ca-certificates before USER postgres in docker/postgres-backup/Dockerfile (H1)", () => {
    const dockerfile = readFileSync(
      resolve(import.meta.dirname, "../docker/postgres-backup/Dockerfile"),
      "utf8",
    );
    const caCertIndex = dockerfile.indexOf("ca-certificates");
    const userPostgresIndex = dockerfile.indexOf("USER postgres");
    assert.isAbove(caCertIndex, -1, "Backup Dockerfile must install ca-certificates");
    assert.isAbove(
      userPostgresIndex,
      caCertIndex,
      "ca-certificates must install before USER postgres",
    );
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
    }),
  );

  it.live(
    "provisions PlanetScale eu-central PG18 + direct :5432 role, EU Cloudflare Containers (durable_object), EU R2 media & backup buckets (4d lock < 5d expiry), chunked secrets, disabled Cloudflare logging, and PEAL_POSTGRES_MAX_CONNECTIONS=16",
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
        assert.isTrue(resourceIds.includes("PealCloudDatabase"));
        assert.isTrue(resourceIds.includes("PealCloudServerRole"));
        assert.isTrue(resourceIds.includes("PealCloudMediaBucket"));
        assert.isTrue(resourceIds.includes("PealCloudMediaS3Token"));
        assert.isTrue(resourceIds.includes("PealCloudBackupBucket"));
        assert.isTrue(resourceIds.includes("PealCloudBackupS3Token"));
        assert.isTrue(resourceIds.includes(PEAL_SERVER_CONTAINER_KEY));
        assert.isTrue(resourceIds.includes(PEAL_BACKUP_CONTAINER_KEY));
        assert.isTrue(resourceIds.includes("PealCloudWorker"));

        // PlanetScale Frankfurt PostgreSQL 18 database + role
        assert.equal(compiled.resources["PealCloudDatabase"]?.Type, "Planetscale.PostgresDatabase");
        assert.equal(
          readProp(compiled.resources, { key: "name", logicalId: "PealCloudDatabase" }),
          "peal-staging",
        );
        assert.equal(
          readProp(compiled.resources, { key: "arch", logicalId: "PealCloudDatabase" }),
          "arm",
        );
        assert.equal(
          readProp(compiled.resources, { key: "clusterSize", logicalId: "PealCloudDatabase" }),
          CLOUD_STAGING_DB_CLUSTER_SIZE,
        );
        assert.equal(
          readProp(compiled.resources, { key: "majorVersion", logicalId: "PealCloudDatabase" }),
          CLOUD_DATABASE_MAJOR_VERSION,
        );
        assert.deepEqual(
          readProp(compiled.resources, { key: "region", logicalId: "PealCloudDatabase" }),
          { slug: CLOUD_DATABASE_REGION_SLUG },
        );
        assert.equal(
          readProp(compiled.resources, { key: "replicas", logicalId: "PealCloudDatabase" }),
          0,
        );
        assert.equal(
          readProp(compiled.resources, {
            key: "deletionProtection",
            logicalId: "PealCloudDatabase",
          }),
          false,
        );

        assert.equal(compiled.resources["PealCloudServerRole"]?.Type, "Planetscale.PostgresRole");
        assert.deepEqual(
          readProp(compiled.resources, {
            key: "inheritedRoles",
            logicalId: "PealCloudServerRole",
          }),
          ["postgres"],
        );
        assert.equal(
          readProp(compiled.resources, { key: "successor", logicalId: "PealCloudServerRole" }),
          "postgres",
        );
        assert.deepEqual(
          upstreamResourceIds(
            readProp(compiled.resources, { key: "branch", logicalId: "PealCloudServerRole" }),
          ),
          ["PealCloudDatabase"],
        );

        // Must never provision Hyperdrive, Scaleway/Docker, Cloudflare Tunnel, or DNS records.
        for (const resource of Object.values(compiled.resources)) {
          assert.isFalse(resource.Type.startsWith("Docker."));
          assert.isFalse(resource.Type.includes("Hyperdrive"));
          assert.isFalse(resource.Type.includes("Tunnel"));
          assert.isFalse(resource.Type.includes("DNS"));
        }

        // Scheduling policy must strictly be durable_object and Cloudflare container logs disabled.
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

        // EU R2 buckets: 4d lock < 5d lifecycle expiry
        assert.equal(
          readProp(compiled.resources, { key: "jurisdiction", logicalId: "PealCloudMediaBucket" }),
          PEAL_EU_RESIDENCY.cloudflareJurisdiction,
        );
        assert.equal(
          readProp(compiled.resources, { key: "jurisdiction", logicalId: "PealCloudBackupBucket" }),
          PEAL_EU_RESIDENCY.cloudflareJurisdiction,
        );
        assert.isBelow(BACKUP_LOCK_DAYS, BACKUP_RETENTION_DAYS);

        // Chunked container env secret bindings wire PealCloudServerRole.connectionUrl + R2 + PGSSLROOTCERT
        const workerEnv = readProp(compiled.resources, {
          key: "env",
          logicalId: "PealCloudWorker",
        });
        assert.isTrue(Predicate.isObject(workerEnv));

        if (Predicate.isObject(workerEnv)) {
          assert.equal(workerEnv["PEAL_CLOUD_INSTANCE_TYPE"], "standard-2");
          assert.isTrue(Redacted.isRedacted(workerEnv["PEAL_CLOUD_OPS_TOKEN"]));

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
            PealCloudServerRole: {
              connectionUrl: Redacted.make(
                "postgresql://role_user:synthetic-ps-pass@eu-central.pg.psdb.cloud:5432/postgres?sslmode=verify-full",
              ),
            },
          };

          const serverChunkStrings: string[] = [];

          for (const chunkKey of SERVER_ENV_CHUNK_KEYS) {
            const chunkOutput = workerEnv[chunkKey];
            assert.isTrue(Output.isOutput(chunkOutput), `${chunkKey} must be an Output`);
            assert.isTrue(upstreamResourceIds(chunkOutput).includes("PealCloudServerRole"));
            const evaluated = yield* Output.evaluate(chunkOutput, syntheticResources).pipe(
              Effect.provide(Alchemy.inMemoryState()),
            );
            assert.isTrue(Redacted.isRedacted(evaluated));

            if (Redacted.isRedacted(evaluated)) {
              const rawChunk = String(Redacted.value(evaluated));
              assert.isAtMost(
                new TextEncoder().encode(rawChunk).byteLength,
                CONTAINER_ENV_CHUNK_MAX_BYTES,
              );
              serverChunkStrings.push(rawChunk);
            }
          }

          const parsedServerEnv: unknown = JSON.parse(
            assembleContainerEnvironmentJson(serverChunkStrings),
          );
          assert.isTrue(Predicate.isObject(parsedServerEnv));

          if (Predicate.isObject(parsedServerEnv)) {
            assert.equal(
              parsedServerEnv["DATABASE_URL"],
              "postgresql://role_user:synthetic-ps-pass@eu-central.pg.psdb.cloud:5432/postgres?sslmode=verify-full",
            );
            assert.equal(
              parsedServerEnv["PEAL_POSTGRES_MAX_CONNECTIONS"],
              CLOUD_POSTGRES_MAX_CONNECTIONS,
            );
            assert.equal(parsedServerEnv["S3_BUCKET"], "peal-cloud-staging-media");
            assert.equal(parsedServerEnv["AXIOM_TRACES_DATASET"], "peal-staging-traces");
          }

          const backupChunkStrings: string[] = [];

          for (const chunkKey of BACKUP_ENV_CHUNK_KEYS) {
            const chunkOutput = workerEnv[chunkKey];
            assert.isTrue(Output.isOutput(chunkOutput), `${chunkKey} must be an Output`);
            assert.isTrue(upstreamResourceIds(chunkOutput).includes("PealCloudServerRole"));
            const evaluated = yield* Output.evaluate(chunkOutput, syntheticResources).pipe(
              Effect.provide(Alchemy.inMemoryState()),
            );
            assert.isTrue(Redacted.isRedacted(evaluated));

            if (Redacted.isRedacted(evaluated)) {
              backupChunkStrings.push(String(Redacted.value(evaluated)));
            }
          }

          const parsedBackupEnv: unknown = JSON.parse(
            assembleContainerEnvironmentJson(backupChunkStrings),
          );
          assert.isTrue(Predicate.isObject(parsedBackupEnv));

          if (Predicate.isObject(parsedBackupEnv)) {
            assert.equal(
              parsedBackupEnv["DATABASE_URL"],
              "postgresql://role_user:synthetic-ps-pass@eu-central.pg.psdb.cloud:5432/postgres?sslmode=verify-full",
            );
            assert.equal(parsedBackupEnv["PGSSLROOTCERT"], "system");
            assert.equal(parsedBackupEnv["S3_BUCKET"], "peal-cloud-staging-postgres-backups");
          }
        }
      }).pipe(Effect.asVoid),
  );

  it.live(
    "enforces H5 prod cutover guard, M5 prod billing fail-closed, and prod HA PS_20 defaults",
    () =>
      Effect.gen(function* () {
        // M5: prod without billing enabled or Stripe secrets fails closed
        const { PEAL_BILLING_ENABLED: _omitBilling, ...prodWithoutBilling } = CLOUD_PROD_BASE_ENV;
        const missingBillingExit = yield* compileCloudStage("prod", prodWithoutBilling).pipe(
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(missingBillingExit), "Prod must fail closed without billing");

        const { STRIPE_PRICE_PRO: _omitProPrice, ...prodWithoutStripePrice } = CLOUD_PROD_BASE_ENV;
        const missingStripeExit = yield* compileCloudStage("prod", prodWithoutStripePrice).pipe(
          Effect.exit,
        );
        assert.isTrue(
          Exit.isFailure(missingStripeExit),
          "Prod must fail closed when Stripe price IDs are unset",
        );

        // H5: prod defaults to cutoverActive=false (zero routes, zero crons) while provisioning HA PS_20 DB
        const prodDark = yield* compileCloudStage("prod", CLOUD_PROD_BASE_ENV);
        assert.deepEqual(
          readProp(prodDark.resources, { key: "routes", logicalId: "PealCloudWorker" }),
          [],
        );
        assert.deepEqual(
          readProp(prodDark.resources, { key: "crons", logicalId: "PealCloudWorker" }),
          [],
        );
        assert.equal(
          readProp(prodDark.resources, { key: "clusterSize", logicalId: "PealCloudDatabase" }),
          CLOUD_PROD_DB_CLUSTER_SIZE,
        );
        assert.equal(
          readProp(prodDark.resources, { key: "replicas", logicalId: "PealCloudDatabase" }),
          2,
        );
        assert.equal(
          readProp(prodDark.resources, {
            key: "deletionProtection",
            logicalId: "PealCloudDatabase",
          }),
          true,
        );

        // H5: prod with PEAL_CLOUD_CUTOVER_ACTIVE=true enables routes + crons
        const prodCutover = yield* compileCloudStage("prod", {
          ...CLOUD_PROD_BASE_ENV,
          PEAL_CLOUD_CUTOVER_ACTIVE: "true",
        });
        assert.deepEqual(
          readProp(prodCutover.resources, { key: "routes", logicalId: "PealCloudWorker" }),
          [
            { pattern: "api.peal.social/*", zoneName: "peal.social" },
            { pattern: "app.peal.social/*", zoneName: "peal.social" },
          ],
        );
        assert.deepEqual(
          readProp(prodCutover.resources, { key: "crons", logicalId: "PealCloudWorker" }),
          [KEEPALIVE_CRON_EXPRESSION, BACKUP_CRON_EXPRESSION],
        );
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
        assert.isTrue(Exit.isFailure(basicInstanceExit));

        for (const reusedSecretName of ["PEAL_ENCRYPTION_KEY", "BETTER_AUTH_SECRET"] as const) {
          const reusedKeyExit = yield* compileCloudStage("staging", {
            ...CLOUD_STAGING_ENV,
            PEAL_BACKUP_ENCRYPTION_KEY: CLOUD_STAGING_ENV[reusedSecretName],
          }).pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(reusedKeyExit));
        }

        const reusedOpsExit = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          PEAL_CLOUD_OPS_TOKEN: CLOUD_STAGING_ENV.PEAL_BACKUP_ENCRYPTION_KEY,
        }).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(reusedOpsExit));

        const prodDatasetExit = yield* compileCloudStage("staging", {
          ...CLOUD_STAGING_ENV,
          AXIOM_LOGS_DATASET: "peal-prod-logs",
        }).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(prodDatasetExit));
      }).pipe(Effect.asVoid),
  );

  it.live(
    "M2: re-arms 6h inactivity timeout in PealCloudPrimary constructor when container is already running",
    () =>
      Effect.promise(async () => {
        const clock = { now: 1_000_000 };
        const fake = makeFakeContainer({
          images: { [PEAL_SERVER_CONTAINER_KEY]: "registry.cloudflare.com/acct/peal@sha256:aaa" },
          initiallyRunning: true,
        });
        const { blockConcurrencyPromises, state } = makeFakeState(fake.container);
        const env = makeWorkerEnv({});

        new PealCloudPrimaryController(state, env, makeFastTiming(clock));
        for (const promise of blockConcurrencyPromises) {
          await promise;
        }

        assert.deepEqual(fake.inactivityTimeouts, [PRIMARY_INACTIVITY_TIMEOUT_MS]);
      }),
  );

  it.live(
    "H2: skips liveness probes during 180s boot grace, ignores /readyz 503, and restarts only after 3 consecutive /healthz failures",
    () =>
      Effect.promise(async () => {
        const clock = { now: 1_000_000 };
        const fake = makeFakeContainer({
          healthzStatus: 500,
          images: { [PEAL_SERVER_CONTAINER_KEY]: "registry.cloudflare.com/acct/peal@sha256:aaa" },
          initiallyRunning: false,
          readyzStatus: 503,
        });
        const { state } = makeFakeState(fake.container);
        const env = makeWorkerEnv({});
        const controller = new PealCloudPrimaryController(state, env, makeFastTiming(clock));

        // First alarm boots container and records startedAt = 1_000_000; within boot grace so no /healthz probe.
        await controller.alarm();
        assert.equal(fake.startCalls.length, 1);
        assert.equal(fake.portRequests.length, 0);

        // Still inside 180s boot grace (179s elapsed): even with /healthz=500, zero probes and zero restarts.
        clock.now += PRIMARY_BOOT_GRACE_MS - 1_000;
        await controller.alarm();
        assert.equal(fake.startCalls.length, 1);
        assert.equal(fake.portRequests.length, 0);

        // Past 180s boot grace: /healthz=200 + /readyz=503 (simulated PlanetScale failover) must NEVER restart.
        fake.setHealthzStatus(200);
        fake.setReadyzStatus(503);
        clock.now += 2_000;
        for (let run = 0; run < 5; run += 1) {
          await controller.alarm();
        }
        assert.equal(fake.startCalls.length, 1);
        assert.equal(fake.destroyCount(), 0);

        // Now /healthz fails 500: strikes 1 and 2 must NOT restart; strike 3 MUST gracefully restart.
        fake.setHealthzStatus(500);
        await controller.alarm();
        assert.equal(fake.startCalls.length, 1);
        assert.equal(fake.destroyCount(), 0);

        await controller.alarm();
        assert.equal(fake.startCalls.length, 1);
        assert.equal(fake.destroyCount(), 0);

        await controller.alarm();
        assert.equal(fake.signals.length, 1);
        assert.equal(fake.signals[0], 15);
        assert.equal(fake.destroyCount(), 1);
        assert.equal(fake.startCalls.length, 2);
      }),
  );

  it.live(
    "H3: triggers graceful SIGTERM -> destroy -> start rollout when container env secrets change",
    () =>
      Effect.promise(async () => {
        const clock = { now: 1_000_000 };
        const fake = makeFakeContainer({
          healthzStatus: 200,
          images: { [PEAL_SERVER_CONTAINER_KEY]: "registry.cloudflare.com/acct/peal@sha256:aaa" },
          initiallyRunning: false,
        });
        const { state } = makeFakeState(fake.container);

        const envV1 = makeWorkerEnv({
          serverEnvJson: JSON.stringify({
            DATABASE_URL: "postgresql://u:oldpass@eu-central.pg.psdb.cloud:5432/postgres",
          }),
        });
        const controllerV1 = new PealCloudPrimaryController(state, envV1, makeFastTiming(clock));
        const response1 = await controllerV1.fetch(
          new Request("https://staging-api.peal.social/api/config"),
        );
        assert.equal(response1.status, 200);
        assert.equal(fake.startCalls.length, 1);
        assert.equal(
          fake.startCalls[0]?.env?.["DATABASE_URL"],
          "postgresql://u:oldpass@eu-central.pg.psdb.cloud:5432/postgres",
        );

        // Same image + same instanceType, but rotated DATABASE_URL secret -> env SHA-256 changes -> rollout!
        const envV2 = makeWorkerEnv({
          serverEnvJson: JSON.stringify({
            DATABASE_URL: "postgresql://u:newpass@eu-central.pg.psdb.cloud:5432/postgres",
          }),
        });
        const controllerV2 = new PealCloudPrimaryController(state, envV2, makeFastTiming(clock));
        const response2 = await controllerV2.fetch(
          new Request("https://staging-api.peal.social/api/config"),
        );
        assert.equal(response2.status, 200);
        assert.equal(fake.signals[0], 15);
        assert.equal(fake.destroyCount(), 1);
        assert.equal(fake.startCalls.length, 2);
        assert.equal(
          fake.startCalls[1]?.env?.["DATABASE_URL"],
          "postgresql://u:newpass@eu-central.pg.psdb.cloud:5432/postgres",
        );
        assert.equal(PRIMARY_ROLLOUT_GRACE_TIMEOUT_MS, 45_000);
      }),
  );

  it.live(
    "M3: returns 503 Service Unavailable with Retry-After: 5 when container never becomes ready",
    () =>
      Effect.promise(async () => {
        const clock = { now: 1_000_000 };
        const fake = makeFakeContainer({
          healthzStatus: 503,
          images: { [PEAL_SERVER_CONTAINER_KEY]: "registry.cloudflare.com/acct/peal@sha256:aaa" },
          initiallyRunning: false,
        });
        const { state } = makeFakeState(fake.container);
        const env = makeWorkerEnv({});
        const controller = new PealCloudPrimaryController(state, env, makeFastTiming(clock));

        const response = await controller.fetch(
          new Request("https://staging-api.peal.social/api/config"),
        );
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("retry-after"), "5");
        assert.isFalse(
          fake.portRequests.includes("/api/config"),
          "Unready container must not receive forwarded traffic",
        );
      }),
  );

  it.live(
    "L2, L3, EU placement & Gate #1: enforces EU jurisdiction + weur hint, ops auth 404, edgeColo status, /__peal_ops/db-rtt, and single-attempt backup exec",
    () =>
      Effect.promise(async () => {
        const clock = { now: 2_000_000 };
        const primaryFake = makeFakeContainer({
          execHandler: async (command) => {
            assert.equal(command[0], "bun");
            assert.equal(command[1], "-e");
            assert.equal(command[2], DB_RTT_BENCHMARK_SCRIPT);

            return {
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({ max: 9.42, n: 500, p50: 1.85, p95: 3.12, p99: 4.55 }),
            };
          },
          healthzStatus: 200,
          images: { [PEAL_SERVER_CONTAINER_KEY]: "registry.cloudflare.com/acct/peal@sha256:aaa" },
          initiallyRunning: true,
          readyzStatus: 200,
        });
        const backupFake = makeFakeContainer({
          execHandler: async () => {
            throw new Error("simulated backup exec error");
          },
          images: { [PEAL_BACKUP_CONTAINER_KEY]: "registry.cloudflare.com/acct/backup@sha256:bbb" },
          initiallyRunning: false,
        });

        const primaryState = makeFakeState(primaryFake.container);
        const backupState = makeFakeState(backupFake.container);

        let primaryController: PealCloudPrimaryController | undefined = undefined;
        let backupController: PealCloudBackupController | undefined = undefined;

        const primaryNs = makeRecordedNamespace((request) => {
          if (primaryController === undefined) {
            throw new Error("primaryController not initialized");
          }

          return primaryController.fetch(request);
        });
        const backupNs = makeRecordedNamespace((request) => {
          if (backupController === undefined) {
            throw new Error("backupController not initialized");
          }

          return backupController.fetch(request);
        });

        const opsToken = "synthetic-ops-token-0123456789abcdef";
        const env = makeWorkerEnv({
          backupNamespace: backupNs.namespace,
          opsToken,
          primaryNamespace: primaryNs.namespace,
        });
        primaryController = new PealCloudPrimaryController(
          primaryState.state,
          env,
          makeFastTiming(clock),
        );
        backupController = new PealCloudBackupController(
          backupState.state,
          env,
          makeFastTiming(clock),
        );

        // Unauthorized ops request returns 404 without touching DOs
        const unauthRes = await handleWorkerFetch(
          new Request("https://staging-api.peal.social/__peal_ops/status"),
          env,
        );
        assert.equal(unauthRes.status, 404);
        assert.equal(primaryNs.calls.length, 0);

        // Authorized status returns `edgeColo` (L2) and accesses EU jurisdiction + weur hint
        const statusReq = new Request("https://staging-api.peal.social/__peal_ops/status", {
          headers: { authorization: `Bearer ${opsToken}` },
        });
        Object.defineProperty(statusReq, "cf", { value: { colo: "FRA" } });
        const statusRes = await handleWorkerFetch(statusReq, env);
        assert.equal(statusRes.status, 200);
        const statusJson: unknown = await statusRes.json();
        assert.isTrue(Predicate.isObject(statusJson));

        if (Predicate.isObject(statusJson)) {
          assert.equal(statusJson["edgeColo"], "FRA");
          assert.isUndefined(statusJson["colo"]);
          assert.equal(statusJson["running"], true);
        }

        assert.deepEqual(primaryNs.calls[0], {
          jurisdiction: PEAL_CLOUD_JURISDICTION,
          locationHint: PEAL_CLOUD_LOCATION_HINT,
          name: PEAL_CLOUD_PRIMARY_OBJECT_NAME,
        });

        // Gate #1: POST /__peal_ops/db-rtt executes bun benchmark and returns percentiles + edgeColo
        const rttReq = new Request("https://staging-api.peal.social/__peal_ops/db-rtt", {
          headers: { authorization: `Bearer ${opsToken}` },
          method: "POST",
        });
        Object.defineProperty(rttReq, "cf", { value: { colo: "CDG" } });
        const rttRes = await handleWorkerFetch(rttReq, env);
        assert.equal(rttRes.status, 200);
        const rttJson: unknown = await rttRes.json();
        assert.deepEqual(rttJson, {
          edgeColo: "CDG",
          max: 9.42,
          n: 500,
          p50: 1.85,
          p95: 3.12,
          p99: 4.55,
        });

        // L3: Backup exec failure is NOT blindly retried, always destroys container, uses EU/weur + basic
        const backupReq = new Request("https://staging-api.peal.social/__peal_ops/backup", {
          headers: { authorization: `Bearer ${opsToken}` },
          method: "POST",
        });
        const backupRes = await handleWorkerFetch(backupReq, env);
        assert.equal(backupRes.status, 500);
        const backupJson: unknown = await backupRes.json();
        assert.deepEqual(backupJson, {
          edgeColo: "unknown",
          error: "Backup execution failed.",
          ok: false,
        });
        assert.equal(
          backupFake.execCalls.length,
          1,
          "Backup container.exec must NOT be retried blindly",
        );
        assert.deepEqual(backupFake.execCalls[0], ["peal-backup", "once"]);
        assert.equal(backupFake.startCalls[0]?.instance, BACKUP_INSTANCE_TYPE);
        assert.equal(
          backupFake.destroyCount(),
          1,
          "Backup container must scale back to zero in finally",
        );
        assert.deepEqual(backupNs.calls[0], {
          jurisdiction: PEAL_CLOUD_JURISDICTION,
          locationHint: PEAL_CLOUD_LOCATION_HINT,
          name: PEAL_CLOUD_BACKUP_OBJECT_NAME,
        });

        // Cron keepalive routes to EU primary DO
        await handleWorkerScheduled({ cron: KEEPALIVE_CRON_EXPRESSION }, env);
        assert.equal(primaryNs.calls.at(-1)?.jurisdiction, PEAL_CLOUD_JURISDICTION);
        assert.equal(primaryNs.calls.at(-1)?.locationHint, PEAL_CLOUD_LOCATION_HINT);
      }),
  );

  it("compiles worker/cloud-worker.ts cleanly against @cloudflare/workers-types", () => {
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
