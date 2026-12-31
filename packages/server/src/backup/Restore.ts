import { PgClient } from "@effect/sql-pg";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import {
  assertSafeSqlIdentifier,
  BackupError,
  collectStreamText,
  countPublicTablesOnConnection,
  listCompleteBackups,
  makePgChildEnv,
  withWorkDirLock,
} from "./Backup.ts";
import { parsePostgresConnection, withPostgresDatabase } from "./BackupConfig.ts";
import { decryptBytes, decryptFileVerified } from "./BackupCrypto.ts";
import type { BackupManifest } from "./BackupManifest.ts";
import { backupObjectKeys, decodeBackupManifest, validateBackupId } from "./BackupManifest.ts";
import type { BackupStoreShape } from "./BackupStore.ts";

export interface RestoreResult {
  readonly backupId: string;
  readonly durationMs: number;
  readonly tablesVerified: number;
  readonly targetDatabase: string;
}

export interface DrillResult {
  readonly backupId: string;
  readonly durationMs: number;
  readonly manifest: BackupManifest;
  readonly tablesVerified: number;
}

const DatabaseExistsRowSchema = Schema.Struct({
  exists: Schema.Boolean,
});

const decodeDatabaseExistsRows = Schema.decodeUnknownEffect(Schema.Array(DatabaseExistsRowSchema));

const runChildChecked = (input: {
  readonly args: readonly string[];
  readonly command: string;
  readonly env: Record<string, string | Redacted.Redacted<string>>;
  readonly stdinPath?: string;
}): Effect.Effect<string, BackupError, ChildProcessSpawner | FileSystem.FileSystem> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const command = ChildProcess.make(input.command, [...input.args], {
        env: input.env,
        extendEnv: false,
        stdin: input.stdinPath !== undefined ? fs.stream(input.stdinPath) : "ignore",
      });

      const handle = yield* command.pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactTelemetryText(
                `Failed to spawn ${input.command}: ${String(cause.message)}`,
              ),
            }),
        ),
      );

      const [stdoutText, stderrText, exitCode] = yield* Effect.all(
        [
          collectStreamText(handle.stdout).pipe(Effect.orElseSucceed(() => "")),
          collectStreamText(handle.stderr).pipe(Effect.orElseSucceed(() => "")),
          handle.exitCode.pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactTelemetryText(
                    `Failed waiting for ${input.command}: ${String(cause.message)}`,
                  ),
                }),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );

      if (exitCode !== 0) {
        const redactedStderr = redactTelemetryText(stderrText.trim());

        return yield* new BackupError({
          reason:
            redactedStderr.length > 0
              ? `${input.command} exited with code ${String(exitCode)}: ${redactedStderr}`
              : `${input.command} exited with code ${String(exitCode)}.`,
        });
      }

      return stdoutText;
    }),
  );

export const downloadVerifiedParts = (input: {
  readonly backupId: string;
  readonly domainAgePath: string;
  readonly dumpAgePath: string;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly store: BackupStoreShape;
}): Effect.Effect<
  { readonly encryptedManifest: Uint8Array; readonly manifest: BackupManifest },
  BackupError
> =>
  Effect.gen(function* () {
    const keys = backupObjectKeys(input.backupId);

    const encryptedManifest = yield* input.store
      .getBytes(keys.manifest)
      .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));
    const manifestBytes = yield* decryptBytes(encryptedManifest, input.encryptionKey).pipe(
      Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
    );
    const manifest = yield* decodeBackupManifest(manifestBytes).pipe(
      Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
    );

    if (manifest.backupId !== input.backupId) {
      return yield* new BackupError({
        reason: `Manifest backupId mismatch: expected ${input.backupId}, got ${manifest.backupId}.`,
      });
    }

    const downloadedDump = yield* input.store
      .downloadToFile(keys.database, input.dumpAgePath)
      .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

    if (
      downloadedDump.bytes !== manifest.parts.database.bytes ||
      downloadedDump.sha256 !== manifest.parts.database.sha256
    ) {
      return yield* new BackupError({
        reason: `Database backup part integrity mismatch for ${input.backupId}.`,
      });
    }

    const downloadedDomain = yield* input.store
      .downloadToFile(keys.domainObjects, input.domainAgePath)
      .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

    if (
      downloadedDomain.bytes !== manifest.parts.domainObjects.bytes ||
      downloadedDomain.sha256 !== manifest.parts.domainObjects.sha256
    ) {
      return yield* new BackupError({
        reason: `Domain-objects backup part integrity mismatch for ${input.backupId}.`,
      });
    }

    return { encryptedManifest, manifest };
  });

const downloadAndDecryptBackup = (input: {
  readonly backupId: string;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly store: BackupStoreShape;
  readonly tmpDir: string;
}): Effect.Effect<
  {
    readonly domainCopyPath: string;
    readonly dumpPath: string;
    readonly manifest: BackupManifest;
  },
  BackupError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const pathApi = yield* Path.Path;
    const dumpAgePath = pathApi.join(input.tmpDir, "database.dump.age");
    const domainAgePath = pathApi.join(input.tmpDir, "domain-objects.copy.age");
    const dumpPath = pathApi.join(input.tmpDir, "database.dump");
    const domainCopyPath = pathApi.join(input.tmpDir, "domain-objects.copy");

    const { manifest } = yield* downloadVerifiedParts({
      backupId: input.backupId,
      domainAgePath,
      dumpAgePath,
      encryptionKey: input.encryptionKey,
      store: input.store,
    });

    // Decrypt completely to disk before passing anything to pg_restore or psql.
    yield* decryptFileVerified({
      expectedSha256: manifest.parts.database.sha256,
      inputPath: dumpAgePath,
      key: input.encryptionKey,
      outputPath: dumpPath,
    }).pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

    yield* decryptFileVerified({
      expectedSha256: manifest.parts.domainObjects.sha256,
      inputPath: domainAgePath,
      key: input.encryptionKey,
      outputPath: domainCopyPath,
    }).pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

    return {
      domainCopyPath,
      dumpPath,
      manifest,
    };
  });

const verifyRestoredCounts = (
  expected: Readonly<Record<string, number>>,
  actual: Readonly<Record<string, number>>,
): Effect.Effect<number, BackupError> => {
  const expectedEntries = Object.entries(expected).toSorted(([left], [right]) =>
    left.localeCompare(right),
  );

  for (const [tableName, expectedCount] of expectedEntries) {
    const actualCount = actual[tableName];

    if (actualCount === undefined) {
      return Effect.fail(
        new BackupError({
          reason: `Restore verification failed: missing table public.${tableName}.`,
        }),
      );
    }

    if (actualCount !== expectedCount) {
      return Effect.fail(
        new BackupError({
          reason: `Restore verification failed for public.${tableName}: expected ${String(expectedCount)} rows, got ${String(actualCount)}.`,
        }),
      );
    }
  }

  return Effect.succeed(expectedEntries.length);
};

const restoreDecryptedIntoEmptyDb = (input: {
  readonly domainCopyPath: string;
  readonly dumpPath: string;
  readonly env: Record<string, string | Redacted.Redacted<string>>;
  readonly host: string;
  readonly manifest: BackupManifest;
  readonly port?: number;
  readonly targetDatabase: string;
  readonly user: string;
}): Effect.Effect<number, BackupError, ChildProcessSpawner | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const connFlags = [
      "--host",
      input.host,
      ...(input.port !== undefined ? ["--port", String(input.port)] : []),
      "--username",
      input.user,
      "--dbname",
      input.targetDatabase,
    ];

    // Refuse non-empty databases even when invoked on a freshly created or drill database.
    const existingTablesOutput = yield* runChildChecked({
      args: [
        "-X",
        "-t",
        "-A",
        "-v",
        "ON_ERROR_STOP=1",
        ...connFlags,
        "-c",
        "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'",
      ],
      command: "psql",
      env: input.env,
    });

    const existingTableCount = Number.parseInt(existingTablesOutput.trim(), 10);

    if (!Number.isSafeInteger(existingTableCount) || existingTableCount !== 0) {
      return yield* new BackupError({
        reason: `Refusing to restore into non-empty database "${input.targetDatabase}" (contains ${String(existingTableCount)} tables in public schema).`,
      });
    }

    yield* runChildChecked({
      args: [
        "--exit-on-error",
        "--single-transaction",
        "--no-owner",
        "--no-privileges",
        "--schema=public",
        ...connFlags,
        input.dumpPath,
      ],
      command: "pg_restore",
      env: input.env,
    });

    if (input.manifest.tableCounts["alchemy_domain_objects"] !== undefined) {
      yield* runChildChecked({
        args: [
          "-X",
          "-q",
          "-v",
          "ON_ERROR_STOP=1",
          ...connFlags,
          "-c",
          "COPY public.alchemy_domain_objects (object, key, value, at) FROM STDIN",
        ],
        command: "psql",
        env: input.env,
        stdinPath: input.domainCopyPath,
      });
    }

    yield* runChildChecked({
      args: ["-X", "-q", "-v", "ON_ERROR_STOP=1", ...connFlags, "-c", "ANALYZE"],
      command: "psql",
      env: input.env,
    });

    // Verify every table row count against the manifest via psql (works over both TCP and Unix socket).
    const tableListOutput = yield* runChildChecked({
      args: [
        "-X",
        "-t",
        "-A",
        "-v",
        "ON_ERROR_STOP=1",
        ...connFlags,
        "-c",
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
      ],
      command: "psql",
      env: input.env,
    });

    const restoredTables = tableListOutput
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const actualEntries = yield* Effect.forEach(
      restoredTables,
      (rawTable) =>
        Effect.gen(function* () {
          const tableName = yield* assertSafeSqlIdentifier(rawTable, "table name");
          const countOutput = yield* runChildChecked({
            args: [
              "-X",
              "-t",
              "-A",
              "-v",
              "ON_ERROR_STOP=1",
              ...connFlags,
              "-c",
              `SELECT count(*) FROM public."${tableName}"`,
            ],
            command: "psql",
            env: input.env,
          });
          const count = Number.parseInt(countOutput.trim(), 10);

          if (!Number.isSafeInteger(count) || count < 0) {
            return yield* new BackupError({
              reason: `Invalid row count read back from restored table public.${tableName}.`,
            });
          }

          return [tableName, count] as const;
        }),
      { concurrency: 1 },
    );

    const actualCounts = Object.fromEntries(actualEntries);
    const verifiedCount = yield* verifyRestoredCounts(input.manifest.tableCounts, actualCounts);

    return verifiedCount;
  });

/**
 * Restores a verified backup into a NEW database on the PostgreSQL server.
 * Refuses if the target database already exists (or already contains tables).
 */
export const restoreBackup = (input: {
  readonly backupId: string;
  readonly databaseUrl: Redacted.Redacted<string>;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly pathEnv: string;
  readonly store: BackupStoreShape;
  readonly targetDatabase: string;
  readonly workDir: string;
}): Effect.Effect<
  RestoreResult,
  BackupError,
  ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> =>
  withWorkDirLock(input.workDir, ({ tmpDir }) =>
    Effect.gen(function* () {
      const startedMs = yield* Clock.currentTimeMillis;
      const backupId = yield* validateBackupId(input.backupId).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );
      const targetDatabase = yield* assertSafeSqlIdentifier(input.targetDatabase, "database name");

      const connInfo = yield* parsePostgresConnection(input.databaseUrl).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );
      const maintenanceUrl = yield* withPostgresDatabase(input.databaseUrl, "postgres").pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );
      const childEnv = makePgChildEnv(connInfo, { pathEnv: input.pathEnv, tmpDir });

      // Fail fast before downloading if the target database already exists.
      const exists = yield* Effect.scoped(
        Effect.gen(function* () {
          const sql = yield* SqlClient;
          const pgConn = yield* sql.reserve.pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactTelemetryText(
                    `Failed to connect to PostgreSQL maintenance database: ${String(cause.message)}`,
                  ),
                }),
            ),
          );
          const rawRows = yield* pgConn
            .execute(
              "SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1) AS exists",
              [targetDatabase],
              undefined,
            )
            .pipe(
              Effect.mapError(
                (cause) =>
                  new BackupError({
                    reason: redactTelemetryText(
                      `Failed to check target database existence: ${String(cause.message)}`,
                    ),
                  }),
              ),
            );
          const rows = yield* decodeDatabaseExistsRows(rawRows).pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactTelemetryText(
                    `Invalid pg_database check result: ${String(cause.message)}`,
                  ),
                }),
            ),
          );

          return rows[0]?.exists === true;
        }),
      ).pipe(
        Effect.provide(
          PgClient.layer({
            maxConnections: 1,
            url: maintenanceUrl,
          }),
        ),
        Effect.mapError((cause) =>
          Schema.is(BackupError)(cause)
            ? cause
            : new BackupError({
                reason: redactTelemetryText(
                  `PostgreSQL connection error while checking target database: ${String(cause.message)}`,
                ),
              }),
        ),
      );

      if (exists) {
        return yield* new BackupError({
          reason: `Refusing to restore: database "${targetDatabase}" already exists.`,
        });
      }

      const decrypted = yield* downloadAndDecryptBackup({
        backupId,
        encryptionKey: input.encryptionKey,
        store: input.store,
        tmpDir,
      });

      // Create the new database only after the backup archive passed hash & age verification.
      yield* runChildChecked({
        args: [
          "-X",
          "-q",
          "-v",
          "ON_ERROR_STOP=1",
          "--host",
          connInfo.host,
          "--port",
          String(connInfo.port),
          "--username",
          connInfo.user,
          "--dbname",
          "postgres",
          "-c",
          `CREATE DATABASE "${targetDatabase}"`,
        ],
        command: "psql",
        env: childEnv,
      });

      const dropPartialDatabase = runChildChecked({
        args: [
          "-X",
          "-q",
          "-v",
          "ON_ERROR_STOP=1",
          "--host",
          connInfo.host,
          "--port",
          String(connInfo.port),
          "--username",
          connInfo.user,
          "--dbname",
          "postgres",
          "-c",
          `DROP DATABASE IF EXISTS "${targetDatabase}" WITH (FORCE)`,
        ],
        command: "psql",
        env: childEnv,
      }).pipe(Effect.ignore);

      const tablesVerified = yield* Effect.gen(function* () {
        const verified = yield* restoreDecryptedIntoEmptyDb({
          domainCopyPath: decrypted.domainCopyPath,
          dumpPath: decrypted.dumpPath,
          env: childEnv,
          host: connInfo.host,
          manifest: decrypted.manifest,
          port: connInfo.port,
          targetDatabase,
          user: connInfo.user,
        });

        // Double check counts over @effect/sql-pg on the restored database as well.
        const restoredUrl = yield* withPostgresDatabase(input.databaseUrl, targetDatabase).pipe(
          Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const sql = yield* SqlClient;
            const pgConn = yield* sql.reserve.pipe(
              Effect.mapError(
                (cause) =>
                  new BackupError({
                    reason: redactTelemetryText(
                      `Failed to verify restored database connection: ${String(cause.message)}`,
                    ),
                  }),
              ),
            );
            const actualCounts = yield* countPublicTablesOnConnection(pgConn, {
              applyBackupFilter: false,
            });
            yield* verifyRestoredCounts(decrypted.manifest.tableCounts, actualCounts);
          }),
        ).pipe(
          Effect.provide(
            PgClient.layer({
              maxConnections: 1,
              url: restoredUrl,
            }),
          ),
          Effect.mapError((cause) =>
            Schema.is(BackupError)(cause)
              ? cause
              : new BackupError({
                  reason: redactTelemetryText(
                    `Restored database verification error: ${String(cause.message)}`,
                  ),
                }),
          ),
        );

        return verified;
      }).pipe(Effect.onError(() => dropPartialDatabase));

      const completedMs = yield* Clock.currentTimeMillis;
      const durationMs = Math.max(0, completedMs - startedMs);

      yield* Effect.logInfo("peal-backup: restore completed").pipe(
        Effect.annotateLogs({
          backupId,
          durationMs,
          tablesVerified,
          targetDatabase,
        }),
      );

      return {
        backupId,
        durationMs,
        tablesVerified,
        targetDatabase,
      };
    }),
  );

/**
 * Restores a backup into a throwaway Unix-socket-only PostgreSQL cluster inside `/work`,
 * verifies every table row count against the manifest, and destroys the cluster.
 * Never touches the live database or opens any TCP listener.
 */
export const runDrill = (input: {
  readonly backupId?: string;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly pathEnv: string;
  readonly store: BackupStoreShape;
  readonly workDir: string;
}): Effect.Effect<
  DrillResult,
  BackupError,
  ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> =>
  withWorkDirLock(input.workDir, ({ tmpDir }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathApi = yield* Path.Path;
      const startedMs = yield* Clock.currentTimeMillis;

      const backupId =
        input.backupId !== undefined
          ? yield* validateBackupId(input.backupId).pipe(
              Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
            )
          : yield* listCompleteBackups(input.store).pipe(
              Effect.flatMap((backups) => {
                const newest = backups[0];

                return newest !== undefined
                  ? Effect.succeed(newest.backupId)
                  : Effect.fail(
                      new BackupError({
                        reason: "No completed backup available in bucket to drill.",
                      }),
                    );
              }),
            );

      const decrypted = yield* downloadAndDecryptBackup({
        backupId,
        encryptionKey: input.encryptionKey,
        store: input.store,
        tmpDir,
      });

      const pgDataDir = pathApi.join(tmpDir, "drill-pgdata");
      const pgSockDir = pathApi.join(tmpDir, "drill-pgsock");
      const pgLogFile = pathApi.join(tmpDir, "drill-pg.log");
      const drillEnv = {
        HOME: tmpDir,
        LC_ALL: "C",
        PATH: input.pathEnv,
      };

      yield* fs.makeDirectory(pgSockDir, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactTelemetryText(
                `Failed to create drill socket directory: ${String(cause.message)}`,
              ),
            }),
        ),
      );

      yield* runChildChecked({
        args: ["-D", pgDataDir, "-U", "postgres", "--auth=trust", "--no-sync"],
        command: "initdb",
        env: drillEnv,
      });

      const tablesVerified = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            runChildChecked({
              args: [
                "-D",
                pgDataDir,
                "-l",
                pgLogFile,
                "-o",
                `-c listen_addresses='' -c unix_socket_directories='${pgSockDir}' -c fsync=off -c synchronous_commit=off -c full_page_writes=off`,
                "start",
              ],
              command: "pg_ctl",
              env: drillEnv,
            }),
            () =>
              runChildChecked({
                args: ["-D", pgDataDir, "-m", "immediate", "stop"],
                command: "pg_ctl",
                env: drillEnv,
              }).pipe(Effect.ignore),
          );

          yield* runChildChecked({
            args: [
              "-X",
              "-q",
              "-v",
              "ON_ERROR_STOP=1",
              "--host",
              pgSockDir,
              "--username",
              "postgres",
              "--dbname",
              "postgres",
              "-c",
              "CREATE DATABASE peal_drill",
            ],
            command: "psql",
            env: drillEnv,
          });

          const verified = yield* restoreDecryptedIntoEmptyDb({
            domainCopyPath: decrypted.domainCopyPath,
            dumpPath: decrypted.dumpPath,
            env: drillEnv,
            host: pgSockDir,
            manifest: decrypted.manifest,
            targetDatabase: "peal_drill",
            user: "postgres",
          });

          return verified;
        }),
      );

      const completedMs = yield* Clock.currentTimeMillis;
      const durationMs = Math.max(0, completedMs - startedMs);

      yield* Effect.logInfo("peal-backup: drill completed").pipe(
        Effect.annotateLogs({
          backupId,
          durationMs,
          tablesVerified,
        }),
      );

      return {
        backupId,
        durationMs,
        manifest: decrypted.manifest,
        tablesVerified,
      };
    }),
  );
