import type * as Schema from "effect/Schema";
import type { Aspect } from "peal-domain-assistant/Generation/Brief";
import { slideSeconds } from "peal-domain-assistant/Generation/Brief";

/** A slide as it is sent: its image's link, its caption (empty for none) and how long it shows (null: the standard). */
export interface LinkedSlide {
  readonly imageUrl: string;
  readonly caption: string;
  readonly seconds: number | null;
}

// The frame's pixels at 1080p, which a caption's band is drawn in.
const frames: { readonly [A in Aspect]: { readonly width: number } } = {
  "16:9": { width: 1920 },
  "9:16": { width: 1080 },
  "1:1": { width: 1080 },
};

// A caption's band: high enough for two or three lines, in a size the phone a portrait video plays on reads.
const bands: { readonly [A in Aspect]: { readonly fontSize: number; readonly height: number } } = {
  "16:9": { fontSize: 52, height: 240 },
  "9:16": { fontSize: 60, height: 360 },
  "1:1": { fontSize: 52, height: 280 },
};

const captionMargin = 80;

// A slow zoom in, then out, in turn: a still slide reads as a photo, a moving one as a video.
const motions = ["zoomIn", "zoomOut"] as const;

// Milliseconds are as fine as a timeline takes.
const rounded = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/**
 * The composer's Edit of a slideshow, as its API's definition names each
 * field: the slides' images one after the other, each as long as it asks
 * (4 seconds unless it says), cropped to fill the frame, zooming in and out
 * in turn, fading in and out; above them each caption, in Roboto (a font
 * the composer has, so none is hosted), white on a dark translucent band
 * at the bottom; below them the voice-over from the start, cut at the last
 * slide's end. MP4 at 1080p and 25 frames a second. The composer keeps no
 * hosted copy (its own destination excluded) and caches none of the files
 * it fetches, so only its temporary output link holds the video, which
 * Peal downloads.
 */
export const slideTimelineOf = (
  aspect: Aspect,
  slides: ReadonlyArray<LinkedSlide>,
  voiceOverUrl: string | null,
): Schema.JsonObject => {
  const starts: Array<number> = [];
  let total = 0;
  for (const slide of slides) {
    starts.push(rounded(total));
    total += slide.seconds ?? slideSeconds.standard;
  }
  const lengthOf = (index: number) => rounded(slides[index]?.seconds ?? slideSeconds.standard);
  const band = bands[aspect];
  const fade = { in: "fade", out: "fade" };
  const images = slides.map((slide, index) => ({
    asset: { type: "image", src: slide.imageUrl },
    start: starts[index] ?? 0,
    length: lengthOf(index),
    fit: "crop",
    effect: motions[index % motions.length] ?? "zoomIn",
    transition: fade,
  }));
  const captions = slides.flatMap((slide, index) =>
    slide.caption.trim() === ""
      ? []
      : [
          {
            asset: {
              type: "rich-text",
              text: slide.caption.trim(),
              font: { family: "Roboto", size: band.fontSize, color: "#ffffff", weight: 600 },
              background: { color: "#000000", opacity: 0.6, borderRadius: 16 },
              padding: 24,
              align: { horizontal: "center", vertical: "middle" },
            },
            start: starts[index] ?? 0,
            length: lengthOf(index),
            position: "bottom",
            offset: { x: 0, y: 0.04 },
            width: frames[aspect].width - captionMargin * 2,
            height: band.height,
            transition: fade,
          },
        ],
  );
  const voiceOver =
    voiceOverUrl === null
      ? []
      : [
          {
            asset: { type: "audio", src: voiceOverUrl, effect: "fadeOut" },
            start: 0,
            length: rounded(total),
          },
        ];
  // The first track is drawn on top: the captions over the images.
  const tracks = [
    ...(captions.length === 0 ? [] : [{ clips: captions }]),
    { clips: images },
    ...(voiceOver.length === 0 ? [] : [{ clips: voiceOver }]),
  ];
  return {
    timeline: { background: "#000000", cache: false, tracks },
    output: {
      format: "mp4",
      resolution: "1080",
      aspectRatio: aspect,
      fps: 25,
      destinations: [{ provider: "shotstack", exclude: true }],
    },
  };
};
