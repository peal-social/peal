import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import {
  BackupError,
  BackupPlatformLayer,
  checkBackupHealth,
  isBackupDue,
  listCompleteBackups,
  makePgChildEnv,
  pruneExpiredBackups,
  runBackupOnce,
  runScheduledCycle,
  withWorkDirLock,
} from "../src/backup/Backup.ts";
import { parsePostgresConnection } from "../src/backup/BackupConfig.ts";
import { backupObjectKeys, formatBackupId } from "../src/backup/BackupManifest.ts";
import {
  BACKUP_HEALTH_MAX_AGE_HOURS,
  BACKUP_INTERVAL_HOURS,
  BACKUP_RETENTION_DAYS,
  EXCLUDED_DOMAIN_OBJECTS_SQL,
} from "../src/backup/BackupScope.ts";
import { makeDirectoryBackupStore } from "../src/backup/BackupStore.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const makeLogCapture = () => {
  const lines: string[] = [];
  const logger = Logger.make(({ fiber, message }) => {
    const annotations = fiber.getRef(References.CurrentLogAnnotations);
    const annText = Object.entries(annotations)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(" ");
    const msgText = Array.isArray(message) ? message.map(String).join(" ") : String(message);
    lines.push(`${msgText} ${annText}`.trim());
  });

  return { layer: Logger.layer([logger]), lines };
};

const normalizeSqlPredicate = (sql: string): string =>
  sql.replaceAll(/\s+/gu, " ").replaceAll("( ", "(").replaceAll(" )", ")").trim();

describe("the TLS settings of pg_dump and pg_restore", () => {
  // libpq takes the authorities of the system only together with verify-full.
  for (const [sslMode, expected] of [
    ["verify-full", { PGSSLMODE: "verify-full", PGSSLROOTCERT: "system" }],
    ["verify-ca", { PGSSLMODE: "verify-full", PGSSLROOTCERT: "system" }],
    ["require", { PGSSLMODE: "require" }],
    [null, {}],
  ] as const) {
    it.effect(`follow sslmode=${String(sslMode)} in the address`, () =>
      Effect.gen(function* () {
        const query = sslMode === null ? "" : `?sslmode=${sslMode}`;
        const connection = yield* parsePostgresConnection(
          Redacted.make(`postgres://peal@db.example:5432/peal${query}`),
        );
        const env = makePgChildEnv(connection, { pathEnv: "/bin", tmpDir: "/tmp/peal" });

        expect(env).toEqual({ HOME: "/tmp/peal", LC_ALL: "C", PATH: "/bin", ...expected });
      }),
    );
  }
});

describe("Backup schedule, pruning, failure safety, and documented SQL parity (T3)", () => {
  it.live(
    "decides 6-hour due intervals, ignores backups without manifests, and prunes at 5 days",
    () =>
      Effect.gen(function* () {
        const storeDir = mkdtempSync(path.join(tmpdir(), "peal-backup-sched-"));

        try {
          const store = yield* makeDirectoryBackupStore(storeDir);
          const nowMs = Date.UTC(2026, 11, 22, 18, 0, 0);

          // Empty bucket -> backup is due
          const emptyList = yield* listCompleteBackups(store);
          expect(emptyList).toEqual([]);
          expect(isBackupDue(emptyList, { nowMs })).toBe(true);

          // Interrupted backup (parts uploaded, NO manifest.json.age) MUST NOT count as complete
          const incompleteId = formatBackupId(DateTime.makeUnsafe(nowMs - 30 * 60_000));
          const incompleteKeys = backupObjectKeys(incompleteId);
          yield* store.putBytes(incompleteKeys.database, new Uint8Array([1, 2, 3]));
          yield* store.putBytes(incompleteKeys.domainObjects, new Uint8Array([4, 5, 6]));

          const afterIncomplete = yield* listCompleteBackups(store);
          expect(afterIncomplete).toEqual([]);
          expect(isBackupDue(afterIncomplete, { nowMs })).toBe(true);

          // Complete backup 5h59m ago -> NOT due yet
          const freshId = formatBackupId(
            DateTime.makeUnsafe(nowMs - BACKUP_INTERVAL_HOURS * HOUR_MS + 60_000),
          );
          const freshKeys = backupObjectKeys(freshId);
          yield* store.putBytes(freshKeys.database, new Uint8Array([10, 20]));
          yield* store.putBytes(freshKeys.domainObjects, new Uint8Array([30, 40]));
          yield* store.putBytes(freshKeys.manifest, new Uint8Array([50, 60]));

          const afterFresh = yield* listCompleteBackups(store);
          expect(afterFresh.map((backup) => backup.backupId)).toEqual([freshId]);
          expect(isBackupDue(afterFresh, { nowMs })).toBe(false);

          // At exact 6-hour boundary -> due again
          expect(isBackupDue(afterFresh, { nowMs: nowMs + 60_000 })).toBe(true);

          // Health check succeeds via bucket fallback when no local marker exists, fails after 13h
          const healthy = yield* checkBackupHealth({
            nowMs,
            store,
            workDir: path.join(storeDir, "work"),
          });
          expect(healthy.source).toBe("bucket");

          const staleExit = yield* checkBackupHealth({
            nowMs: nowMs + (BACKUP_HEALTH_MAX_AGE_HOURS + 1) * HOUR_MS,
            store,
            workDir: path.join(storeDir, "work"),
          }).pipe(Effect.exit);
          expect(Exit.isFailure(staleExit)).toBe(true);

          // The marker a finished backup leaves goes stale too, or the monitor never sees backups stop
          const workDir = path.join(storeDir, "work-with-marker");
          mkdirSync(workDir);
          writeFileSync(
            path.join(workDir, "last-success"),
            DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
          );
          const checkMarker = (ageHours: number) =>
            checkBackupHealth({ nowMs: nowMs + ageHours * HOUR_MS, store, workDir });
          expect((yield* checkMarker(1)).source).toBe("marker");
          expect(
            (yield* checkMarker(BACKUP_HEALTH_MAX_AGE_HOURS + 1).pipe(Effect.flip)).message,
          ).toContain("too old");

          // Seed an expired complete backup (> 5 days), an expired orphan (> 5 days), and a 4d23h backup
          const expiredCompleteId = formatBackupId(
            DateTime.makeUnsafe(nowMs - BACKUP_RETENTION_DAYS * DAY_MS - HOUR_MS),
          );
          const expiredOrphanId = formatBackupId(
            DateTime.makeUnsafe(nowMs - (BACKUP_RETENTION_DAYS + 1) * DAY_MS),
          );
          const retainedId = formatBackupId(
            DateTime.makeUnsafe(nowMs - BACKUP_RETENTION_DAYS * DAY_MS + HOUR_MS),
          );

          for (const id of [expiredCompleteId, retainedId]) {
            const keys = backupObjectKeys(id);
            yield* store.putBytes(keys.database, new Uint8Array([1]));
            yield* store.putBytes(keys.domainObjects, new Uint8Array([2]));
            yield* store.putBytes(keys.manifest, new Uint8Array([3]));
          }
          yield* store.putBytes(backupObjectKeys(expiredOrphanId).database, new Uint8Array([9]));

          const pruned = yield* pruneExpiredBackups(store, { nowMs });
          expect([...pruned.deletedBackupIds].toSorted()).toEqual(
            [expiredCompleteId, expiredOrphanId].toSorted(),
          );
          expect(pruned.deletedObjects).toBe(4);

          const remainingComplete = yield* listCompleteBackups(store);
          expect(remainingComplete.map((backup) => backup.backupId)).toEqual([freshId, retainedId]);
        } finally {
          rmSync(storeDir, { force: true, recursive: true });
        }
      }).pipe(Effect.provide(BackupPlatformLayer)),
  );

  it.live("uploads nothing when pg_dump fails and never leaks secrets into logs or errors", () =>
    Effect.gen(function* () {
      const rootDir = mkdtempSync(path.join(tmpdir(), "peal-backup-fail-"));
      const binDir = path.join(rootDir, "bin");
      const storeDir = path.join(rootDir, "store");
      const workDir = path.join(rootDir, "work");
      const dbPassword = "synthetic_pg_secret_password_99118822";
      const encKey = "synthetic-backup-encryption-key-alpha-beta-0123456789";

      try {
        const { layer: logLayer, lines } = makeLogCapture();
        const store = yield* makeDirectoryBackupStore(storeDir);

        // Create a fake pg_dump that writes partial stdout, leaks PGPASSWORD to stderr, then exits 2
        const fs = yield* Effect.sync(() => {
          Bun.spawnSync(["mkdir", "-p", binDir]);
          const fakePgDump = path.join(binDir, "pg_dump");
          writeFileSync(
            fakePgDump,
            [
              "#!/bin/sh",
              'printf "partial-corrupt-dump-bytes"',
              'echo "pg_dump failed connecting with postgres://peal:${PGPASSWORD}@postgres:5432/peal raw=${PGPASSWORD}" >&2',
              "exit 2",
            ].join("\n"),
            "utf8",
          );
          chmodSync(fakePgDump, 0o755);
          return fakePgDump;
        });
        expect(fs).toContain("pg_dump");

        const exit = yield* runBackupOnce({
          databaseUrl: Redacted.make(`postgres://peal:${dbPassword}@127.0.0.1:5432/peal`),
          encryptionKey: Redacted.make(encKey),
          pathEnv: `${binDir}:/usr/bin:/bin`,
          store,
          withSnapshot: (use) =>
            use({
              postgresVersion: "18.0",
              snapshotId: "00000001-00000001-1",
              tableCounts: { alchemy_domain_objects: 1 },
            }),
          workDir,
        }).pipe(Effect.provide(logLayer), Effect.exit);

        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          const failureText = String(exit.cause);
          expect(failureText).toContain("pg_dump exited with code 2");
        }

        // Failed pg_dump MUST upload ZERO objects to the bucket
        const uploaded = yield* store.list("v1/");
        expect(uploaded).toEqual([]);

        // Neither error text nor any log line may contain the DB password or encryption key
        const combinedOutput = [String(exit), ...lines].join("\n");
        expect(combinedOutput).not.toContain(dbPassword);
        expect(combinedOutput).not.toContain(encKey);

        // BackupError.message exposes the redacted reason for CLI stderr output
        const sampleErr = new BackupError({
          reason: `failed connecting postgres://peal:${dbPassword}@postgres:5432/peal`,
        });
        expect(sampleErr.message).toContain("failed connecting");
        expect(sampleErr.message).not.toContain(dbPassword);
      } finally {
        rmSync(rootDir, { force: true, recursive: true });
      }
    }).pipe(Effect.provide(BackupPlatformLayer)),
  );

  it.live(
    "recovers stale backup.lock holding the restarted process's own PID while still blocking live concurrent holders",
    () =>
      Effect.gen(function* () {
        const rootDir = mkdtempSync(path.join(tmpdir(), "peal-backup-lock-"));
        const workDir = path.join(rootDir, "work");
        const lockPath = path.join(workDir, "backup.lock");

        try {
          Bun.spawnSync(["mkdir", "-p", workDir]);

          // Case 1: Stale JSON lock file left by a SIGKILL'd container that happened to share process.pid (e.g. PID 6 under --init)
          writeFileSync(
            lockPath,
            `${JSON.stringify({ bootId: "prev-boot-id", pid: process.pid, startTimeTicks: "12345" })}\n`,
            "utf8",
          );
          const recoveredJson = yield* withWorkDirLock(workDir, () =>
            Effect.succeed("recovered-json"),
          );
          expect(recoveredJson).toBe("recovered-json");

          // Case 2: Legacy plain-PID stale lock holding process.pid also recovers cleanly
          writeFileSync(lockPath, `${String(process.pid)}\n`, "utf8");
          const recoveredLegacy = yield* withWorkDirLock(workDir, () =>
            Effect.succeed("recovered-legacy"),
          );
          expect(recoveredLegacy).toBe("recovered-legacy");

          // Case 3: Genuine concurrent caller while this process actively holds the lock is refused
          const concurrentExit = yield* withWorkDirLock(workDir, () =>
            withWorkDirLock(workDir, () => Effect.succeed("should-not-run")).pipe(Effect.exit),
          );
          expect(Exit.isFailure(concurrentExit)).toBe(true);
          if (Exit.isFailure(concurrentExit)) {
            expect(String(concurrentExit.cause)).toContain("already running");
          }

          // Case 4: Genuine concurrent external live OS process holding the lock is refused
          const sleeper = Bun.spawn(["sleep", "30"], { stderr: "ignore", stdout: "ignore" });
          try {
            writeFileSync(
              lockPath,
              `${JSON.stringify({ bootId: null, pid: sleeper.pid, startTimeTicks: null })}\n`,
              "utf8",
            );
            const externalBlockedExit = yield* withWorkDirLock(workDir, () =>
              Effect.succeed("should-not-run"),
            ).pipe(Effect.exit);
            expect(Exit.isFailure(externalBlockedExit)).toBe(true);
            if (Exit.isFailure(externalBlockedExit)) {
              expect(String(externalBlockedExit.cause)).toContain("already running");
            }
          } finally {
            sleeper.kill();
            yield* Effect.promise(() => sleeper.exited);
          }
        } finally {
          rmSync(rootDir, { force: true, recursive: true });
        }
      }).pipe(Effect.provide(BackupPlatformLayer)),
  );

  it.live("prunes expired backups in runScheduledCycle even when runBackupOnce fails", () =>
    Effect.gen(function* () {
      const rootDir = mkdtempSync(path.join(tmpdir(), "peal-backup-cycle-"));
      const binDir = path.join(rootDir, "bin");
      const storeDir = path.join(rootDir, "store");
      const workDir = path.join(rootDir, "work");
      const nowMs = Date.UTC(2026, 11, 22, 18, 0, 0);

      try {
        Bun.spawnSync(["mkdir", "-p", binDir]);
        const failingPgDump = path.join(binDir, "pg_dump");
        writeFileSync(
          failingPgDump,
          "#!/bin/sh\necho 'postgres unreachable' >&2\nexit 1\n",
          "utf8",
        );
        chmodSync(failingPgDump, 0o755);

        const store = yield* makeDirectoryBackupStore(storeDir);

        // Seed one expired backup (> 5 days old) and one retained backup (12 hours old -> backup IS due)
        const expiredId = formatBackupId(
          DateTime.makeUnsafe(nowMs - (BACKUP_RETENTION_DAYS + 1) * DAY_MS),
        );
        const retainedDueId = formatBackupId(DateTime.makeUnsafe(nowMs - 12 * HOUR_MS));

        for (const id of [expiredId, retainedDueId]) {
          const keys = backupObjectKeys(id);
          yield* store.putBytes(keys.database, new Uint8Array([1]));
          yield* store.putBytes(keys.domainObjects, new Uint8Array([2]));
          yield* store.putBytes(keys.manifest, new Uint8Array([3]));
        }

        const cycleExit = yield* runScheduledCycle({
          databaseUrl: Redacted.make("postgres://peal:synthetic_pass_0123456@127.0.0.1:5432/peal"),
          encryptionKey: Redacted.make("synthetic-cycle-backup-key-0123456789abcdef012345"),
          nowMs,
          pathEnv: `${binDir}:/usr/bin:/bin`,
          store,
          withSnapshot: (use) =>
            use({
              postgresVersion: "18.0",
              snapshotId: "00000001-00000001-1",
              tableCounts: { alchemy_domain_objects: 1 },
            }),
          workDir,
        }).pipe(Effect.exit);

        // Cycle still surfaces the backup failure...
        expect(Exit.isFailure(cycleExit)).toBe(true);
        if (Exit.isFailure(cycleExit)) {
          expect(String(cycleExit.cause)).toContain("postgres unreachable");
          // The reason stays a plain sentence: no nested `Cause([Fail(...)])` in the scheduler log.
          const failure = Cause.squash(cycleExit.cause);
          expect(failure).toBeInstanceOf(BackupError);
          expect(String(failure)).not.toContain("Cause(");
        }

        // ...AND still pruned the expired backup while keeping the non-expired backup!
        const remaining = yield* listCompleteBackups(store);
        expect(remaining.map((entry) => entry.backupId)).toEqual([retainedDueId]);
      } finally {
        rmSync(rootDir, { force: true, recursive: true });
      }
    }).pipe(Effect.provide(BackupPlatformLayer)),
  );

  it("prints an expected CLI failure once, without a stack trace, and exits 1", async () => {
    const secrets = ["synthetic-db-password", "synthetic-backup-key-0123456789abcdef"];
    const runCli = async (args: readonly string[]) => {
      const proc = Bun.spawn(
        [process.execPath, path.resolve(import.meta.dirname, "../src/backup/main.ts"), ...args],
        {
          env: {
            DATABASE_URL: `postgres://peal:${secrets[0] ?? ""}@127.0.0.1:1/peal`,
            PATH: process.env["PATH"] ?? "",
            PEAL_BACKUP_ENCRYPTION_KEY: secrets[1] ?? "",
            S3_ACCESS_KEY_ID: "synthetic-access-key",
            S3_BUCKET: "synthetic-bucket",
            S3_ENDPOINT: "http://127.0.0.1:1",
            S3_SECRET_ACCESS_KEY: "synthetic-secret-key",
          },
          stderr: "pipe",
          stdout: "pipe",
        },
      );
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      return { exitCode, stderr, stdout };
    };

    // One failure before the logging layer exists, one inside a running command.
    const [badCommand, unreachableStore] = await Promise.all([runCli(["bogus"]), runCli(["list"])]);

    for (const result of [badCommand, unreachableStore]) {
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr.trim().split("\n")).toHaveLength(1);
      expect(result.stderr.startsWith("peal-backup: ")).toBe(true);
      for (const secret of secrets) {
        expect(result.stderr).not.toContain(secret);
      }
    }
    expect(badCommand.stderr).toContain('Unknown command "bogus"');
    expect(unreachableStore.stderr).toContain("BackupStore.list failed");
  }, 20_000);

  it("keeps documented SQL exclusion predicates in SELF_HOST.md and operate.mdx identical to EXCLUDED_DOMAIN_OBJECTS_SQL", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const expectedNormalized = normalizeSqlPredicate(EXCLUDED_DOMAIN_OBJECTS_SQL);

    for (const relPath of [
      "SELF_HOST.md",
      "packages/site/src/content/docs/self-hosting/operate.mdx",
    ]) {
      const content = readFileSync(path.join(repoRoot, relPath), "utf8");
      const match =
        /FROM alchemy_domain_objects WHERE NOT (?<predicate>\([\s\S]*?\))\) TO STDOUT/u.exec(
          content,
        );
      expect(match?.groups?.["predicate"], `Missing COPY predicate in ${relPath}`).toBeDefined();

      const documented = normalizeSqlPredicate(match?.groups?.["predicate"] ?? "");
      expect(documented).toBe(expectedNormalized);
    }
  });
});
