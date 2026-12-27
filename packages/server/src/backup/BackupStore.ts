import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { redactTelemetryText } from "../telemetry/Observability.ts";
import type { BackupS3Config } from "./BackupConfig.ts";
import type { EncryptedFileResult } from "./BackupCrypto.ts";

export class BackupStoreError extends Schema.TaggedError<
  BackupStoreError,
  { readonly brand: unique symbol }
>()("BackupStoreError", {
  reason: Schema.String,
}) {}

export interface BackupObjectEntry {
  readonly key: string;
  readonly lastModified: Option.Option<DateTime.Utc>;
  readonly size: number;
}

export interface BackupStoreShape {
  readonly delete: (key: string) => Effect.Effect<void, BackupStoreError>;
  readonly downloadToFile: (
    key: string,
    localPath: string,
  ) => Effect.Effect<EncryptedFileResult, BackupStoreError>;
  readonly getBytes: (key: string) => Effect.Effect<Uint8Array, BackupStoreError>;
  readonly list: (prefix: string) => Effect.Effect<readonly BackupObjectEntry[], BackupStoreError>;
  readonly putBytes: (key: string, data: Uint8Array) => Effect.Effect<void, BackupStoreError>;
  readonly putFile: (key: string, localPath: string) => Effect.Effect<void, BackupStoreError>;
}

export class BackupStore extends Context.Service<BackupStore, BackupStoreShape>()(
  "Peal/BackupStore",
) {}

const makeStoreError = (operation: string, cause: unknown): BackupStoreError => {
  const detail = cause instanceof Error ? cause.message : String(cause);

  return new BackupStoreError({
    reason: redactTelemetryText(`BackupStore.${operation} failed: ${detail}`),
  });
};

const parseLastModified = (raw: string | undefined): Option.Option<DateTime.Utc> =>
  raw !== undefined && raw.length > 0 ? DateTime.make(raw) : Option.none();

const assertSafeKey = (key: string): Effect.Effect<string, BackupStoreError> => {
  const normalized = key.replace(/^\/+/u, "");

  if (
    normalized.length === 0 ||
    normalized.includes("..") ||
    normalized.includes("\\") ||
    normalized.includes("\0")
  ) {
    return Effect.fail(new BackupStoreError({ reason: `Unsafe backup object key: ${key}` }));
  }

  return Effect.succeed(normalized);
};

const writeHashedStreamToFile = <E>(
  fs: FileSystem.FileSystem,
  {
    source,
    destPath,
    errorLabel,
  }: {
    readonly source: Stream.Stream<Uint8Array, E>;
    readonly destPath: string;
    readonly errorLabel: string;
  },
): Effect.Effect<EncryptedFileResult, BackupStoreError> =>
  Effect.gen(function* () {
    const hasher = new Bun.CryptoHasher("sha256");
    let bytes = 0;

    const tracked = source.pipe(
      Stream.mapEffect((chunk) =>
        Effect.sync(() => {
          hasher.update(chunk);
          bytes += chunk.byteLength;

          return chunk;
        }),
      ),
    );

    yield* Stream.run(tracked, fs.sink(destPath)).pipe(
      Effect.mapError((cause) =>
        Schema.is(BackupStoreError)(cause) ? cause : makeStoreError(errorLabel, cause),
      ),
    );

    return { bytes, sha256: hasher.digest("hex") };
  });

const mapS3PageContents = (
  contents: ReadonlyArray<{
    readonly key: string;
    readonly lastModified?: string;
    readonly size?: number;
  }>,
): BackupObjectEntry[] =>
  contents.map((item) => ({
    key: item.key,
    lastModified: parseLastModified(item.lastModified),
    size: item.size ?? 0,
  }));

const nextS3PageCursor = (
  isTruncated: boolean | undefined,
  entries: readonly BackupObjectEntry[],
  previousCursor: string | undefined,
): string | undefined => {
  const lastKey = entries.at(-1)?.key;

  return isTruncated === true && lastKey !== undefined && lastKey !== previousCursor
    ? lastKey
    : undefined;
};

const listAllS3Objects = async (
  client: Bun.S3Client,
  prefix: string,
): Promise<readonly BackupObjectEntry[]> => {
  const entries: BackupObjectEntry[] = [];
  let startAfter: string | undefined;

  for (let page = 0; page < 1000; page += 1) {
    const response = await client.list({
      maxKeys: 1000,
      prefix,
      ...(startAfter !== undefined ? { startAfter } : {}),
    });
    const pageEntries = mapS3PageContents(response.contents ?? []);
    entries.push(...pageEntries);

    startAfter = nextS3PageCursor(response.isTruncated, pageEntries, startAfter);

    if (startAfter === undefined) {
      break;
    }
  }

  return entries;
};

/**
 * Production S3/R2 backup store built on `Bun.S3Client` for low-RSS streaming multipart uploads
 * and downloads with SigV4 authentication.
 */
export const makeS3BackupStore = (
  config: BackupS3Config,
): Effect.Effect<BackupStoreShape, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const client = new Bun.S3Client({
      accessKeyId: Redacted.value(config.accessKeyId),
      bucket: config.bucket,
      endpoint: config.endpoint,
      region: config.region,
      secretAccessKey: Redacted.value(config.secretAccessKey),
    });

    const putFile = (key: string, localPath: string): Effect.Effect<void, BackupStoreError> =>
      Effect.tryPromise({
        catch: (cause) => makeStoreError("putFile", cause),
        try: () => client.write(key, Bun.file(localPath)).then(() => undefined),
      });

    const putBytes = (key: string, data: Uint8Array): Effect.Effect<void, BackupStoreError> =>
      Effect.tryPromise({
        catch: (cause) => makeStoreError("putBytes", cause),
        try: () => client.write(key, data).then(() => undefined),
      });

    const getBytes = (key: string): Effect.Effect<Uint8Array, BackupStoreError> =>
      Effect.tryPromise({
        catch: (cause) => makeStoreError("getBytes", cause),
        try: () => client.file(key).bytes(),
      });

    const downloadToFile = (
      key: string,
      localPath: string,
    ): Effect.Effect<EncryptedFileResult, BackupStoreError> =>
      Effect.gen(function* () {
        const partialPath = `${localPath}.part`;
        const stream = Stream.fromReadableStream({
          evaluate: () => client.file(key).stream(),
          onError: (cause) => makeStoreError("downloadToFile", cause),
        });

        const result = yield* writeHashedStreamToFile(fs, {
          source: stream,
          destPath: partialPath,
          errorLabel: "downloadToFile.write",
        }).pipe(Effect.tapError(() => fs.remove(partialPath, { force: true }).pipe(Effect.ignore)));

        yield* fs.rename(partialPath, localPath).pipe(
          Effect.mapError((cause) => makeStoreError("downloadToFile.rename", cause)),
          Effect.tapError(() => fs.remove(partialPath, { force: true }).pipe(Effect.ignore)),
        );

        return result;
      });

    const list = (prefix: string): Effect.Effect<readonly BackupObjectEntry[], BackupStoreError> =>
      Effect.tryPromise({
        catch: (cause) => makeStoreError("list", cause),
        try: () => listAllS3Objects(client, prefix),
      });

    const remove = (key: string): Effect.Effect<void, BackupStoreError> =>
      Effect.tryPromise({
        catch: (cause) => makeStoreError("delete", cause),
        try: () => client.delete(key),
      });

    return {
      delete: remove,
      downloadToFile,
      getBytes,
      list,
      putBytes,
      putFile,
    };
  });

export const BackupStoreS3Live = (
  config: BackupS3Config,
): Layer.Layer<BackupStore, never, FileSystem.FileSystem> =>
  Layer.effect(BackupStore, makeS3BackupStore(config));

/**
 * Directory-backed backup store for deterministic integration and E2E tests (e.g. T4)
 * without requiring an external S3 service.
 */
export const makeDirectoryBackupStore = (
  rootDir: string,
): Effect.Effect<BackupStoreShape, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;
    const resolvedRoot = pathApi.resolve(rootDir);

    const resolveKeyPath = (key: string): Effect.Effect<string, BackupStoreError> =>
      assertSafeKey(key).pipe(
        Effect.flatMap((safeKey) => {
          const full = pathApi.resolve(resolvedRoot, safeKey);

          if (!full.startsWith(`${resolvedRoot}${pathApi.sep}`)) {
            return Effect.fail(
              new BackupStoreError({ reason: `Key escapes backup store root: ${key}` }),
            );
          }

          return Effect.succeed(full);
        }),
      );

    const putFile = (key: string, localPath: string): Effect.Effect<void, BackupStoreError> =>
      Effect.gen(function* () {
        const dest = yield* resolveKeyPath(key);
        yield* fs
          .makeDirectory(pathApi.dirname(dest), { recursive: true })
          .pipe(Effect.mapError((cause) => makeStoreError("putFile.mkdir", cause)));
        yield* fs
          .copyFile(localPath, dest)
          .pipe(Effect.mapError((cause) => makeStoreError("putFile.copy", cause)));
      });

    const putBytes = (key: string, data: Uint8Array): Effect.Effect<void, BackupStoreError> =>
      Effect.gen(function* () {
        const dest = yield* resolveKeyPath(key);
        yield* fs
          .makeDirectory(pathApi.dirname(dest), { recursive: true })
          .pipe(Effect.mapError((cause) => makeStoreError("putBytes.mkdir", cause)));
        yield* fs
          .writeFile(dest, data)
          .pipe(Effect.mapError((cause) => makeStoreError("putBytes.write", cause)));
      });

    const getBytes = (key: string): Effect.Effect<Uint8Array, BackupStoreError> =>
      resolveKeyPath(key).pipe(
        Effect.flatMap((full) =>
          fs
            .readFile(full)
            .pipe(Effect.mapError((cause) => makeStoreError("getBytes.read", cause))),
        ),
      );

    const downloadToFile = (
      key: string,
      localPath: string,
    ): Effect.Effect<EncryptedFileResult, BackupStoreError> =>
      resolveKeyPath(key).pipe(
        Effect.flatMap((src) =>
          writeHashedStreamToFile(fs, {
            source: fs.stream(src),
            destPath: localPath,
            errorLabel: "downloadToFile",
          }),
        ),
      );

    const walk = (
      dir: string,
      relPrefix: string,
    ): Effect.Effect<readonly BackupObjectEntry[], BackupStoreError> =>
      Effect.gen(function* () {
        const exists = yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false));

        if (!exists) {
          return [];
        }

        const names = yield* fs
          .readDirectory(dir)
          .pipe(Effect.mapError((cause) => makeStoreError("list.readDir", cause)));
        const sortedNames = [...names].toSorted((left, right) => left.localeCompare(right));

        const nested = yield* Effect.forEach(
          sortedNames,
          (name) =>
            Effect.gen(function* () {
              const full = pathApi.join(dir, name);
              const stat = yield* fs
                .stat(full)
                .pipe(Effect.mapError((cause) => makeStoreError("list.stat", cause)));
              const relKey = relPrefix.length > 0 ? `${relPrefix}/${name}` : name;

              if (stat.type === "Directory") {
                const children = yield* walk(full, relKey);

                return children;
              }

              const maybeModifiedAt = Option.flatMap(stat.mtime, (date) =>
                DateTime.make(date.getTime()),
              );

              return [
                {
                  key: relKey,
                  lastModified: maybeModifiedAt,
                  size: Number(stat.size),
                },
              ];
            }),
          { concurrency: 1 },
        );

        return nested.flat();
      });

    const list = (prefix: string): Effect.Effect<readonly BackupObjectEntry[], BackupStoreError> =>
      walk(resolvedRoot, "").pipe(
        Effect.map((entries) => entries.filter((entry) => entry.key.startsWith(prefix))),
      );

    const remove = (key: string): Effect.Effect<void, BackupStoreError> =>
      resolveKeyPath(key).pipe(
        Effect.flatMap((full) =>
          fs
            .remove(full, { force: true })
            .pipe(Effect.mapError((cause) => makeStoreError("delete", cause))),
        ),
      );

    return {
      delete: remove,
      downloadToFile,
      getBytes,
      list,
      putBytes,
      putFile,
    };
  });
