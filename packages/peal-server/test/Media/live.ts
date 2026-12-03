import * as S3 from "@distilled.cloud/s3";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { clientOf, type S3Settings } from "../../src/Media/S3Bucket.ts";

/**
 * The bucket a live run reaches, from `PEAL_TEST_S3_*`, or none: the live
 * suites skip then. Each test file keeps to a prefix of its own, a
 * random folder under `PEAL_TEST_S3_PREFIX` (else `tests/`), and leaves it
 * empty.
 * For the development stack's SeaweedFS: `PEAL_TEST_S3_ENDPOINT=http://127.0.0.1:18333`,
 * the key `peal`. For a real bucket, the values come straight from where
 * they are kept into the command's environment, never into a file here.
 */
export const liveSettings: Option.Option<S3Settings> = (() => {
  const endpoint = process.env["PEAL_TEST_S3_ENDPOINT"];
  if (endpoint === undefined || endpoint === "") return Option.none();
  return Option.some({
    endpoint,
    publicEndpoint: endpoint,
    bucket: process.env["PEAL_TEST_S3_BUCKET"] ?? "peal-media",
    region: process.env["PEAL_TEST_S3_REGION"] ?? "us-east-1",
    accessKeyId: Redacted.make(process.env["PEAL_TEST_S3_ACCESS_KEY_ID"] ?? "peal"),
    secretAccessKey: Redacted.make(process.env["PEAL_TEST_S3_SECRET_ACCESS_KEY"] ?? ""),
    prefix: `${process.env["PEAL_TEST_S3_PREFIX"] ?? "tests/"}${Math.random().toString(36).slice(2, 10)}/`,
  });
})();

/** What the bucket holds under the run's prefix: its keys, and the multipart uploads still open. */
export const underPrefix = (settings: S3Settings) =>
  Effect.gen(function* () {
    const listed = yield* S3.listObjectsV2({
      Bucket: settings.bucket,
      Prefix: settings.prefix,
      MaxKeys: 1000,
    });
    const uploads = yield* S3.listMultipartUploads({
      Bucket: settings.bucket,
      Prefix: settings.prefix,
    });
    return {
      keys: (listed.Contents ?? []).flatMap((object) =>
        object.Key === undefined ? [] : [object.Key],
      ),
      uploads: (uploads.Uploads ?? []).flatMap((upload) =>
        upload.Key === undefined || upload.UploadId === undefined
          ? []
          : [{ key: upload.Key, uploadId: upload.UploadId }],
      ),
    };
  }).pipe(Effect.provide(clientOf(settings)), Effect.orDie);

/**
 * Deletes everything under the run's prefix, and nothing else: each key is
 * checked to start with it before it goes. Answers what is left (nothing,
 * once it worked).
 */
export const emptyPrefix = (settings: S3Settings) =>
  Effect.gen(function* () {
    if (!settings.prefix.startsWith("tests/") || settings.prefix.length < "tests/x/".length) {
      return yield* Effect.die(new Error("A live run's prefix is under tests/"));
    }
    for (let round = 0; round < 10; round++) {
      const found = yield* underPrefix(settings);
      if (found.keys.length === 0 && found.uploads.length === 0) break;
      for (const upload of found.uploads.filter((open) => open.key.startsWith(settings.prefix))) {
        yield* S3.abortMultipartUpload({
          Bucket: settings.bucket,
          Key: upload.key,
          UploadId: upload.uploadId,
        }).pipe(Effect.ignore);
      }
      const keys = found.keys.filter((key) => key.startsWith(settings.prefix));
      if (keys.length > 0) {
        yield* S3.deleteObjects({
          Bucket: settings.bucket,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        });
      }
    }
    return yield* underPrefix(settings);
  }).pipe(Effect.provide(Layer.mergeAll(clientOf(settings))), Effect.orDie);
