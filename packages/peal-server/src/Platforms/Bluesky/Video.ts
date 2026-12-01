import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { bodyAs, outage } from "../Exchange.ts";
import type { PlatformAnswer, PlatformHttp, Upload } from "../PlatformHttp.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import type { RateLimited } from "../Refusal/RateLimited.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// A video goes to Bluesky's video service, not the PDS: under a service
// token the PDS signs (`com.atproto.server.getServiceAuth`, for
// `uploadBlob` on the PDS), the service takes the file
// (`app.bsky.video.uploadVideo?did=…&name=…`), processes it and stores
// the result on the PDS as a blob, while Peal asks after the job
// (`getJobStatus`). Only then is the post made. Sending a video again is
// harmless: the service answers a file it processed before with 409 and
// the blob it made then (rule 2: the steps before the post may be made
// again). The upload is written here over `PlatformHttp`: the SDK's
// `uploadVideo` carries neither `did` nor `name` and goes to the PDS.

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
  size: Schema.Number,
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

// The lexicon wraps the status in `jobStatus`; the service has answered uploads with it bare.
const JobAnswer = Schema.Union([Schema.Struct({ jobStatus: JobStatus }), JobStatus]);
const ErrorName = Schema.Struct({ error: Schema.String });

/** What a job came to: its blob, still at work, or failed, with the service's code. */
export const jobOutcome = (status: JobStatus): { readonly _tag: "Ready"; readonly blob: BlobRef } | { readonly _tag: "Working" } | MediaRefused =>
  status.blob !== undefined
    ? { _tag: "Ready", blob: status.blob }
    : status.state === "JOB_STATE_FAILED"
      ? new MediaRefused({ code: status.failureCode ?? "processingFailed" })
      : { _tag: "Working" };

/** Sends the file to the service under the PDS's token: the job it started, or found already made. */
export const sendVideo = (
  http: PlatformHttp["Service"],
  request: {
    readonly videoService: URL;
    readonly did: string;
    readonly name: string;
    readonly token: string;
    /** The file, streamed: never the whole video in memory. */
    readonly upload: Upload<MediaRefused | Unavailable>;
  },
): Effect.Effect<JobStatus, MediaRefused | RateLimited | Unavailable> =>
  Effect.gen(function* () {
    const url = new URL("/xrpc/app.bsky.video.uploadVideo", request.videoService);
    url.search = new URLSearchParams({ did: request.did, name: request.name }).toString();
    const answer: PlatformAnswer = yield* http
      .send({
        url,
        method: "POST",
        headers: { authorization: `Bearer ${request.token}`, "content-type": "video/mp4", accept: "application/json" },
        body: null,
        stream: request.upload,
        timeout: Duration.minutes(10),
      })
      // Nothing uses the upload yet: no answer is the service being unavailable.
      .pipe(
        Effect.mapError((failed) =>
          failed._tag === "NoAnswer" ? new Unavailable({ code: failed.reason ?? "noAnswer" }) : failed,
        ),
      );
    if (answer.status === 200 || answer.status === 409) {
      const read = bodyAs(JobAnswer)(answer);
      if (Option.isNone(read)) return yield* new Unavailable({ code: "unreadableAnswer" });
      return "jobStatus" in read.value ? read.value.jobStatus : read.value;
    }
    const down = outage(answer, Date.now());
    if (down !== null) return yield* down;
    return yield* new MediaRefused({ code: Option.getOrElse(Option.map(bodyAs(ErrorName)(answer), ({ error }) => error), () => `http${answer.status}`) });
  });
