import * as S3 from "@distilled.cloud/s3";
import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import { presignRequest } from "@distilled.cloud/s3/Presign";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import { Bucket, FolderNotOwned } from "peal-domain-media/Systems/Bucket.external";
import { Signer } from "peal-domain-media/Systems/Signer";
import { type MediaS3Op, recordMediaS3 } from "../DomainMetrics.ts";
import { memoryFolderRecord, postgresFolderRecord } from "./FolderRecord.ts";
import { s3MarkerStore } from "./OwnerMarker.ts";
import { Ownership, OwnershipLive } from "./Ownership.ts";

/** Where the media bucket is, from the old server's settings (`PEAL_S3_*`). */
export interface S3Settings {
  readonly endpoint: string;
  /**
   * The address signed URLs name, for whoever uploads and downloads
   * (`PEAL_S3_PUBLIC_ENDPOINT`): the endpoint itself unless the server
   * reaches the store by another name than its clients do, as on a
   * developer's stage, where the server says `seaweedfs` and the
   * developer's machine `127.0.0.1`.
   */
  readonly publicEndpoint: string;
  readonly bucket: string;
  readonly region: string;
  readonly accessKeyId: Redacted.Redacted<string>;
  readonly secretAccessKey: Redacted.Redacted<string>;
  /** Prepended to every key: one folder per database (`PEAL_S3_KEY_PREFIX`). */
  readonly prefix: string;
}

/**
 * The settings, or none when `PEAL_S3_ENDPOINT` is unset: the server then
 * keeps files in memory. SeaweedFS in development answers at
 * `http://127.0.0.1:18333` with the bucket `peal-media` and the key `peal`.
 */
export const s3Settings = Effect.gen(function* () {
  const endpoint = yield* Config.option(Config.String("PEAL_S3_ENDPOINT"));

  if (Option.isNone(endpoint)) return Option.none<S3Settings>();
  return Option.some<S3Settings>({
    endpoint: endpoint.value,
    publicEndpoint: yield* Config.String("PEAL_S3_PUBLIC_ENDPOINT").pipe(
      Config.withDefault(endpoint.value),
    ),
    bucket: yield* Config.String("PEAL_S3_BUCKET").pipe(Config.withDefault("peal-media")),
    region: yield* Config.String("PEAL_S3_REGION").pipe(Config.withDefault("us-east-1")),
    accessKeyId: yield* Config.Redacted("PEAL_S3_ACCESS_KEY_ID"),
    secretAccessKey: yield* Config.Redacted("PEAL_S3_SECRET_ACCESS_KEY"),
    prefix: yield* Config.String("PEAL_S3_KEY_PREFIX").pipe(Config.withDefault("")),
  });
});

/** The S3 SDK's services for these settings. */
export const clientOf = (settings: S3Settings) =>
  Layer.mergeAll(
    FetchHttpClient.layer,
    Layer.succeed(Endpoint, Effect.succeed(settings.endpoint)),
    Layer.succeed(
      Credentials,
      Effect.succeed({
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
        sessionToken: undefined,
        region: settings.region,
      }),
    ),
  );

/** What the SDK's calls need. */
export type S3Services = Credentials | Endpoint | HttpClient.HttpClient;

/** How many objects one `deleteObjects` call takes, at most. */
const batch = 1000;

/**
 * The media model's `Bucket` over an S3-compatible store, with the
 * `@distilled.cloud/s3` SDK. Every key is the model's, under the prefix.
 * An outage or an answer it cannot read is a defect, so the policy that
 * made the call runs again.
 *
 * Every call that deletes (`remove`, `abort`, `empty`, each batch of it)
 * asks {@link Ownership} first, and deletes nothing, failing with
 * `FolderNotOwned`, unless the folder's owner marker names this database
 * on the cluster and timeline it runs on.
 */
export const s3BucketOwnedBy = (settings: S3Settings) =>
  Bucket.toLayer(
    Effect.gen(function* () {
      const services = yield* Effect.context<S3Services>();
      const ownership = yield* Ownership;

      // Runs a delete only while the folder is this database's.
      const owned = <A>(call: Effect.Effect<A>) =>
        Effect.flatMap(ownership.check, (verdict) =>
          verdict._tag === "Owned"
            ? call
            : Effect.fail(FolderNotOwned.make({ reason: verdict.reason })),
        );
      const Bucket = settings.bucket;
      const at = (key: string) => `${settings.prefix}${key}`;
      const run = <A, E, R>(call: Effect.Effect<A, E, R>, op: MediaS3Op = "inspect") =>
        Effect.gen(function* () {
          const started = yield* Clock.currentTimeMillis;
          return yield* call.pipe(
            Effect.provide(services),
            Effect.tap(() =>
              Effect.flatMap(Clock.currentTimeMillis, (ended) =>
                recordMediaS3(op, "ok", Math.max(0, ended - started)),
              ),
            ),
            Effect.tapCause(() =>
              Effect.flatMap(Clock.currentTimeMillis, (ended) =>
                recordMediaS3(op, "error", Math.max(0, ended - started)),
              ),
            ),
            Effect.orDie,
          );
        });
      return {
        open: ({ key, contentType }) =>
          run(
            S3.createMultipartUpload({ Bucket, Key: at(key), ContentType: contentType }),
            "open",
          ).pipe(
            Effect.flatMap(({ UploadId }) =>
              UploadId === undefined
                ? Effect.die(new Error("The store opened no upload"))
                : Effect.succeed({ uploadId: UploadId }),
            ),
          ),
        inspect: ({ key, byteSize, parts }) =>
          Effect.gen(function* () {
            if (parts !== null) {
              // Join the parts once every planned one arrived with its planned size.
              const planned = Math.ceil(byteSize / parts.partSize);
              const listed = yield* run(
                S3.listParts({ Bucket, Key: at(key), UploadId: parts.uploadId }).pipe(
                  Effect.map((page) => page.Parts ?? []),
                  Effect.catchTag("NoSuchUpload", () => Effect.succeed([])),
                ),
              );
              const complete =
                listed.length === planned &&
                listed.every(
                  (part, index) =>
                    part.PartNumber === index + 1 &&
                    part.Size ===
                      (index + 1 === planned
                        ? byteSize - parts.partSize * (planned - 1)
                        : parts.partSize),
                );
              if (complete) {
                yield* run(
                  S3.completeMultipartUpload({
                    Bucket,
                    Key: at(key),
                    UploadId: parts.uploadId,
                    MultipartUpload: {
                      Parts: listed.map((part) => ({
                        PartNumber: part.PartNumber,
                        ETag: part.ETag,
                      })),
                    },
                  }).pipe(Effect.catchTag("NoSuchUpload", () => Effect.void)),
                );
              }
            }
            return yield* run(
              S3.headObject({ Bucket, Key: at(key) }).pipe(
                Effect.map((head) => ({
                  _tag: "Found" as const,
                  byteSize: head.ContentLength ?? 0,
                  contentType: head.ContentType ?? "",
                })),
                Effect.catchTag("NotFound", () => Effect.succeed({ _tag: "Missing" as const })),
              ),
            );
          }),
        remove: ({ key }) =>
          run(S3.deleteObject({ Bucket, Key: at(key) }), "remove").pipe(Effect.asVoid, owned),
        abort: ({ key, uploadId }) =>
          run(
            S3.abortMultipartUpload({ Bucket, Key: at(key), UploadId: uploadId }).pipe(
              Effect.catchTag(["NoSuchUpload", "NotFound"], () => Effect.void),
            ),
            "abort",
          ).pipe(Effect.asVoid, owned),
        empty: ({ workspaceId }) =>
          Effect.gen(function* () {
            for (;;) {
              const page = yield* run(
                S3.listObjectsV2({ Bucket, Prefix: at(`media/${workspaceId}/`), MaxKeys: batch }),
                "empty",
              );
              const keys = (page.Contents ?? []).flatMap((object) =>
                object.Key === undefined ? [] : [{ Key: object.Key }],
              );
              if (keys.length === 0) return;
              yield* run(
                S3.deleteObjects({ Bucket, Delete: { Objects: keys, Quiet: true } }),
                "empty",
              ).pipe(owned);
            }
          }),
      };
    }),
  ).pipe(Layer.provide(clientOf(settings)));

/**
 * Where this database keeps its claim on the folder: the index's Postgres
 * (`INDEX_DATABASE_URL`, else `CLUSTER_DATABASE_URL`), or memory on a
 * server that has none, as a database that lives as long as the process
 * (so after a restart it finds the marker `foreign`, and deletes nothing).
 */
export const FolderRecordFromConfig = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.option(
      Config.Redacted("INDEX_DATABASE_URL").pipe(
        Config.orElse(() => Config.Redacted("CLUSTER_DATABASE_URL")),
      ),
    );

    return Option.match(url, {
      onNone: () => memoryFolderRecord().layer,
      onSome: (found) => found.pipe(Effect.succeed, postgresFolderRecord),
    });
  }),
);

/** Whether the bucket's folder is this database's, from the marker in the bucket and the record in the database. */
export const s3Ownership = (settings: S3Settings) =>
  OwnershipLive.pipe(
    Layer.provide(Layer.mergeAll(s3MarkerStore(settings), FolderRecordFromConfig)),
  );

/** The bucket, its ownership read from the settings: what the server runs. */
export const s3Bucket = (settings: S3Settings) =>
  s3BucketOwnedBy(settings).pipe(Layer.provide(s3Ownership(settings)), Layer.orDie);

const secondsUntil = (expiresAt: DateTime.Utc, now: DateTime.Utc) =>
  Math.max(1, Math.floor((DateTime.toEpochMillis(expiresAt) - DateTime.toEpochMillis(now)) / 1000));

/**
 * The media model's `Signer` over the same store: a single PUT signs the
 * content type, the exact length and `if-none-match: *`; a part's PUT its
 * exact length; a GET nothing more. Signing calls nothing.
 */
export const s3Signer = (settings: S3Settings) =>
  Layer.effect(
    Signer,
    Effect.gen(function* () {
      const services = yield* Effect.context<S3Services>();

      const Bucket = settings.bucket;
      const at = (key: string) => `${settings.prefix}${key}`;
      const sign = <I, O, E, R>(
        operation: Parameters<typeof presignRequest<I, O, E, R>>[0],
        input: Parameters<typeof presignRequest<I, O, E, R>>[1],
        method: "PUT" | "GET",
        expiresAt: DateTime.Utc,
      ) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const signed = yield* presignRequest(operation, input, {
            expiresIn: secondsUntil(expiresAt, now),
          });

          return { method, url: signed.url, headers: signed.headers, expiresAt };
        }).pipe(Effect.provide(services), Effect.orDie);
      return Signer.of({
        upload: ({ key, contentType, byteSize, expiresAt }) =>
          sign(
            S3.putObject,
            {
              Bucket,
              Key: at(key),
              ContentType: contentType,
              ContentLength: byteSize,
              IfNoneMatch: "*",
            },
            "PUT",
            expiresAt,
          ),
        part: ({ key, uploadId, partNumber, byteSize, expiresAt }) =>
          sign(
            S3.uploadPart,
            {
              Bucket,
              Key: at(key),
              UploadId: uploadId,
              PartNumber: partNumber,
              ContentLength: byteSize,
            },
            "PUT",
            expiresAt,
          ),
        download: ({ key, expiresAt }) =>
          sign(S3.getObject, { Bucket, Key: at(key) }, "GET", expiresAt),
      });
    }),
  ).pipe(Layer.provide(clientOf({ ...settings, endpoint: settings.publicEndpoint })));
