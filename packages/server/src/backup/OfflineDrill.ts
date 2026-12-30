import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import type * as Redacted from "effect/Redacted";
import { BackupError, listCompleteBackups } from "./Backup.ts";
import { backupObjectKeys, validateBackupId } from "./BackupManifest.ts";
import type { BackupStoreShape } from "./BackupStore.ts";
import { makeDirectoryBackupStore } from "./BackupStore.ts";
import type { DrillResult } from "./Restore.ts";
import { downloadVerifiedParts, runDrill } from "./Restore.ts";

const describeFileError =
  (action: string) =>
  (cause: { readonly message: string }): BackupError =>
    new BackupError({ reason: `Failed to ${action}: ${cause.message}` });

/** Keeps the bucket's own keys as paths, so the directory can be read as a backup store. */
export const downloadBackup = (input: {
  readonly backupId: string;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly intoDir: string;
  readonly store: BackupStoreShape;
}): Effect.Effect<void, BackupError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;
    const backupId = yield* validateBackupId(input.backupId).pipe(
      Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
    );
    const keys = backupObjectKeys(backupId);
    const backupDir = pathApi.join(input.intoDir, keys.prefix);
    const isAlreadyThere = yield* fs
      .exists(backupDir)
      .pipe(Effect.mapError(describeFileError("check the download directory")));

    if (isAlreadyThere) {
      return yield* new BackupError({
        reason: `${backupDir} already exists. Delete it to download this backup again.`,
      });
    }

    yield* fs
      .makeDirectory(backupDir, { recursive: true })
      .pipe(Effect.mapError(describeFileError("create the download directory")));

    yield* Effect.gen(function* () {
      const { encryptedManifest } = yield* downloadVerifiedParts({
        backupId,
        domainAgePath: pathApi.join(input.intoDir, keys.domainObjects),
        dumpAgePath: pathApi.join(input.intoDir, keys.database),
        encryptionKey: input.encryptionKey,
        store: input.store,
      });

      // Last, because a backup without a manifest does not count as complete.
      yield* fs
        .writeFile(pathApi.join(input.intoDir, keys.manifest), encryptedManifest)
        .pipe(Effect.mapError(describeFileError("write the encrypted manifest")));
    }).pipe(
      Effect.onError(() =>
        fs.remove(backupDir, { force: true, recursive: true }).pipe(Effect.ignore),
      ),
    );

    yield* Effect.logInfo("peal-backup: download completed").pipe(
      Effect.annotateLogs({ backupId, directory: input.intoDir }),
    );
  });

export const runOfflineDrill = (input: {
  readonly backupId: string | undefined;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly pathEnv: string;
  readonly sourceDir: string;
  readonly workDir: string;
}): Effect.Effect<
  DrillResult,
  BackupError,
  ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const store = yield* makeDirectoryBackupStore(input.sourceDir);
    const [newest] = yield* listCompleteBackups(store);

    if (newest === undefined) {
      return yield* new BackupError({ reason: `No complete backup in ${input.sourceDir}.` });
    }

    return yield* runDrill({
      backupId: input.backupId ?? newest.backupId,
      encryptionKey: input.encryptionKey,
      pathEnv: input.pathEnv,
      store,
      workDir: input.workDir,
    });
  });
