import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { Use } from "../Provider/Catalogue.ts";
import { editProblemOf } from "./Edit.ts";

/** What a generation makes: a video from a prompt, or a slideshow from the workspace's own files. Persisted names. */
export const Kind = Schema.Literals(["video", "slideshow"]);
export type Kind = typeof Kind.Type;

/** The use a kind is chosen under. */
export const useOf = (kind: Kind): Use => (kind === "video" ? "video" : "composition");

export const Aspect = Schema.Literals(["16:9", "9:16", "1:1"]);
export type Aspect = typeof Aspect.Type;

/** A video from a prompt, optionally of a length and started from a ready image of the workspace. */
export const VideoBrief = Schema.TaggedStruct("Video", {
  prompt: Schema.String,
  aspect: Aspect,
  seconds: Schema.NullOr(Schema.Int),
  firstFrame: Schema.NullOr(MediaAssetId),
});
export type VideoBrief = typeof VideoBrief.Type;

/** One slide: a ready image of the workspace, a caption, and how long it shows (null: fitted). */
export const Slide = Schema.Struct({
  assetId: MediaAssetId,
  caption: Schema.String,
  seconds: Schema.NullOr(Schema.Int),
});

/**
 * A slideshow: slides, optionally over a voice-over of the workspace, or a
 * whole edit the web app's editor made (checked by the server against the
 * composer's own schema, every file it names one of the workspace's).
 */
export const SlideshowBrief = Schema.TaggedStruct("Slideshow", {
  aspect: Aspect,
  plan: Schema.Union([
    Schema.TaggedStruct("Slides", {
      slides: Schema.Array(Slide),
      voiceOver: Schema.NullOr(MediaAssetId),
    }),
    Schema.TaggedStruct("Edit", { edit: Schema.Unknown, assetIds: Schema.Array(MediaAssetId) }),
  ]),
});
export type SlideshowBrief = typeof SlideshowBrief.Type;

export const Brief = Schema.Union([VideoBrief, SlideshowBrief]);
export type Brief = typeof Brief.Type;

export const kindOf = (brief: Brief): Kind => (brief._tag === "Video" ? "video" : "slideshow");

/** What a brief keeps once its generation ended: nothing of the prompt, the captions or the edit. */
export const forgotten = (brief: Brief): Brief =>
  brief._tag === "Video"
    ? { ...brief, prompt: "" }
    : { ...brief, plan: { _tag: "Slides", slides: [], voiceOver: null } };

/** Why a brief is refused before anything is asked. Persisted names. */
export const BriefProblem = Schema.Literals([
  "prompt",
  "slides",
  "slideLength",
  "tooLong",
  // An edit's (`Edit.ts`).
  "editInvalid",
  "mediaNotSupported",
  "outputNotSupported",
  "editTooLarge",
  "editTooLong",
]);
export type BriefProblem = typeof BriefProblem.Type;

/** The longest prompt. */
export const maxPromptLength = 1000;
/** A slide shows 2 to 10 seconds, 4 unless asked; a slideshow lasts 90 seconds at most. */
export const slideSeconds = { min: 2, max: 10, standard: 4 } as const;
export const maxSlideshowSeconds = 90;
export const maxSlides = 30;

/** The brief's first problem, if it has one. */
export const problemOf = (brief: Brief): BriefProblem | undefined => {
  if (brief._tag === "Video") {
    const length = brief.prompt.trim().length;
    return length < 1 || length > maxPromptLength ? "prompt" : undefined;
  }
  if (brief.plan._tag === "Edit")
    return editProblemOf(brief.plan.edit, brief.plan.assetIds, brief.aspect);
  const slides = brief.plan.slides;
  if (slides.length === 0 || slides.length > maxSlides) return "slides";
  if (
    slides.some(
      ({ seconds }) =>
        seconds !== null && (seconds < slideSeconds.min || seconds > slideSeconds.max),
    )
  ) {
    return "slideLength";
  }
  const total = slides.reduce((sum, { seconds }) => sum + (seconds ?? slideSeconds.standard), 0);
  return total > maxSlideshowSeconds ? "tooLong" : undefined;
};

/** How many of each kind a workspace asks for a UTC day, whatever each ends with. */
export const perDay = 20;

/** Past this, a generation still on its way ends interrupted: its provider's own limit is 15 or 20 minutes. */
export const staleAfter: { readonly [K in Kind]: Duration.Duration } = {
  video: Duration.minutes(30),
  slideshow: Duration.minutes(40),
};

/** Why a generation failed. Persisted names: add, never rename. */
export const FailureReason = Schema.Literals([
  "interrupted",
  "unavailable",
  "keyUnreadable",
  "settingsRefused",
  "refused",
  "unreachable",
  "timedOut",
  "redirected",
  "addressRefused",
  "unusableAnswer",
  "notStored",
  "storageFull",
  "mediaUnavailable",
  // A file an edit names is of a kind its place does not take.
  "mediaNotSupported",
]);
export type FailureReason = typeof FailureReason.Type;

/** How a generation ended: the file it made in the workspace's media, or why it failed. */
export const Ending = Schema.Union([
  Schema.TaggedStruct("Succeeded", { assetId: MediaAssetId }),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
]);
export type Ending = typeof Ending.Type;
