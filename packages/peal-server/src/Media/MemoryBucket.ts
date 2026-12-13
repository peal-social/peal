import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Bucket } from "peal-domain-media/Systems/Bucket.external";

/** One stored file: its bytes and the type it was sent with. */
export interface StoredFile {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

/**
 * The bucket's files in one process: what the local entry and the tests
 * store into, through the test routes' `PUT /test/bucket/<key>`, the way a
 * browser sends a file to the signed URL.
 */
export class MemoryFiles extends Context.Service<
  MemoryFiles,
  {
    readonly put: (key: string, file: StoredFile) => Effect.Effect<void>;
    readonly get: (key: string) => Effect.Effect<StoredFile | undefined>;
    readonly remove: (key: string) => Effect.Effect<void>;
    readonly removePrefix: (prefix: string) => Effect.Effect<void>;
    readonly keys: Effect.Effect<ReadonlyArray<string>>;
  }
>()("Peal/Media/MemoryFiles") {}

/** A fresh, empty set of files each time it is built. */
export const MemoryFilesLive = Layer.sync(MemoryFiles, () => {
  const files = new Map<string, StoredFile>();
  return {
    put: (key, file) => Effect.sync(() => void files.set(key, file)),
    get: (key) => Effect.sync(() => files.get(key)),
    remove: (key) => Effect.sync(() => void files.delete(key)),
    removePrefix: (prefix) =>
      Effect.sync(() => {
        for (const key of Array.from(files.keys())) if (key.startsWith(prefix)) files.delete(key);
      }),
    keys: Effect.sync(() => [...files.keys()]),
  };
});

/**
 * The media model's `Bucket` over {@link MemoryFiles}: a multipart upload
 * opens and is inspected as one object, and every delete is allowed, as
 * there is no other database's folder to protect in one process.
 */
export const MemoryBucket = Bucket.toLayer(
  Effect.gen(function* () {
    const files = yield* MemoryFiles;

    let uploads = 0;
    return {
      open: () => Effect.sync(() => ({ uploadId: `memory-upload-${++uploads}` })),
      inspect: ({ key }) =>
        Effect.map(files.get(key), (file) =>
          file === undefined
            ? { _tag: "Missing" as const }
            : {
                _tag: "Found" as const,
                byteSize: file.bytes.byteLength,
                contentType: file.contentType,
              },
        ),
      remove: ({ key }) => files.remove(key),
      abort: () => Effect.void,
      empty: ({ workspaceId }) => files.removePrefix(`media/${workspaceId}/`),
    };
  }),
);
