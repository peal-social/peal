import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { ImageAspectSchema } from "./assistant.ts";
import { Authentication } from "./authentication.ts";
import { CompositionAllowanceReached } from "./composition-allowance-reached.ts";
import { CompositionBusy } from "./composition-busy.ts";
import { CompositionNeedsPayment } from "./composition-needs-payment.ts";
import { CompositionUnavailable } from "./composition-unavailable.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { SlideshowNotFound } from "./slideshow-not-found.ts";
import { SlideshowRequestRejected } from "./slideshow-request-rejected.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/**
 * What a slide video holds: 2 to 10 images, a caption of at most 120
 * characters each, 2 to 10 seconds a slide (4 when neither the request nor
 * a voice-over says), 90 seconds in all, and how many a workspace may ask
 * for each UTC day. The server's values
 * (src/assistant/domain/slideshow-limits.ts) are the source.
 */
export const minSlides = 2;

export const maxSlides = 10;

export const maxSlideCaptionLength = 120;

export const minSecondsPerSlide = 2;

export const maxSecondsPerSlide = 10;

export const defaultSecondsPerSlide = 4;

export const maxSlideshowSeconds = 90;

export const slideshowsPerDay = 20;

/**
 * What an edit rendered whole may hold: every clip whose start and length
 * are numbers ends by 300 seconds, in at most 20 tracks and 200 clips in
 * all. The server's values (src/assistant/domain/slideshow-limits.ts) are
 * the source.
 */
export const maxEditSeconds = 300;

export const maxEditTracks = 20;

export const maxEditClips = 200;

/** The most slide videos a list answers. */
export const maxSlideshowsListed = 50;

export const SlideMotionSchema = Schema.Literals([
  "none",
  "zoomIn",
  "zoomOut",
  "slide",
]).annotate({
  description:
    "How a slide moves while it shows. `none`: still. `zoomIn`, `zoomOut`: a slow zoom. `slide`: a slow pan. New motions join the end of the list.",
  identifier: "SlideMotion",
});

export type SlideMotion = typeof SlideMotionSchema.Type;

export const SlideTransitionSchema = Schema.Literals(["none", "fade"]).annotate(
  {
    description:
      "How one slide gives way to the next. `none`: a cut. `fade`: a fade. New transitions join the end of the list.",
    identifier: "SlideTransition",
  }
);

export type SlideTransition = typeof SlideTransitionSchema.Type;

const UuidSchema = Schema.String.annotate({ format: "uuid" });

export const SlideSchema = Schema.Struct({
  caption: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(maxSlideCaptionLength))
  ).annotateKey({
    description: `A line shown over the bottom of the slide, white on a dark band, as plain text, ${String(maxSlideCaptionLength)} characters at most. Left out or blank, none.`,
  }),
  mediaId: UuidSchema.annotateKey({
    description:
      "The id of a ready JPEG or PNG image of the workspace's library, as `media.list` answers it.",
  }),
  motion: Schema.optionalKey(SlideMotionSchema).annotateKey({
    description: "How the slide moves. Left out, `none`.",
  }),
}).annotate({
  description:
    "One slide of a slide video: an image, with an optional caption and motion.",
  identifier: "Slide",
});

export type Slide = typeof SlideSchema.Type;

export const SlideshowRequestSchema = Schema.Struct({
  aspect: ImageAspectSchema.annotateKey({
    description: "The video's aspect.",
  }),
  secondsPerSlide: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({
        maximum: maxSecondsPerSlide,
        minimum: minSecondsPerSlide,
      })
    )
  ).annotateKey({
    description: `How long each slide shows, in whole seconds, from ${String(minSecondsPerSlide)} to ${String(maxSecondsPerSlide)}. Left out, the voice-over's length shared between the slides when there is one, else ${String(defaultSecondsPerSlide)}.`,
  }),
  slides: Schema.Array(SlideSchema)
    .check(Schema.isMinLength(minSlides), Schema.isMaxLength(maxSlides))
    .annotateKey({
      description: `The slides, in the order they show, ${String(minSlides)} to ${String(maxSlides)}.`,
    }),
  transition: Schema.optionalKey(SlideTransitionSchema).annotateKey({
    description: "How each slide gives way to the next. Left out, `fade`.",
  }),
  voiceoverMediaId: Schema.optionalKey(UuidSchema).annotateKey({
    description:
      "The id of a ready audio file of the workspace's library that plays from the first slide, cut at the last one's end. Left out, none.",
  }),
}).annotate({
  description: `A slide video to compose: ${String(minSlides)} to ${String(maxSlides)} images of the library, ${String(maxSlideshowSeconds)} seconds at most in all, optionally over a voice-over.`,
  identifier: "SlideshowRequest",
});

export type SlideshowRequest = typeof SlideshowRequestSchema.Type;

export const EditRenderRequestSchema = Schema.Struct({
  edit: Schema.JsonObject.annotateKey({
    description:
      "The edit, a JSON object in the composition service's Edit format (https://shotstack.io/docs/api/#tocs_edit). The server checks it against that service's schema and Peal's rules.",
  }),
}).annotate({
  description: "A whole edit to render into a video of the media library.",
  identifier: "EditRenderRequest",
});

export type EditRenderRequest = typeof EditRenderRequestSchema.Type;

export const SlideshowStatusSchema = Schema.Literals([
  "queued",
  "running",
  "succeeded",
  "failed",
]).annotate({
  description:
    "Where a slide video stands. `queued`: waiting its turn. `running`: the service is composing it. `succeeded`: it is a file of the media library (`mediaId`). `failed`: nothing was kept, and `reason` says why.",
  identifier: "SlideshowStatus",
});

export type SlideshowStatus = typeof SlideshowStatusSchema.Type;

/*
 * Why a slide video failed (the enum's description says it for the
 * document):
 *
 * - `unavailable`: no service is chosen for slide videos any more.
 * - `keyUnreadable`: the service's key can no longer be read.
 * - `settingsRefused`: the service refused the key or the account (401,
 *   402, 403, 404), as when it has no credits left.
 * - `addressRefused`: the service's address is not one Peal sends to.
 * - `redirected`: the service answered with a redirect, never followed.
 * - `unreachable`: the service could not be reached, or was busy (429,
 *   5xx).
 * - `refused`: the service refused this request, or failed to render it.
 * - `timedOut`: the video took longer than Peal waits.
 * - `unusableAnswer`: the service's answer held no video the library
 *   takes, or one too large.
 * - `mediaUnavailable`: an image or the voice-over was deleted, or could
 *   not be handed to the service.
 * - `storageFull`: the plan's media storage had no room for it.
 * - `notStored`: the media store failed to keep it.
 * - `interrupted`: the server stopped while it was composed; it is never
 *   asked for again, as the service may have rendered and billed it.
 *
 * New reasons join the end of the list.
 */
export const SlideshowFailureReasonSchema = Schema.Literals([
  "unavailable",
  "keyUnreadable",
  "settingsRefused",
  "addressRefused",
  "redirected",
  "unreachable",
  "refused",
  "timedOut",
  "unusableAnswer",
  "mediaUnavailable",
  "storageFull",
  "notStored",
  "interrupted",
]).annotate({
  description:
    "Why a slide video failed. `unavailable`: no service is chosen for slide videos any more. `keyUnreadable`: the service's key can no longer be read. `settingsRefused`: the service refused the key or the account, as when it has no credits left. `addressRefused`: the service's address is not one Peal sends to. `redirected`: the service answered with a redirect, which Peal never follows. `unreachable`: the service could not be reached, or was busy. `refused`: the service refused this request, or failed to render it. `timedOut`: the video took longer than Peal waits. `unusableAnswer`: the service's answer held no video the library takes, or one too large. `mediaUnavailable`: an image or the voice-over was deleted, or could not be handed to the service. `storageFull`: the plan's media storage had no room for it. `notStored`: the media store failed to keep it. `interrupted`: the server stopped while it was composed; it is never asked for again, as the service may have rendered and billed it. New reasons join the end of the list.",
  identifier: "SlideshowFailureReason",
});

export type SlideshowFailureReason = typeof SlideshowFailureReasonSchema.Type;

export const SlideshowSchema = Schema.Struct({
  aspect: ImageAspectSchema.annotateKey({
    description: "The video's aspect.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the job was created, in UTC (ISO 8601).",
  }),
  durationSeconds: Schema.Number.annotateKey({
    description:
      "How long the video lasts, in seconds: the slides' length in all, or, for an edit, the latest end of its clips.",
  }),
  finishedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When it ended, in UTC (ISO 8601). Null until it `succeeded` or `failed`.",
  }),
  id: UuidSchema.annotateKey({ description: "The job's id." }),
  imageMediaIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "The ids of the slides' images, in the order they show. For an edit, every library file it names, images or not.",
  }),
  mediaId: Schema.NullOr(UuidSchema).annotateKey({
    description:
      "The id of the video in the media library. Null until it `succeeded`.",
  }),
  reason: Schema.NullOr(SlideshowFailureReasonSchema).annotateKey({
    description: "Why it failed. Null unless it `failed`.",
  }),
  sandbox: Schema.Boolean.annotateKey({
    description:
      "Whether the service's sandbox composed it, which watermarks every video.",
  }),
  startedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the service was asked, in UTC (ISO 8601). Null while it is `queued`.",
  }),
  status: SlideshowStatusSchema.annotateKey({
    description: "Where the job stands.",
  }),
  voiceoverMediaId: Schema.NullOr(UuidSchema).annotateKey({
    description: "The id of the voice-over it plays. Null when it has none.",
  }),
}).annotate({
  description:
    "A slide video the workspace asked for, a job the composition service runs, and where it stands.",
  identifier: "Slideshow",
});

export type Slideshow = typeof SlideshowSchema.Type;

export const SlideshowsSchema = Schema.Struct({
  slideshows: Schema.Array(SlideshowSchema).annotateKey({
    description: `The jobs, newest first, ${String(maxSlideshowsListed)} at most.`,
  }),
}).annotate({
  description: "The slide video jobs the workspace asked for.",
  identifier: "Slideshows",
});

export type Slideshows = typeof SlideshowsSchema.Type;

/**
 * Slide videos composed for the workspace's media library from its own
 * images, captions and voice-over, by the service it chose for
 * `composition` (Shotstack), with its own key: a durable job each, which
 * a request starts and the workspace follows.
 */
export class SlideshowsApi extends HttpApiGroup.make("media.slideshows")
  .add(
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        CompositionUnavailable,
        CompositionNeedsPayment,
        SlideshowRequestRejected,
        CompositionBusy,
        CompositionAllowanceReached,
        PlanLimitReached,
      ],
      headers: workspaceHeaders,

      payload: SlideshowRequestSchema,
      success: SlideshowSchema.pipe(HttpApiSchema.status(202)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Asks the service the workspace chose for slide videos (\`PUT .../assistant/models/composition\`, Shotstack) to compose ${minSlides} to ${maxSlides} images of its library, in order, each with an optional caption and motion, optionally over a voice-over of its library, in the aspect asked, and answers 202 with the job, \`queued\`. Each slide lasts \`secondsPerSlide\`, or the voice-over's length shared between them, ${maxSlideshowSeconds} seconds at most in all. Follow it with \`GET .../media/slideshows/{id}\`; once \`succeeded\`, the video is a file of the media library (\`mediaId\`, MP4 at 1080p), marked \`aiGenerated\` when a file it is made of was, and the member who asked is told in the app. The service receives each file through a link that works for an hour, and renders with the workspace's own key, under its terms and at its prices: Peal bills nothing for it. Its sandbox, when the connection names it, is free and watermarks every video. On a server that bills, it needs a payment method on the workspace's billing account (CompositionNeedsPayment). One slide video at a time a workspace (CompositionBusy), ${slideshowsPerDay} a UTC day (CompositionAllowanceReached), whatever each ends with. The plan's media storage must have room for the largest video Peal keeps before anything is asked. A job is never asked again: a server that stops while it is composed fails it (\`interrupted\`). Neither the captions nor the video are logged, and the captions are kept only while the video is composed. Needs assistant:use and media:upload.`,
        externalDocs: docsLink("/guides/media", "Images and videos"),
        summary: "Compose a slide video into the media library",
      })
    ),
    HttpApiEndpoint.post("createFromEdit", "/edits", {
      error: [
        Forbidden,
        CompositionUnavailable,
        CompositionNeedsPayment,
        SlideshowRequestRejected,
        CompositionBusy,
        CompositionAllowanceReached,
        PlanLimitReached,
      ],
      headers: workspaceHeaders,

      payload: EditRenderRequestSchema,
      success: SlideshowSchema.pipe(HttpApiSchema.status(202)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Asks the service the workspace chose for slide videos (\`PUT .../assistant/models/composition\`, Shotstack) to render a whole [Shotstack Edit](https://shotstack.io/docs/api/#tocs_edit), as a video editor writes it, with the workspace's own Shotstack connection, and answers 202 with the job, \`queued\`, as a slide video's. A file of the workspace's library is named \`peal:media/<mediaId>\`: a ready file whose kind its asset takes (images for image assets, videos for video assets, audio for audio assets and the soundtrack, audio or video for captions, an image or a video for a luma matte); a font may also come from \`https://fonts.gstatic.com/\`; an asset Shotstack generates from a \`prompt\` needs no file; any other address is refused, and so are merge fields. Peal renders an MP4 (\`format\` \`mp4\` or none), at \`preview\`, \`mobile\`, \`sd\`, \`hd\` or \`1080\` (none: 1080p), in 16:9, 9:16 or 1:1 (none: 16:9, which gives the job's \`aspect\`), at 30 frames a second at most, without \`size\`, \`range\`, \`scaleTo\`, \`repeat\`, \`poster\` or \`thumbnail\`; it replaces the destinations, so Shotstack hosts no copy, turns the timeline's cache off and drops \`callback\` and \`disk\`. At most ${maxEditTracks} tracks and ${maxEditClips} clips, and every clip whose start and length are numbers ends by ${maxEditSeconds} seconds (\`durationSeconds\` is the latest such end). The job lists every library file the edit names in \`imageMediaIds\`, images or not. Follow it with \`GET .../media/slideshows/{id}\`; once \`succeeded\`, the video is a file of the media library. The service receives each file through a link that works for an hour and renders with the workspace's own key, under its terms and at its prices: Peal bills nothing for it. On a server that bills, it needs a payment method on the workspace's billing account (CompositionNeedsPayment). One job at a time a workspace (CompositionBusy) and ${slideshowsPerDay} a UTC day (CompositionAllowanceReached), shared with slide videos, whatever each ends with. The edit is never logged, and is kept only while the video is rendered. Needs assistant:use and media:upload.`,
        externalDocs: docsLink("/guides/media", "Images and videos"),
        summary: "Render a Shotstack Edit into the media library",
      })
    ),
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      query: {
        status: Schema.optionalKey(SlideshowStatusSchema).annotateKey({
          description: "Only the jobs in this status.",
        }),
      },
      success: SlideshowsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the slide videos the workspace asked for, newest first, ${maxSlideshowsListed} at most, only those with \`status\` when given. Needs assistant:use.`,
        externalDocs: docsLink("/guides/media", "Images and videos"),
        summary: "List slide video jobs",
      })
    ),
    HttpApiEndpoint.get("get", "/:slideshowId", {
      error: [Forbidden, SlideshowNotFound],
      headers: workspaceHeaders,
      params: {
        slideshowId: UuidSchema.annotate({
          description: "The job's id, as `media.slideshows.list` answers it.",
        }),
      },
      success: SlideshowSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Reads where a slide video stands: queued, running, succeeded with its file (`mediaId`), or failed with why (`reason`). Needs assistant:use.",
        externalDocs: docsLink("/guides/media", "Images and videos"),
        summary: "Get a slide video job",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/media/slideshows") {}
