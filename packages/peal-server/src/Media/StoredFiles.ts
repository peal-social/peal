import * as S3 from "@distilled.cloud/s3";
import { presignRequest } from "@distilled.cloud/s3/Presign";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { MemoryFiles } from "./MemoryBucket.ts";
import { clientOf, type S3Services, type S3Settings } from "./S3Bucket.ts";

/** What reading a stored file gave: its bytes, nothing under its key, or more bytes than the reader takes. */
export type Fetched =
  | { readonly _tag: "Bytes"; readonly bytes: Uint8Array }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "TooLarge" };

/** Where a program that reads the file itself (the media prober) finds it, and the protocols it may use for that. */
export interface Address {
  readonly input: string;
  readonly protocols: string;
}

/**
 * The bucket's files as the probe reads them. A read is bounded: it stops,
 * `TooLarge`, past `limit` bytes, before holding more of them, and `first`
 * reads only that many of the file's first bytes. A bucket that cannot serve
 * the file is a defect, so the policy that probes runs again; a file that is
 * not there is `Missing`.
 */
export class StoredFiles extends Context.Service<
  StoredFiles,
  {
    readonly read: (
      key: string,
      bounds: { readonly limit: number; readonly first?: number },
    ) => Effect.Effect<Fetched>;
    /** An address the media prober reads the file at, valid while the scope is open. */
    readonly address: (key: string) => Effect.Effect<Address, never, Scope.Scope>;
    /**
     * Stores bytes the server itself fetched (an import from an address)
     * under a key, as a client's upload to its signed address would: only
     * where nothing is yet (`if-none-match: *`), answering whether it wrote.
     */
    readonly write: (key: string, contentType: string, bytes: Uint8Array) => Effect.Effect<boolean>;
  }
>()("Peal/Media/StoredFiles") {}

/** How long the address handed to the media prober is valid: past any probe's timeout. */
const addressSeconds = 15 * 60;

/**
 * The files of an S3-compatible bucket, read with the SDK under the
 * deployment's prefix; the media prober gets a signed GET for the store's
 * own endpoint (the one the server reaches, not the one clients do).
 */
export const s3StoredFiles = (settings: S3Settings) =>
  Layer.effect(
    StoredFiles,
    Effect.gen(function* () {
      const services = yield* Effect.context<S3Services>();

      const Bucket = settings.bucket;
      const at = (key: string) => `${settings.prefix}${key}`;
      return StoredFiles.of({
        read: (key, { limit, first }) =>
          Effect.gen(function* () {
            const object = yield* S3.getObject({
              Bucket,
              Key: at(key),
              ...(first === undefined ? {} : { Range: `bytes=0-${first - 1}` }),
            }).pipe(
              Effect.map((found) => ({ _tag: "Found" as const, found })),
              Effect.catchTag("NoSuchKey", () => Effect.succeed({ _tag: "Missing" as const })),
            );
            if (object._tag === "Missing") return object;
            const { ContentLength, Body } = object.found;
            // Refused before the body is read into memory.
            if (ContentLength !== undefined && ContentLength > limit)
              return { _tag: "TooLarge" as const };
            if (Body === undefined) return { _tag: "Bytes" as const, bytes: new Uint8Array(0) };
            const chunks: Array<Uint8Array> = [];
            let size = 0;
            yield* Stream.runForEachWhile(Body, (chunk) =>
              Effect.sync(() => {
                chunks.push(chunk);
                size += chunk.byteLength;
                return size <= limit;
              }),
            );

            if (size > limit) return { _tag: "TooLarge" as const };
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) {
              bytes.set(chunk, offset);
              offset += chunk.byteLength;
            }
            return { _tag: "Bytes" as const, bytes };
          }).pipe(Effect.provide(services), Effect.orDie) as Effect.Effect<Fetched>,
        address: (key) =>
          presignRequest(
            S3.getObject,
            { Bucket, Key: at(key) },
            { expiresIn: addressSeconds },
          ).pipe(
            Effect.map((signed) => ({ input: signed.url, protocols: "http,https,tcp,tls" })),
            Effect.provide(services),
            Effect.orDie,
          ) as Effect.Effect<Address>,
        write: (key, contentType, bytes) =>
          S3.putObject({
            Bucket,
            Key: at(key),
            Body: bytes,
            ContentType: contentType,
            IfNoneMatch: "*",
          }).pipe(
            Effect.as(true),
            Effect.catchTag(["PreconditionFailed", "ConditionalRequestConflict"], () =>
              Effect.succeed(false),
            ),
            Effect.provide(services),
            Effect.orDie,
          ) as Effect.Effect<boolean>,
      });
    }),
  ).pipe(Layer.provide(clientOf(settings)));

/**
 * The in-memory bucket's files: read from {@link MemoryFiles}; the media
 * prober gets a copy in a folder of its own, removed when the scope closes.
 */
export const MemoryStoredFiles = Layer.effect(
  StoredFiles,
  Effect.gen(function* () {
    const files = yield* MemoryFiles;

    return StoredFiles.of({
      read: (key, { limit, first }) =>
        Effect.map(files.get(key), (file): Fetched => {
          if (file === undefined) return { _tag: "Missing" };
          if (file.bytes.byteLength > limit) return { _tag: "TooLarge" };
          return {
            _tag: "Bytes",
            bytes: first === undefined ? file.bytes : file.bytes.subarray(0, first),
          };
        }),
      address: (key) =>
        Effect.gen(function* () {
          const file = yield* files.get(key);
          const fs = yield* FileSystem.FileSystem;
          const folder = yield* fs.makeTempDirectoryScoped({ prefix: "peal-probe-" });
          const path = (yield* Path.Path).join(folder, "file");
          yield* fs.writeFile(path, file?.bytes ?? new Uint8Array(0));

          return { input: `file:${path}`, protocols: "file" };
        }).pipe(Effect.orDie, Effect.provide([NodeFileSystem.layer, NodePath.layer])),
      write: (key, contentType, bytes) =>
        Effect.flatMap(files.get(key), (found) =>
          found === undefined
            ? Effect.as(files.put(key, { bytes, contentType }), true)
            : Effect.succeed(false),
        ),
    });
  }),
);
