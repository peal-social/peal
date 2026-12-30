import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { BackupPlatformLayer } from "../src/backup/Backup.ts";
import { loadOfflineBackupConfig } from "../src/backup/BackupConfig.ts";
import { encryptBytes } from "../src/backup/BackupCrypto.ts";
import { backupObjectKeys, encodeBackupManifest } from "../src/backup/BackupManifest.ts";
import type { BackupStoreShape } from "../src/backup/BackupStore.ts";
import { makeDirectoryBackupStore } from "../src/backup/BackupStore.ts";
import { downloadBackup, runOfflineDrill } from "../src/backup/OfflineDrill.ts";
import { runDrill } from "../src/backup/Restore.ts";

const RAW_KEY = "synthetic-offline-drill-key-0123456789abcdef012345";
const KEY = Redacted.make(RAW_KEY);
const BACKUP_ID = "20261228T135731Z";
const OLDER_BACKUP_ID = "20261228T075700Z";
const KEYS = backupObjectKeys(BACKUP_ID);
const DUMP_TEXT = "synthetic plaintext dump";
const DOMAIN_TEXT = "Peal.Post/p1\tevent/1\t{}\t1\n";

/** Stands in for PostgreSQL 18: one table, `customers`, with two rows. */
const FAKE_PSQL = `#!/bin/sh
for last; do :; done
case "$last" in
  "SELECT count(*) FROM pg_tables"*) echo 0 ;;
  "SELECT tablename"*) echo customers ;;
  "SELECT count(*) FROM public."*) echo 2 ;;
esac
`;

const describePart = (bytes: Uint8Array, key: string) => ({
  bytes: bytes.byteLength,
  key,
  sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
});

const recordStoreCalls = (store: BackupStoreShape) => {
  const calls: string[] = [];
  const record =
    <Args extends readonly unknown[], Result>(name: string, call: (...args: Args) => Result) =>
    (...args: Args): Result => {
      calls.push(name);

      return call(...args);
    };

  return {
    calls,
    store: {
      delete: record("delete", store.delete),
      downloadToFile: record("downloadToFile", store.downloadToFile),
      getBytes: record("getBytes", store.getBytes),
      list: record("list", store.list),
      putBytes: record("putBytes", store.putBytes),
      putFile: record("putFile", store.putFile),
    } satisfies BackupStoreShape,
  };
};

const seedBackup = (store: BackupStoreShape, backupId: string) =>
  Effect.gen(function* () {
    const keys = backupObjectKeys(backupId);
    const database = yield* encryptBytes(new TextEncoder().encode(DUMP_TEXT), KEY);
    const domainObjects = yield* encryptBytes(new TextEncoder().encode(DOMAIN_TEXT), KEY);
    const manifest = yield* encodeBackupManifest({
      backupId,
      completedAt: "2026-12-28T13:58:00Z",
      parts: {
        database: describePart(database, keys.database),
        domainObjects: describePart(domainObjects, keys.domainObjects),
      },
      postgresVersion: "18.0",
      startedAt: "2026-12-28T13:57:31Z",
      tableCounts: { customers: 2 },
      version: 1,
    }).pipe(Effect.flatMap((bytes) => encryptBytes(bytes, KEY)));

    yield* store.putBytes(keys.database, database);
    yield* store.putBytes(keys.domainObjects, domainObjects);
    yield* store.putBytes(keys.manifest, manifest);
  });

const makeFixture = Effect.gen(function* () {
  const rootDir = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(path.join(tmpdir(), "peal-offline-drill-"))),
    (dir) => Effect.sync(() => rmSync(dir, { force: true, recursive: true })),
  );
  const binDir = path.join(rootDir, "bin");
  mkdirSync(binDir);

  for (const command of ["initdb", "pg_ctl", "pg_restore", "psql"]) {
    const commandPath = path.join(binDir, command);
    yield* Effect.promise(() =>
      Bun.write(commandPath, command === "psql" ? FAKE_PSQL : "#!/bin/sh\n"),
    );
    chmodSync(commandPath, 0o755);
  }

  const bucketDir = path.join(rootDir, "bucket");
  const bucket = yield* makeDirectoryBackupStore(bucketDir);
  yield* seedBackup(bucket, BACKUP_ID);

  const { calls, store } = recordStoreCalls(bucket);
  const downloadDir = path.join(rootDir, "downloaded");
  const drillInput = {
    encryptionKey: KEY,
    pathEnv: `${binDir}:/usr/bin:/bin`,
    workDir: path.join(rootDir, "work"),
  };

  const downloadInput = {
    backupId: BACKUP_ID,
    encryptionKey: KEY,
    intoDir: downloadDir,
    store,
    workDir: drillInput.workDir,
  };
  const offlineDrillInput = { ...drillInput, backupId: undefined, sourceDir: downloadDir };

  return {
    bucket,
    bucketDir,
    calls,
    download: downloadBackup(downloadInput),
    downloadDir,
    downloadInput,
    drill: runDrill({ ...drillInput, store }),
    offlineDrill: runOfflineDrill(offlineDrillInput),
    offlineDrillInput,
  };
});

const flipLastByte = (filePath: string) =>
  Effect.promise(async () => {
    const bytes = new Uint8Array(readFileSync(filePath));
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
    await Bun.write(filePath, bytes);
  });

const runCli = (args: readonly string[], environment: Readonly<Record<string, string>>) =>
  Effect.promise(async () => {
    const cli = Bun.spawn(
      [process.execPath, path.resolve(import.meta.dirname, "../src/backup/main.ts"), ...args],
      {
        env: {
          PATH: process.env["PATH"] ?? "",
          PEAL_BACKUP_ENCRYPTION_KEY: RAW_KEY,
          ...environment,
        },
        stderr: "pipe",
        stdout: "ignore",
      },
    );
    const stderr = await new Response(cli.stderr).text();

    return { exitCode: await cli.exited, stderr };
  });

describe("Backup drill without internet access", () => {
  it.live("downloads a backup still encrypted, then drills it without a call to the bucket", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      yield* fixture.download;

      for (const key of [KEYS.database, KEYS.domainObjects, KEYS.manifest]) {
        const downloaded = readFileSync(path.join(fixture.downloadDir, key));
        const original = yield* fixture.bucket.getBytes(key);
        assert.deepStrictEqual(new Uint8Array(downloaded), new Uint8Array(original));
        assert.isTrue(downloaded.toString("latin1").startsWith("age-encryption.org/v1"));
      }

      fixture.calls.length = 0;
      const result = yield* fixture.offlineDrill;

      assert.strictEqual(result.backupId, BACKUP_ID);
      assert.strictEqual(result.tablesVerified, 1);
      assert.deepStrictEqual(fixture.calls, []);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("still drills straight from the bucket", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      const result = yield* fixture.drill;

      assert.strictEqual(result.tablesVerified, 1);
      assert.deepStrictEqual(fixture.calls, [
        "list",
        "getBytes",
        "downloadToFile",
        "downloadToFile",
      ]);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("fails the offline drill when a downloaded file was changed or is missing", () =>
    Effect.gen(function* () {
      const expectations = [
        { key: KEYS.database, whenChanged: "integrity mismatch", whenMissing: "downloadToFile" },
        {
          key: KEYS.domainObjects,
          whenChanged: "integrity mismatch",
          whenMissing: "downloadToFile",
        },
        {
          key: KEYS.manifest,
          whenChanged: "Failed to decrypt",
          whenMissing: "No complete backup in",
        },
      ];

      for (const { key, whenChanged, whenMissing } of expectations) {
        const fixture = yield* makeFixture;
        const filePath = path.join(fixture.downloadDir, key);
        yield* fixture.download;

        yield* flipLastByte(filePath);
        assert.include((yield* Effect.flip(fixture.offlineDrill)).message, whenChanged);

        rmSync(filePath);
        assert.include((yield* Effect.flip(fixture.offlineDrill)).message, whenMissing);
      }
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("leaves nothing behind when a downloaded part does not match its manifest", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      yield* fixture.bucket.putBytes(KEYS.domainObjects, new Uint8Array([1, 2, 3]));

      const failure = yield* Effect.flip(fixture.download);

      assert.include(failure.message, "integrity mismatch");
      assert.isFalse(existsSync(path.join(fixture.downloadDir, KEYS.prefix)));
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("keeps an earlier download when the same backup is downloaded again", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      yield* fixture.download;

      const failure = yield* Effect.flip(fixture.download);

      assert.include(failure.message, "already exists");
      assert.strictEqual((yield* fixture.offlineDrill).tablesVerified, 1);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("lets only one of two downloads of the same backup start", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      const exits = yield* Effect.all(
        [Effect.exit(fixture.download), Effect.exit(fixture.download)],
        { concurrency: "unbounded" },
      );

      assert.strictEqual(exits.filter(Exit.isSuccess).length, 1);
      assert.strictEqual((yield* fixture.offlineDrill).tablesVerified, 1);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("drills the backup it was asked for, and the newest one otherwise", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      yield* seedBackup(fixture.bucket, OLDER_BACKUP_ID);
      yield* fixture.download;
      yield* downloadBackup({ ...fixture.downloadInput, backupId: OLDER_BACKUP_ID });

      const newest = yield* fixture.offlineDrill;
      const requested = yield* runOfflineDrill({
        ...fixture.offlineDrillInput,
        backupId: OLDER_BACKUP_ID,
      });

      assert.strictEqual(newest.backupId, BACKUP_ID);
      assert.strictEqual(requested.backupId, OLDER_BACKUP_ID);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("refuses the folder that drills and backups empty", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      const emptiedDir = path.join(fixture.downloadInput.workDir, "tmp");

      for (const directory of [emptiedDir, path.join(emptiedDir, "offline")]) {
        const download = yield* Effect.flip(
          downloadBackup({ ...fixture.downloadInput, intoDir: directory }),
        );
        const drill = yield* Effect.flip(
          runOfflineDrill({ ...fixture.offlineDrillInput, sourceDir: directory }),
        );

        assert.include(download.message, "--into can't be inside");
        assert.include(drill.message, "--from can't be inside");
      }
      assert.deepStrictEqual(fixture.calls, []);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("says that the key does not match, without printing it", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      const wrongKey = "synthetic-wrong-drill-key-fedcba9876543210fedcba98";
      yield* fixture.download;

      const failure = yield* Effect.flip(
        runOfflineDrill({
          ...fixture.offlineDrillInput,
          encryptionKey: Redacted.make(wrongKey),
        }),
      );

      assert.strictEqual(
        failure.message,
        "PEAL_BACKUP_ENCRYPTION_KEY does not match the key this backup was encrypted with.",
      );
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.effect("reads its settings without a database URL or bucket credentials", () =>
    Effect.gen(function* () {
      const load = (environment: Record<string, string>) =>
        loadOfflineBackupConfig.pipe(
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: environment }))),
        );

      const config = yield* load({ PEAL_BACKUP_ENCRYPTION_KEY: RAW_KEY });
      const weakKey = yield* Effect.flip(load({ PEAL_BACKUP_ENCRYPTION_KEY: "short" }));

      assert.strictEqual(Redacted.value(config.encryptionKey), RAW_KEY);
      assert.include(weakKey.reason, "at least 32 characters");
    }),
  );

  it.live("runs `download` from the command line against the bucket", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture;
      const bucketServer = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            fetch: (request) =>
              new Response(
                Bun.file(
                  path.join(
                    fixture.bucketDir,
                    new URL(request.url).pathname.replace("/synthetic-bucket/", ""),
                  ),
                ),
              ),
            hostname: "127.0.0.1",
            port: 0,
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      );

      const { exitCode, stderr } = yield* runCli(
        ["download", "--backup", BACKUP_ID, "--into", fixture.downloadDir],
        {
          DATABASE_URL: "postgres://peal:synthetic@127.0.0.1:1/peal",
          S3_ACCESS_KEY_ID: "synthetic-access-key",
          S3_BUCKET: "synthetic-bucket",
          S3_ENDPOINT: `http://127.0.0.1:${String(bucketServer.port)}`,
          S3_SECRET_ACCESS_KEY: "synthetic-secret-key",
        },
      );

      assert.strictEqual(stderr, "");
      assert.strictEqual(exitCode, 0);
      assert.strictEqual((yield* fixture.offlineDrill).tablesVerified, 1);
    }).pipe(Effect.scoped, Effect.provide(BackupPlatformLayer)),
  );

  it.live("runs `drill --from` with only the key set", () =>
    Effect.gen(function* () {
      const missingDir = path.join(tmpdir(), "peal-offline-drill-missing");
      const { exitCode, stderr } = yield* runCli(["drill", "--from", missingDir], {});

      assert.strictEqual(exitCode, 1);
      assert.include(stderr, "peal-backup: No complete backup in");
      assert.notInclude(stderr, RAW_KEY);
    }),
  );
});
