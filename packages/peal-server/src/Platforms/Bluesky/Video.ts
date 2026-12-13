import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { MediaRefused } from "../Refusal/MediaRefused.ts";

// A video goes to Bluesky's video service, not the PDS: under a service
// token the PDS signs (`com.atproto.server.getServiceAuth`, for
// `uploadBlob` on the PDS), the service takes the file
// (`app.bsky.video.uploadVideo?did=…&name=…`, the SDK's `uploadVideo`,
// streamed with its length), processes it and stores the result on the
// PDS as a blob, while Peal asks after the job (`getJobStatus`). Only then
// is the post made. Sending a video again is harmless: the service answers
// a file it processed before with 409 `already_exists` and that job (the
// SDK's `AlreadyExists`, rule 2: the steps before the post may be made
// again).

/** Bluesky's video: MP4, 100 MB at most (the service's limit since 2025), alone in its post. */
export const maxVideoBytes = 100_000_000;

/** How often, and how many times, the job is asked after before the call gives up, nothing posted. */
export const videoPoll = Duration.seconds(2);
export const videoPolls = 60;

/** A service token lasts half an hour, as Bluesky's guide advises: long enough for the upload. */
export const serviceTokenLifetime = Duration.minutes(30);

export const BlobRef = Schema.Struct({
  $type: Schema.Literal("blob"),
  ref: Schema.Struct({ $link: Schema.String }),
  mimeType: Schema.String,
  size: Schema.Finite,
});
export type BlobRef = typeof BlobRef.Type;

export const JobStatus = Schema.Struct({
  jobId: Schema.String,
  state: Schema.String,
  blob: Schema.optionalKey(BlobRef),
  failureCode: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});
export type JobStatus = typeof JobStatus.Type;

/** What a job came to: its blob, still at work, or failed, with the service's code. */
export const jobOutcome = (
  status: JobStatus,
):
  | { readonly _tag: "Ready"; readonly blob: BlobRef }
  | { readonly _tag: "Working" }
  | MediaRefused => {
  if (status.blob !== undefined) return { _tag: "Ready", blob: status.blob };
  if (status.state === "JOB_STATE_FAILED") {
    return MediaRefused.make({ code: status.failureCode ?? "processingFailed" });
  }
  return { _tag: "Working" };
};
