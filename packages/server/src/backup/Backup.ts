import { BunChildProcessSpawner, BunFileSystem } from "@effect/platform-bun";
import { PgClient } from "@effect/sql-pg";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as Stream from "effect/Stream";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import type { ParsedPostgresConnection } from "./BackupConfig.ts";
import { parsePostgresConnection } from "./BackupConfig.ts";
import { decryptBytes, encryptBytes, encryptStreamToFile } from "./BackupCrypto.ts";
import type { BackupManifest } from "./BackupManifest.ts";
import {
  backupObjectKeys,
  decodeBackupManifest,
  encodeBackupManifest,
  extractBackupIdFromKey,
  formatBackupId,
  parseBackupIdEpochMs,
} from "./BackupManifest.ts";
import {
  BACKUP_HEALTH_MAX_AGE_HOURS,
  BACKUP_INTERVAL_HOURS,
  BACKUP_OBJECT_PREFIX,
  BACKUP_RETENTION_DAYS,
  EXCLUDED_DOMAIN_OBJECTS_SQL,
  EXCLUDED_TABLE_DATA,
} from "./BackupScope.ts";
import type { BackupObjectEntry, BackupStoreShape } from "./BackupStore.ts";

const SNAPSHOT_ID_PATTERN = /^[0-9A-F-]+$/u;

const baseBackupFsPathLayer = Layer.mergeAll(BunFileSystem.layer, Path.layer);

/** Shared Bun FileSystem, Path, and ChildProcessSpawner layer for backup and restore commands. */
export const BackupPlatformLayer = BunChildProcessSpawner.layer.pipe(
  Layer.provideMerge(baseBackupFsPathLayer),
);

const SQL_IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/u;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export class BackupError extends Schema.TaggedError<
  BackupError,
  { readonly brand: unique symbol }
>()("BackupError", {
  reason: Schema.String,
}) {
  /** The CLI prints the reason itself, so `runMain` must not add a stack trace. */
  override readonly [Runtime.errorReported] = false;

  override get message(): string {
    return redactTelemetryText(this.reason);
  }
}

export interface CompleteBackupSummary {
  readonly backupId: string;
  readonly manifestKey: string;
  readonly timestampMs: number;
  readonly totalBytes: number;
}

export interface BackupRunResult {
  readonly backupId: string;
  readonly databaseBytes: number;
  readonly domainObjectsBytes: number;
  readonly durationMs: number;
  readonly manifest: BackupManifest;
}

export interface BackupSnapshotContext {
  readonly postgresVersion: string;
  readonly snapshotId: string;
  readonly tableCounts: Readonly<Record<string, number>>;
}

export type WithBackupSnapshot = <A, R>(
  use: (snapshot: BackupSnapshotContext) => Effect.Effect<A, BackupError, R>,
) => Effect.Effect<A, BackupError, R>;

export interface PruneResult {
  readonly deletedBackupIds: readonly string[];
  readonly deletedObjects: number;
}

const SnapshotRowSchema = Schema.Struct({
  server_version: Schema.String,
  snapshot_id: Schema.String,
});

const TableNameRowSchema = Schema.Struct({
  tablename: Schema.String,
});

const CountRowSchema = Schema.Struct({
  cnt: Schema.String,
});

const decodeSnapshotRows = Schema.decodeUnknownEffect(Schema.Array(SnapshotRowSchema));
const decodeTableNameRows = Schema.decodeUnknownEffect(Schema.Array(TableNameRowSchema));
const decodeCountRows = Schema.decodeUnknownEffect(Schema.Array(CountRowSchema));

const LockMetadataSchema = Schema.Struct({
  bootId: Schema.NullOr(Schema.String),
  pid: Schema.Finite,
  startTimeTicks: Schema.NullOr(Schema.String),
});

type LockMetadata = typeof LockMetadataSchema.Type;

const LockMetadataJsonSchema = Schema.fromJsonString(LockMetadataSchema);
const encodeLockMetadata = Schema.encodeEffect(LockMetadataJsonSchema);
const decodeLockMetadataOption = Schema.decodeUnknownOption(LockMetadataJsonSchema);

/** Lock file paths currently held by active fibers inside this OS process. */
const activeWorkDirLocks = new Set<string>();

const isPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

const readLinuxBootId = (fs: FileSystem.FileSystem): Effect.Effect<string | null> =>
  fs.readFileString("/proc/sys/kernel/random/boot_id").pipe(
    Effect.map((content) => {
      const trimmed = content.trim();

      return trimmed.length > 0 ? trimmed : null;
    }),
    Effect.orElseSucceed(() => null),
  );

const parseProcStatStartTicks = (statContent: string): string | null => {
  const commEnd = statContent.lastIndexOf(")");

  if (commEnd === -1) {
    return null;
  }

  const fields = statContent
    .slice(commEnd + 2)
    .trim()
    .split(/\s+/u);
  const ticks = fields[19];

  return ticks !== undefined && /^[0-9]+$/u.test(ticks) ? ticks : null;
};

const readProcStartTimeTicks = (
  fs: FileSystem.FileSystem,
  pid: number,
): Effect.Effect<string | null> =>
  fs.readFileString(`/proc/${String(pid)}/stat`).pipe(
    Effect.map(parseProcStatStartTicks),
    Effect.orElseSucceed(() => null),
  );

const parseExistingLock = (raw: string): Option.Option<LockMetadata> => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return Option.none();
  }

  const jsonDecoded = decodeLockMetadataOption(trimmed);

  if (Option.isSome(jsonDecoded)) {
    return jsonDecoded;
  }

  const legacyPid = Number.parseInt(trimmed, 10);

  return Number.isInteger(legacyPid) && legacyPid > 0
    ? Option.some({ bootId: null, pid: legacyPid, startTimeTicks: null })
    : Option.none();
};

const readLockMetadataWithRetry = (
  fs: FileSystem.FileSystem,
  lockPath: string,
): Effect.Effect<Option.Option<LockMetadata>> =>
  Effect.gen(function* () {
    const first = yield* fs.readFileString(lockPath).pipe(Effect.orElseSucceed(() => ""));
    const parsedFirst = parseExistingLock(first);

    if (Option.isSome(parsedFirst)) {
      return parsedFirst;
    }

    yield* Effect.sleep(Duration.millis(50));
    const second = yield* fs.readFileString(lockPath).pipe(Effect.orElseSucceed(() => ""));

    return parseExistingLock(second);
  });

const isDifferentProcessLockLive = (
  fs: FileSystem.FileSystem,
  existing: LockMetadata,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (!isPidAlive(existing.pid)) {
      return false;
    }

    const [currentBootId, liveStartTicks] = yield* Effect.all(
      [readLinuxBootId(fs), readProcStartTimeTicks(fs, existing.pid)],
      { concurrency: "unbounded" },
    );

    if (existing.bootId !== null && currentBootId !== null && existing.bootId !== currentBootId) {
      return false;
    }

    if (
      existing.startTimeTicks !== null &&
      liveStartTicks !== null &&
      existing.startTimeTicks !== liveStartTicks
    ) {
      return false;
    }

    return true;
  });

const isExistingLockLive = (fs: FileSystem.FileSystem, lockPath: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (activeWorkDirLocks.has(lockPath)) {
      return true;
    }

    const maybeExisting = yield* readLockMetadataWithRetry(fs, lockPath);

    if (Option.isNone(maybeExisting)) {
      return false;
    }

    // A lock file claiming our own PID while activeWorkDirLocks does not hold lockPath
    // must be a leftover from a killed previous container/process incarnation (e.g. PID 6 under --init).
    if (maybeExisting.value.pid === process.pid) {
      return false;
    }

    const live = yield* isDifferentProcessLockLive(fs, maybeExisting.value);

    return live;
  });

const buildCurrentLockPayload = (
  fs: FileSystem.FileSystem,
): Effect.Effect<Uint8Array, BackupError> =>
  Effect.gen(function* () {
    const [bootId, startTimeTicks] = yield* Effect.all(
      [readLinuxBootId(fs), readProcStartTimeTicks(fs, process.pid)],
      { concurrency: "unbounded" },
    );
    const encoded = yield* encodeLockMetadata({
      bootId,
      pid: process.pid,
      startTimeTicks,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new BackupError({
            reason: redactTelemetryText(
              `Failed to serialize lock metadata: ${String(cause.message)}`,
            ),
          }),
      ),
    );

    return new TextEncoder().encode(`${encoded}\n`);
  });

const tryCreateLockFile = (
  fs: FileSystem.FileSystem,
  lockPath: string,
  payload: Uint8Array,
): Effect.Effect<boolean, BackupError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(lockPath, { flag: "wx", mode: 0o600 });
      yield* file.writeAll(payload);
    }),
  ).pipe(
    Effect.as(true),
    Effect.catch((error) => {
      if (error._tag === "PlatformError" && error.reason._tag === "AlreadyExists") {
        return Effect.succeed(false);
      }

      return Effect.fail(
        new BackupError({
          reason: redactTelemetryText(`Failed to create lock file: ${String(error.message)}`),
        }),
      );
    }),
  );

export const acquireWorkDirLock = (
  workDir: string,
): Effect.Effect<
  { readonly lockPath: string; readonly tmpDir: string },
  BackupError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;
    const resolvedWorkDir = pathApi.resolve(workDir);
    const lockPath = pathApi.join(resolvedWorkDir, "backup.lock");
    const tmpDir = pathApi.join(resolvedWorkDir, "tmp");

    if (activeWorkDirLocks.has(lockPath)) {
      return yield* new BackupError({
        reason: "Another backup, restore, or drill operation is already running.",
      });
    }

    yield* fs.makeDirectory(resolvedWorkDir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new BackupError({
            reason: redactTelemetryText(
              `Failed to prepare work directory: ${String(cause.message)}`,
            ),
          }),
      ),
    );

    const payload = yield* buildCurrentLockPayload(fs);
    const acquired = yield* tryCreateLockFile(fs, lockPath, payload);

    if (!acquired) {
      const stillLive = yield* isExistingLockLive(fs, lockPath);

      if (stillLive) {
        return yield* new BackupError({
          reason: "Another backup, restore, or drill operation is already running.",
        });
      }

      yield* fs.remove(lockPath, { force: true }).pipe(Effect.ignore);
      const retried = yield* tryCreateLockFile(fs, lockPath, payload);

      if (!retried) {
        return yield* new BackupError({
          reason: "Another backup, restore, or drill operation is already running.",
        });
      }
    }

    activeWorkDirLocks.add(lockPath);

    return { lockPath, tmpDir };
  });

export const withWorkDirLock = <A, E, R>(
  workDir: string,
  use: (paths: { readonly tmpDir: string }) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BackupError, R | FileSystem.FileSystem | Path.Path> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const paths = yield* Effect.acquireRelease(acquireWorkDirLock(workDir), ({ lockPath }) =>
        Effect.sync(() => {
          activeWorkDirLocks.delete(lockPath);
        }).pipe(Effect.andThen(fs.remove(lockPath, { force: true }).pipe(Effect.ignore))),
      );

      yield* fs.remove(paths.tmpDir, { force: true, recursive: true }).pipe(Effect.ignore);
      yield* fs.makeDirectory(paths.tmpDir, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactTelemetryText(
                `Failed to create tmp directory: ${String(cause.message)}`,
              ),
            }),
        ),
      );

      yield* Effect.addFinalizer(() =>
        fs.remove(paths.tmpDir, { force: true, recursive: true }).pipe(Effect.ignore),
      );

      const result = yield* use({ tmpDir: paths.tmpDir });

      return result;
    }),
  );

/**
 * PostgreSQL's client tools look for the authorities they trust in the home folder, which is empty
 * here, unless told to use those of the system. They do that only together with `verify-full`, so
 * `verify-ca` checks the name of the server as well.
 */
const pgTlsEnv = (sslMode: string): Readonly<Record<string, string>> =>
  sslMode === "verify-ca" || sslMode === "verify-full"
    ? { PGSSLMODE: "verify-full", PGSSLROOTCERT: "system" }
    : { PGSSLMODE: sslMode };

export const makePgChildEnv = (
  connection: ParsedPostgresConnection,
  { pathEnv, tmpDir }: { readonly pathEnv: string; readonly tmpDir: string },
) => ({
  HOME: tmpDir,
  LC_ALL: "C",
  PATH: pathEnv,
  ...(Option.isSome(connection.password) ? { PGPASSWORD: connection.password.value } : {}),
  ...Option.match(connection.sslMode, { onNone: () => ({}), onSome: pgTlsEnv }),
});

export const collectStreamText = <E>(
  stream: Stream.Stream<Uint8Array, E>,
): Effect.Effect<string, E> =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => (acc.length > 16_384 ? acc : acc + chunk),
    ),
  );

export const assertSafeSqlIdentifier = (
  name: string,
  label: string,
): Effect.Effect<string, BackupError> => {
  if (!SQL_IDENTIFIER_PATTERN.test(name)) {
    return Effect.fail(new BackupError({ reason: `Unsafe SQL ${label}: "${name}".` }));
  }

  return Effect.succeed(name);
};

export const countPublicTablesOnConnection = (
  connection: SqlConnection.Connection,
  options: { readonly applyBackupFilter: boolean },
): Effect.Effect<Readonly<Record<string, number>>, BackupError> =>
  Effect.gen(function* () {
    const rawTableRows = yield* connection
      .execute(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
        [],
        undefined,
      )
      .pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactTelemetryText(`Failed to list public tables: ${String(cause.message)}`),
            }),
        ),
      );

    const tableRows = yield* decodeTableNameRows(rawTableRows).pipe(
      Effect.mapError(
        (cause) =>
          new BackupError({
            reason: redactTelemetryText(`Invalid pg_tables response: ${String(cause.message)}`),
          }),
      ),
    );

    const entries = yield* Effect.forEach(
      tableRows,
      (row) =>
        Effect.gen(function* () {
          const tableName = yield* assertSafeSqlIdentifier(row.tablename, "table name");

          if (options.applyBackupFilter && tableName === "peal_analytics_snapshots") {
            return [tableName, 0] as const;
          }

          const countSql =
            options.applyBackupFilter && tableName === "alchemy_domain_objects"
              ? `SELECT count(*)::text AS cnt FROM public.alchemy_domain_objects WHERE NOT ${EXCLUDED_DOMAIN_OBJECTS_SQL}`
              : `SELECT count(*)::text AS cnt FROM public."${tableName}"`;

          const rawCountRows = yield* connection.execute(countSql, [], undefined).pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactTelemetryText(
                    `Failed to count rows in ${tableName}: ${String(cause.message)}`,
                  ),
                }),
            ),
          );

          const countRows = yield* decodeCountRows(rawCountRows).pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactTelemetryText(
                    `Invalid row count result for ${tableName}: ${String(cause.message)}`,
                  ),
                }),
            ),
          );

          const count = Number.parseInt(countRows[0]?.cnt ?? "0", 10);

          if (!Number.isSafeInteger(count) || count < 0) {
            return yield* new BackupError({
              reason: `Invalid row count for table ${tableName}.`,
            });
          }

          return [tableName, count] as const;
        }),
      { concurrency: 1 },
    );

    return Object.fromEntries(entries);
  });

const redactBackupText = (text: string, secrets: readonly string[]): string => {
  let scrubbed = text;

  for (const secret of secrets) {
    if (secret.length >= 6) {
      scrubbed = scrubbed.replaceAll(secret, "[REDACTED]");
    }
  }

  return redactTelemetryText(scrubbed);
};

const runEncryptedChildStdout = (input: {
  readonly args: readonly string[];
  readonly command: string;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly env: Record<string, string | Redacted.Redacted<string>>;
  readonly outputPath: string;
  readonly secretsToRedact: readonly string[];
}): Effect.Effect<
  { readonly bytes: number; readonly sha256: string },
  BackupError,
  ChildProcessSpawner | FileSystem.FileSystem
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = ChildProcess.make(input.command, [...input.args], {
        env: input.env,
        extendEnv: false,
        stdin: "ignore",
      });

      const handle = yield* command.pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactBackupText(
                `Failed to spawn ${input.command}: ${String(cause.message)}`,
                input.secretsToRedact,
              ),
            }),
        ),
      );

      const [encrypted, stderrText, exitCode] = yield* Effect.all(
        [
          encryptStreamToFile(handle.stdout, input.outputPath, input.encryptionKey).pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactBackupText(cause.reason, input.secretsToRedact),
                }),
            ),
          ),
          collectStreamText(handle.stderr).pipe(Effect.orElseSucceed(() => "")),
          handle.exitCode.pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactBackupText(
                    `Failed waiting for ${input.command}: ${String(cause.message)}`,
                    input.secretsToRedact,
                  ),
                }),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );

      const redactedStderr = redactBackupText(stderrText.trim(), input.secretsToRedact);

      if (exitCode !== 0) {
        return yield* new BackupError({
          reason:
            redactedStderr.length > 0
              ? `${input.command} exited with code ${String(exitCode)}: ${redactedStderr}`
              : `${input.command} exited with code ${String(exitCode)}.`,
        });
      }

      if (redactedStderr.length > 0) {
        yield* Effect.logWarning(`${input.command} stderr: ${redactedStderr}`);
      }

      return encrypted;
    }),
  );

/**
 * Lists completed backups in the store. A backup counts ONLY if its `manifest.json.age`
 * object exists (manifest is uploaded last), sorted newest-first.
 */
export const listCompleteBackups = (
  store: BackupStoreShape,
): Effect.Effect<readonly CompleteBackupSummary[], BackupError> =>
  Effect.gen(function* () {
    const objects = yield* store
      .list(BACKUP_OBJECT_PREFIX)
      .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

    const grouped = new Map<
      string,
      { hasManifest: boolean; manifestKey: string; totalBytes: number }
    >();

    for (const entry of objects) {
      const maybeId = extractBackupIdFromKey(entry.key);

      if (Option.isNone(maybeId)) {
        continue;
      }

      const id = maybeId.value;
      const keys = backupObjectKeys(id);
      const current = grouped.get(id) ?? {
        hasManifest: false,
        manifestKey: keys.manifest,
        totalBytes: 0,
      };

      current.totalBytes += entry.size;

      if (entry.key === keys.manifest) {
        current.hasManifest = true;
      }

      grouped.set(id, current);
    }

    const complete: CompleteBackupSummary[] = [];

    for (const [backupId, info] of grouped) {
      if (!info.hasManifest) {
        continue;
      }

      const epochMs = parseBackupIdEpochMs(backupId);

      if (Option.isNone(epochMs)) {
        continue;
      }

      complete.push({
        backupId,
        manifestKey: info.manifestKey,
        timestampMs: epochMs.value,
        totalBytes: info.totalBytes,
      });
    }

    return complete.toSorted((left, right) => right.timestampMs - left.timestampMs);
  });

/**
 * Returns `true` when no completed backup exists or the newest completed backup is at least
 * `intervalHours` old.
 */
export const isBackupDue = (
  completeBackups: readonly CompleteBackupSummary[],
  {
    nowMs,
    intervalHours = BACKUP_INTERVAL_HOURS,
  }: { readonly nowMs: number; readonly intervalHours?: number },
): boolean => {
  const newest = completeBackups[0];

  if (newest === undefined) {
    return true;
  }

  return nowMs - newest.timestampMs >= intervalHours * HOUR_MS;
};

/**
 * Deletes backup prefixes (both complete and orphaned incomplete prefixes) older than
 * `retentionDays`. Individual delete failures (e.g. R2 object lock) are logged and skipped
 * so a locked object never blocks pruning of expired ones.
 */
export const pruneExpiredBackups = (
  store: BackupStoreShape,
  {
    nowMs,
    retentionDays = BACKUP_RETENTION_DAYS,
  }: { readonly nowMs: number; readonly retentionDays?: number },
): Effect.Effect<PruneResult, BackupError> =>
  Effect.gen(function* () {
    const objects = yield* store
      .list(BACKUP_OBJECT_PREFIX)
      .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

    const cutoffMs = nowMs - retentionDays * DAY_MS;
    const byBackupId = new Map<string, BackupObjectEntry[]>();

    for (const entry of objects) {
      const maybeId = extractBackupIdFromKey(entry.key);

      if (Option.isNone(maybeId)) {
        continue;
      }

      const list = byBackupId.get(maybeId.value) ?? [];
      list.push(entry);
      byBackupId.set(maybeId.value, list);
    }

    const expiredIds: string[] = [];

    for (const [backupId] of byBackupId) {
      const epochMs = parseBackupIdEpochMs(backupId);

      if (Option.isSome(epochMs) && epochMs.value <= cutoffMs) {
        expiredIds.push(backupId);
      }
    }

    const sortedExpiredIds = expiredIds.toSorted((left, right) => left.localeCompare(right));
    let deletedObjects = 0;
    const deletedBackupIds: string[] = [];

    yield* Effect.forEach(
      sortedExpiredIds,
      (backupId) =>
        Effect.gen(function* () {
          const entries = byBackupId.get(backupId) ?? [];
          let allDeleted = true;

          yield* Effect.forEach(
            entries,
            (entry) =>
              store.delete(entry.key).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    deletedObjects += 1;
                  }),
                ),
                Effect.catch((error) => {
                  allDeleted = false;

                  return Effect.logWarning(
                    `peal-backup: failed to prune expired object (${redactTelemetryText(error.reason)})`,
                  );
                }),
              ),
            { concurrency: 1 },
          );

          if (allDeleted) {
            deletedBackupIds.push(backupId);
          }
        }),
      { concurrency: 1 },
    );

    if (deletedObjects > 0) {
      yield* Effect.logInfo("peal-backup: pruned expired backups").pipe(
        Effect.annotateLogs({
          deletedBackups: deletedBackupIds.length,
          deletedObjects,
        }),
      );
    }

    return {
      deletedBackupIds,
      deletedObjects,
    };
  });

export const checkBackupHealth = (input: {
  readonly maxAgeHours?: number;
  readonly nowMs: number;
  readonly store: BackupStoreShape;
  readonly workDir: string;
}): Effect.Effect<
  { readonly ageMs: number; readonly source: "bucket" | "marker" },
  BackupError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;
    const maxAgeMs = (input.maxAgeHours ?? BACKUP_HEALTH_MAX_AGE_HOURS) * HOUR_MS;
    const markerPath = pathApi.join(pathApi.resolve(input.workDir), "last-success");
    const markerExists = yield* fs.exists(markerPath).pipe(Effect.orElseSucceed(() => false));

    if (markerExists) {
      const content = yield* fs.readFileString(markerPath).pipe(Effect.orElseSucceed(() => ""));
      const parsedFromContent = DateTime.make(content.trim());

      if (Option.isSome(parsedFromContent)) {
        const ageMs = input.nowMs - DateTime.toEpochMillis(parsedFromContent.value);

        if (ageMs <= maxAgeMs) {
          return { ageMs, source: "marker" as const };
        }

        return yield* new BackupError({
          reason: `Last backup is too old (${String(Math.floor(ageMs / 60_000))}m > ${String(Math.floor(maxAgeMs / 60_000))}m).`,
        });
      }

      const stat = yield* fs.stat(markerPath).pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactTelemetryText(
                `Failed to stat last-success marker: ${String(cause.message)}`,
              ),
            }),
        ),
      );

      if (Option.isSome(stat.mtime)) {
        const ageMs = input.nowMs - stat.mtime.value.getTime();

        if (ageMs <= maxAgeMs) {
          return { ageMs, source: "marker" as const };
        }

        return yield* new BackupError({
          reason: `Last backup is too old (${String(Math.floor(ageMs / 60_000))}m > ${String(Math.floor(maxAgeMs / 60_000))}m).`,
        });
      }
    }

    const backups = yield* listCompleteBackups(input.store);
    const newest = backups[0];

    if (newest === undefined) {
      return yield* new BackupError({
        reason: "No completed backup found in bucket and no local last-success marker exists.",
      });
    }

    const ageMs = input.nowMs - newest.timestampMs;

    if (ageMs > maxAgeMs) {
      return yield* new BackupError({
        reason: `Newest backup in bucket is too old (${String(Math.floor(ageMs / 60_000))}m > ${String(Math.floor(maxAgeMs / 60_000))}m).`,
      });
    }

    return { ageMs, source: "bucket" as const };
  });

/**
 * Runs one atomic, encrypted PostgreSQL backup:
 * 1. Acquires the exclusive `/work/backup.lock` and cleans `/work/tmp`.
 * 2. Opens one `REPEATABLE READ READ ONLY` transaction with `pg_export_snapshot()` and
 *    counts table rows inside that snapshot.
 * 3. Streams `pg_dump --snapshot` (excluding analytics snapshots & domain objects data)
 *    and filtered `psql COPY` directly into `age` encrypted files while the snapshot
 *    transaction stays open.
 * 4. Checks BOTH exit codes before uploading anything.
 * 5. Uploads the two encrypted parts, then the encrypted manifest LAST.
 * 6. Downloads and decrypts the manifest and verifies part sizes against the bucket listing.
 * 7. Cleans temporary files, updates `/work/last-success`, and emits a structured log.
 */
const makePostgresSnapshotRunner =
  (
    databaseUrl: Redacted.Redacted<string>,
    secretsToRedact: readonly string[],
  ): WithBackupSnapshot =>
  (use) =>
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient;
        const pgConn = yield* sql.reserve.pipe(
          Effect.mapError(
            (cause) =>
              new BackupError({
                reason: redactBackupText(
                  `Failed to reserve PostgreSQL connection: ${String(cause.message)}`,
                  secretsToRedact,
                ),
              }),
          ),
        );

        yield* pgConn
          .execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", [], undefined)
          .pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactBackupText(
                    `Failed to start snapshot transaction: ${String(cause.message)}`,
                    secretsToRedact,
                  ),
                }),
            ),
          );

        yield* Effect.addFinalizer(() =>
          pgConn.execute("ROLLBACK", [], undefined).pipe(Effect.ignore),
        );

        const rawSnapshotRows = yield* pgConn
          .execute(
            "SELECT pg_export_snapshot() AS snapshot_id, current_setting('server_version') AS server_version",
            [],
            undefined,
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new BackupError({
                  reason: redactBackupText(
                    `Failed to export PostgreSQL snapshot: ${String(cause.message)}`,
                    secretsToRedact,
                  ),
                }),
            ),
          );

        const snapshotRows = yield* decodeSnapshotRows(rawSnapshotRows).pipe(
          Effect.mapError(
            (cause) =>
              new BackupError({
                reason: redactBackupText(
                  `Invalid pg_export_snapshot response: ${String(cause.message)}`,
                  secretsToRedact,
                ),
              }),
          ),
        );

        const snapshotRow = snapshotRows[0];

        if (snapshotRow === undefined || !SNAPSHOT_ID_PATTERN.test(snapshotRow.snapshot_id)) {
          return yield* new BackupError({
            reason: "pg_export_snapshot() returned an invalid snapshot identifier.",
          });
        }

        const tableCounts = yield* countPublicTablesOnConnection(pgConn, {
          applyBackupFilter: true,
        });

        const result = yield* use({
          postgresVersion: snapshotRow.server_version,
          snapshotId: snapshotRow.snapshot_id,
          tableCounts,
        });

        return result;
      }),
    ).pipe(
      Effect.provide(
        PgClient.layer({
          maxConnections: 1,
          url: databaseUrl,
        }),
      ),
      Effect.mapError((cause) =>
        Schema.is(BackupError)(cause)
          ? cause
          : new BackupError({
              reason: redactBackupText(
                `PostgreSQL connection error during backup: ${String(cause.message)}`,
                secretsToRedact,
              ),
            }),
      ),
    );

export const runBackupOnce = (input: {
  readonly databaseUrl: Redacted.Redacted<string>;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly pathEnv: string;
  readonly store: BackupStoreShape;
  readonly withSnapshot?: WithBackupSnapshot;
  readonly workDir: string;
}): Effect.Effect<
  BackupRunResult,
  BackupError,
  ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> =>
  withWorkDirLock(input.workDir, ({ tmpDir }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathApi = yield* Path.Path;
      const startedMs = yield* Clock.currentTimeMillis;
      const startedUtc = DateTime.makeUnsafe(startedMs);
      const startedAt = DateTime.formatIso(startedUtc);
      const backupId = formatBackupId(startedUtc);
      const keys = backupObjectKeys(backupId);

      const connInfo = yield* parsePostgresConnection(input.databaseUrl).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );
      const secretsToRedact = [
        Redacted.value(input.encryptionKey),
        ...(Option.isSome(connInfo.password) ? [Redacted.value(connInfo.password.value)] : []),
      ];
      const childEnv = makePgChildEnv(connInfo, { pathEnv: input.pathEnv, tmpDir });
      const dumpAgePath = pathApi.join(tmpDir, "database.dump.age");
      const domainAgePath = pathApi.join(tmpDir, "domain-objects.copy.age");
      const withSnapshot =
        input.withSnapshot ?? makePostgresSnapshotRunner(input.databaseUrl, secretsToRedact);

      const exported = yield* withSnapshot((snapshot) =>
        Effect.gen(function* () {
          if (!SNAPSHOT_ID_PATTERN.test(snapshot.snapshotId)) {
            return yield* new BackupError({
              reason: "pg_export_snapshot() returned an invalid snapshot identifier.",
            });
          }

          const pgDumpArgs = [
            "--format=custom",
            "--no-owner",
            "--no-privileges",
            "--exclude-schema=pscale_*",
            `--snapshot=${snapshot.snapshotId}`,
            ...EXCLUDED_TABLE_DATA.map((table) => `--exclude-table-data=${table}`),
            "--host",
            connInfo.host,
            "--port",
            String(connInfo.port),
            "--username",
            connInfo.user,
            "--dbname",
            connInfo.database,
          ];

          const databasePart = yield* runEncryptedChildStdout({
            args: pgDumpArgs,
            command: "pg_dump",
            encryptionKey: input.encryptionKey,
            env: childEnv,
            outputPath: dumpAgePath,
            secretsToRedact,
          });

          const hasDomainTable = snapshot.tableCounts["alchemy_domain_objects"] !== undefined;
          const copySql = hasDomainTable
            ? `COPY (SELECT object, key, value, at FROM public.alchemy_domain_objects WHERE NOT ${EXCLUDED_DOMAIN_OBJECTS_SQL}) TO STDOUT`
            : "COPY (SELECT ''::text AS object, ''::text AS key, ''::text AS value, 0::bigint AS at WHERE false) TO STDOUT";

          const psqlArgs = [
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
            connInfo.database,
            "-c",
            "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
            "-c",
            `SET TRANSACTION SNAPSHOT '${snapshot.snapshotId}'`,
            "-c",
            copySql,
            "-c",
            "COMMIT",
          ];

          const domainPart = yield* runEncryptedChildStdout({
            args: psqlArgs,
            command: "psql",
            encryptionKey: input.encryptionKey,
            env: childEnv,
            outputPath: domainAgePath,
            secretsToRedact,
          });

          return {
            databasePart,
            domainPart,
            postgresVersion: snapshot.postgresVersion,
            tableCounts: snapshot.tableCounts,
          };
        }),
      );

      const completedMs = yield* Clock.currentTimeMillis;
      const completedAt = DateTime.formatIso(DateTime.makeUnsafe(completedMs));
      const manifest: BackupManifest = {
        backupId,
        completedAt,
        parts: {
          database: {
            bytes: exported.databasePart.bytes,
            key: keys.database,
            sha256: exported.databasePart.sha256,
          },
          domainObjects: {
            bytes: exported.domainPart.bytes,
            key: keys.domainObjects,
            sha256: exported.domainPart.sha256,
          },
        },
        postgresVersion: exported.postgresVersion,
        startedAt,
        tableCounts: exported.tableCounts,
        version: 1,
      };

      const manifestJsonBytes = yield* encodeBackupManifest(manifest).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );
      const encryptedManifest = yield* encryptBytes(manifestJsonBytes, input.encryptionKey).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );

      // Upload parts first, then manifest last so incomplete backups are never treated as complete.
      yield* input.store
        .putFile(keys.database, dumpAgePath)
        .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));
      yield* input.store
        .putFile(keys.domainObjects, domainAgePath)
        .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));
      yield* input.store
        .putBytes(keys.manifest, encryptedManifest)
        .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));

      // Post-upload verification: re-read and decrypt manifest, verify part sizes against listing.
      const readBackEncrypted = yield* input.store
        .getBytes(keys.manifest)
        .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));
      const readBackPlain = yield* decryptBytes(readBackEncrypted, input.encryptionKey).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );
      const verifiedManifest = yield* decodeBackupManifest(readBackPlain).pipe(
        Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
      );

      const listed = yield* input.store
        .list(keys.prefix)
        .pipe(Effect.mapError((cause) => new BackupError({ reason: cause.reason })));
      const listedSizes = new Map(listed.map((entry) => [entry.key, entry.size]));

      if (listedSizes.get(keys.database) !== verifiedManifest.parts.database.bytes) {
        return yield* new BackupError({
          reason: `Post-upload verification failed: database part size mismatch for ${backupId}.`,
        });
      }

      if (listedSizes.get(keys.domainObjects) !== verifiedManifest.parts.domainObjects.bytes) {
        return yield* new BackupError({
          reason: `Post-upload verification failed: domain-objects part size mismatch for ${backupId}.`,
        });
      }

      const markerPath = pathApi.join(pathApi.resolve(input.workDir), "last-success");
      yield* fs.writeFileString(markerPath, `${completedAt}\n`).pipe(
        Effect.mapError(
          (cause) =>
            new BackupError({
              reason: redactTelemetryText(
                `Failed to update last-success marker: ${String(cause.message)}`,
              ),
            }),
        ),
      );

      const durationMs = Math.max(0, completedMs - startedMs);

      yield* Effect.logInfo("peal-backup: backup completed").pipe(
        Effect.annotateLogs({
          backupId,
          databaseBytes: exported.databasePart.bytes,
          domainObjectsBytes: exported.domainPart.bytes,
          durationMs,
        }),
      );

      return {
        backupId,
        databaseBytes: exported.databasePart.bytes,
        domainObjectsBytes: exported.domainPart.bytes,
        durationMs,
        manifest: verifiedManifest,
      };
    }),
  );

/**
 * Runs one scheduled cycle: if a backup is due, runs `runBackupOnce`, and ALWAYS runs
 * `pruneExpiredBackups` afterward even if the backup step fails (so retention bounds like
 * YouTube's 7-day deletion window are still honored during database outages).
 */
export const runScheduledCycle = (input: {
  readonly databaseUrl: Redacted.Redacted<string>;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly nowMs?: number;
  readonly pathEnv: string;
  readonly store: BackupStoreShape;
  readonly withSnapshot?: WithBackupSnapshot;
  readonly workDir: string;
}): Effect.Effect<
  PruneResult,
  BackupError,
  ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const nowMs = input.nowMs ?? (yield* Clock.currentTimeMillis);
    const backups = yield* listCompleteBackups(input.store);
    let backupError: Option.Option<BackupError> = Option.none();

    if (isBackupDue(backups, { nowMs })) {
      const backupExit = yield* runBackupOnce({
        databaseUrl: input.databaseUrl,
        encryptionKey: input.encryptionKey,
        pathEnv: input.pathEnv,
        store: input.store,
        ...(input.withSnapshot !== undefined ? { withSnapshot: input.withSnapshot } : {}),
        workDir: input.workDir,
      }).pipe(Effect.exit);

      if (Exit.isFailure(backupExit)) {
        const failure = Cause.squash(backupExit.cause);
        backupError = Option.some(
          Schema.is(BackupError)(failure)
            ? failure
            : new BackupError({ reason: redactTelemetryText(String(failure)) }),
        );
      }
    }

    const postMs = input.nowMs ?? (yield* Clock.currentTimeMillis);
    const pruneResult = yield* pruneExpiredBackups(input.store, { nowMs: postMs });

    if (Option.isSome(backupError)) {
      return yield* backupError.value;
    }

    return pruneResult;
  });
