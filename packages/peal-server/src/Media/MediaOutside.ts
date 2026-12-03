import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FileProbeFromConfig } from "./FileProbe.ts";
import { LocalSigner } from "./LocalSigner.ts";
import { MemoryBucket, MemoryFilesLive } from "./MemoryBucket.ts";
import { type S3Settings, s3Bucket, s3Signer } from "./S3Bucket.ts";
import { MemoryStoredFiles, s3StoredFiles } from "./StoredFiles.ts";

/**
 * What the media model reaches outside the server: its bucket, its signer
 * and its probe. In memory (the test route takes the bytes) without `s3`;
 * on an S3-compatible bucket with it, its deletes guarded by the folder's
 * owner marker. The probe is the real one either way (`FileProbe.ts`),
 * reading the bucket's files; `MemoryFiles` is always there, for the test
 * routes.
 */
export const mediaOutside = (s3: Option.Option<S3Settings>) =>
  Option.match(s3, {
    onNone: () =>
      Layer.mergeAll(
        MemoryBucket,
        LocalSigner,
        FileProbeFromConfig.pipe(Layer.provideMerge(MemoryStoredFiles)),
      ).pipe(Layer.provideMerge(MemoryFilesLive), Layer.orDie),
    onSome: (settings) =>
      Layer.mergeAll(
        s3Bucket(settings),
        s3Signer(settings),
        FileProbeFromConfig.pipe(Layer.provideMerge(s3StoredFiles(settings))),
      ).pipe(Layer.provideMerge(MemoryFilesLive), Layer.orDie),
  });
