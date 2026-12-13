import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/**
 * The rules a whole edit (the web app editor's document, in the composer's
 * Edit format) is held to before it is composed: which files it names, the
 * output Peal renders, its size and its length. Pure: whether each file it
 * names is a ready file of the workspace, of a kind its place takes, is
 * the server's to check when it composes.
 *
 * Where an Edit names a file, as the composer's schema defines it:
 *
 * - `timeline.tracks[].clips[].asset.src` of the assets that fetch one:
 *   `video`, `image`, `audio`, `luma`, `caption`, `rich-caption` and
 *   `image-to-video` (an `svg` asset's `src` is its markup, not a file;
 *   `text`, `rich-text`, `title`, `html`, `html5`, `shape`,
 *   `text-to-image` and `text-to-speech` name none);
 * - `timeline.tracks[].clips[].asset.options` of `image`, `video` and
 *   `audio`, the generation options, which may name a first frame: every
 *   text in them is read;
 * - `timeline.soundtrack.src`;
 * - `timeline.fonts[].src`.
 *
 * Nothing else names a file: `output.destinations` is replaced when it is
 * sent, `merge` (whose placeholders could name any address anywhere) is
 * refused, and so are `output.poster` and `output.thumbnail`.
 */

/** How an edit names a file of the workspace's library. */
export const mediaReferencePrefix = "peal:media/";

/** The one address a font may come from: Google's font files. */
export const googleFontsPrefix = "https://fonts.gstatic.com/";

/** What an edit may hold: every clip whose start and length are numbers ends by 300 seconds, in 20 tracks and 200 clips. */
export const maxEditSeconds = 300;
export const maxEditTracks = 20;
export const maxEditClips = 200;

/** The most frames a second Peal renders. */
export const maxEditFps = 30;

/** Why an edit is refused. Persisted names: add, never rename. */
export type EditProblem =
  | "editInvalid"
  | "mediaNotSupported"
  | "outputNotSupported"
  | "editTooLarge"
  | "editTooLong";

/** A media library file's kind, as an edit reads it. */
export type EditMediaKind = "audio" | "document" | "image" | "video";

/** A file of the library an edit names, and the kinds its place takes. */
export interface EditFile {
  /** What follows `peal:media/`, unchecked. */
  readonly assetId: string;
  readonly kinds: ReadonlySet<EditMediaKind>;
}

/** Where in an edit a file is named. */
type SourcePlace =
  | { readonly _tag: "asset"; readonly assetType: string }
  | { readonly _tag: "font" }
  | { readonly _tag: "option" }
  | { readonly _tag: "soundtrack" };

type SourceMap = (src: string, place: SourcePlace) => string;

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject);
const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Json));
const decodeString = Schema.decodeUnknownOption(Schema.String);
const decodeNumber = Schema.decodeUnknownOption(Schema.Finite);

/** The value as a JSON object, when it is one. */
export const jsonObjectOf = <T>(value: T): Schema.JsonObject | undefined =>
  Option.getOrUndefined(decodeObject(value));

const objectAt = (value: Schema.JsonObject, key: string) => jsonObjectOf(value[key]);
const arrayAt = (value: Schema.JsonObject, key: string): ReadonlyArray<Schema.Json> | undefined =>
  Option.getOrUndefined(decodeArray(value[key]));
const stringAt = (value: Schema.JsonObject, key: string): string | undefined =>
  Option.getOrUndefined(decodeString(value[key]));

const kinds = (...each: ReadonlyArray<EditMediaKind>): ReadonlySet<EditMediaKind> => new Set(each);

// The assets whose `src` is a file, and the kinds of the library each takes: captions are transcribed from a voice or a video.
const fileAssets: ReadonlyMap<string, ReadonlySet<EditMediaKind>> = new Map([
  ["audio", kinds("audio")],
  ["caption", kinds("audio", "video")],
  ["image", kinds("image")],
  ["image-to-video", kinds("image")],
  ["luma", kinds("image", "video")],
  ["rich-caption", kinds("audio", "video")],
  ["video", kinds("video")],
]);

// The assets the composer may generate, whose options may name a frame.
const generatedAssets: ReadonlySet<string> = new Set(["audio", "image", "video"]);

// The assets whose `src` may name another clip of the timeline instead.
const aliasedAssets: ReadonlySet<string> = new Set(["caption", "rich-caption"]);
const aliasPattern = /^alias:\/\/[A-Za-z0-9_-]+$/u;

// Any text that reads as an address: a scheme, or a host without one.
const addressPattern = /^[A-Za-z][A-Za-z0-9+.-]*:|^\/\//u;

const mapStrings = (value: Schema.Json, map: (text: string) => string): Schema.Json => {
  const text = decodeString(value);
  if (Option.isSome(text)) return map(text.value);
  const array = decodeArray(value);
  if (Option.isSome(array)) return array.value.map((each): Schema.Json => mapStrings(each, map));
  const object = decodeObject(value);
  return Option.isSome(object) ? Record.map(object.value, (each) => mapStrings(each, map)) : value;
};

/** The object with each value given set, the others kept. */
export const withValues = (
  object: Schema.JsonObject,
  values: Readonly<globalThis.Record<string, Schema.Json | undefined>>,
): Schema.JsonObject =>
  Object.fromEntries([
    ...Object.entries(object),
    ...Object.entries(values).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value] as const],
    ),
  ]);

const mapAsset = (asset: Schema.JsonObject, map: SourceMap): Schema.JsonObject => {
  const assetType = stringAt(asset, "type") ?? "";
  const src = stringAt(asset, "src");
  const options = asset["options"];
  // Its source first, then its options: the order files are listed in.
  const mappedSrc =
    src !== undefined && fileAssets.has(assetType)
      ? map(src, { _tag: "asset", assetType })
      : undefined;
  const mappedOptions =
    options !== undefined && generatedAssets.has(assetType)
      ? mapStrings(options, (text) => map(text, { _tag: "option" }))
      : undefined;
  return withValues(asset, { src: mappedSrc, options: mappedOptions });
};

const mapClip = (clip: Schema.Json, map: SourceMap): Schema.Json => {
  const object = jsonObjectOf(clip);
  const asset = object === undefined ? undefined : objectAt(object, "asset");
  return object === undefined || asset === undefined
    ? clip
    : withValues(object, { asset: mapAsset(asset, map) });
};

const mapTrack = (track: Schema.Json, map: SourceMap): Schema.Json => {
  const object = jsonObjectOf(track);
  const clips = object === undefined ? undefined : arrayAt(object, "clips");
  return object === undefined || clips === undefined
    ? track
    : withValues(object, { clips: clips.map((clip) => mapClip(clip, map)) });
};

const mapSrc = (value: Schema.Json, map: (src: string) => string): Schema.Json => {
  const object = jsonObjectOf(value);
  const src = object === undefined ? undefined : stringAt(object, "src");
  return object === undefined || src === undefined ? value : withValues(object, { src: map(src) });
};

/** The edit with every file it names passed through `map`, in order: the tracks' clips, the soundtrack, the fonts. */
const mapEditSources = (edit: Schema.JsonObject, map: SourceMap): Schema.JsonObject => {
  const timeline = objectAt(edit, "timeline");
  if (timeline === undefined) return edit;
  const tracks = arrayAt(timeline, "tracks");
  const soundtrack = timeline["soundtrack"];
  const fonts = arrayAt(timeline, "fonts");
  return withValues(edit, {
    timeline: withValues(timeline, {
      tracks: tracks?.map((track) => mapTrack(track, map)),
      soundtrack:
        soundtrack === undefined
          ? undefined
          : mapSrc(soundtrack, (src) => map(src, { _tag: "soundtrack" })),
      fonts: fonts?.map((font) => mapSrc(font, (src) => map(src, { _tag: "font" }))),
    }),
  });
};

/**
 * What a text at a place of an edit is: a file of the library, nothing Peal
 * checks (`null`: another clip's alias, a Google font, a word of a
 * generation's options), or refused: any other address is `editInvalid`,
 * and a library file where none is taken (a font) `mediaNotSupported`.
 */
const sourceOf = (src: string, place: SourcePlace): EditFile | null | EditProblem => {
  const named = src.startsWith(mediaReferencePrefix)
    ? src.slice(mediaReferencePrefix.length)
    : null;
  return Match.value(place).pipe(
    Match.withReturnType<EditFile | null | EditProblem>(),
    Match.tagsExhaustive({
      font: () => {
        if (named !== null) return "mediaNotSupported";
        return src.startsWith(googleFontsPrefix) ? null : "editInvalid";
      },
      option: () => {
        if (named !== null) return { assetId: named, kinds: kinds("image", "video") };
        return addressPattern.test(src.trim()) ? "editInvalid" : null;
      },
      soundtrack: () =>
        named === null ? "editInvalid" : { assetId: named, kinds: kinds("audio") },
      asset: ({ assetType }) => {
        if (named !== null) return { assetId: named, kinds: fileAssets.get(assetType) ?? kinds() };
        return aliasedAssets.has(assetType) && aliasPattern.test(src) ? null : "editInvalid";
      },
    }),
  );
};

/**
 * Every file of the library an edit names, in order, each with the kinds
 * its place takes (a file named twice is listed twice); or the first
 * problem: any other address, merged fields, a library file as a font.
 */
export const editFilesOf = (edit: Schema.JsonObject): ReadonlyArray<EditFile> | EditProblem => {
  if ((arrayAt(edit, "merge")?.length ?? 0) > 0) return "editInvalid";
  const files: Array<EditFile> = [];
  let problem: EditProblem | undefined;
  mapEditSources(edit, (src, place) => {
    if (problem === undefined) {
      const found = sourceOf(src, place);
      if (Predicate.isString(found)) problem = found;
      else if (found !== null) files.push(found);
    }
    return src;
  });
  return problem ?? files;
};

/** The library files an edit names, once each, in order. */
export const editAssetIdsOf = (edit: Schema.JsonObject): ReadonlyArray<string> => {
  const ids = new Set<string>();
  mapEditSources(edit, (src) => {
    if (src.startsWith(mediaReferencePrefix)) ids.add(src.slice(mediaReferencePrefix.length));
    return src;
  });
  return [...ids];
};

// The assets the composer makes itself, whatever they hold.
const madeAssets: ReadonlySet<string> = new Set([
  "image-to-video",
  "text-to-image",
  "text-to-speech",
]);

/** Whether an edit has the composer generate something: an asset of a kind it makes, or one with a prompt. */
export const editGenerates = (edit: Schema.JsonObject): boolean =>
  (arrayAt(objectAt(edit, "timeline") ?? {}, "tracks") ?? [])
    .flatMap((track) => arrayAt(jsonObjectOf(track) ?? {}, "clips") ?? [])
    .some((clip) => {
      const asset = objectAt(jsonObjectOf(clip) ?? {}, "asset") ?? {};
      return (
        madeAssets.has(stringAt(asset, "type") ?? "") || stringAt(asset, "prompt") !== undefined
      );
    });

/** The edit with each library file it names swapped for its link; a file without a link is left as it is named. */
export const editWithLinks = (
  edit: Schema.JsonObject,
  links: ReadonlyMap<string, string>,
): Schema.JsonObject =>
  mapEditSources(edit, (src) =>
    src.startsWith(mediaReferencePrefix)
      ? (links.get(src.slice(mediaReferencePrefix.length)) ?? src)
      : src,
  );

/** The edit with the output Peal renders where it says none: MP4, at 1080p, 16:9. */
export const withOutputDefaults = (edit: Schema.JsonObject): Schema.JsonObject => {
  const given = edit["output"] === undefined ? {} : jsonObjectOf(edit["output"]);
  if (given === undefined) return edit;
  return withValues(edit, {
    output: withValues(
      // A size stands for a resolution.
      withValues(
        { aspectRatio: "16:9", format: "mp4" },
        { resolution: given["size"] === undefined ? "1080" : undefined },
      ),
      given,
    ),
  });
};

/**
 * What Peal sends the composer for an edit, its files already links: the
 * edit with what Peal decides of its output forced. MP4; no hosted copy
 * at the composer (its own destination excluded, every other one
 * replaced); its files not cached; no `callback`, which would send the
 * render's news to an address the edit names, and no `disk`.
 */
export const editRenderOf = (edit: Schema.JsonObject): Schema.JsonObject => {
  const output = objectAt(edit, "output") ?? {};
  const timeline = objectAt(edit, "timeline") ?? {};
  const kept = Record.filter(edit, (_, key) => key !== "callback" && key !== "disk");
  return withValues(kept, {
    output: withValues(output, {
      destinations: [{ provider: "shotstack", exclude: true }],
      format: "mp4",
    }),
    timeline: withValues(timeline, { cache: false }),
  });
};

const aspects: ReadonlySet<string> = new Set(["16:9", "1:1", "9:16"]);
const resolutions: ReadonlySet<string> = new Set(["preview", "mobile", "sd", "hd", "1080"]);
// An output that renders something else than one video of the timeline.
const refusedOutputKeys = ["size", "range", "scaleTo", "repeat", "poster", "thumbnail"] as const;

// Milliseconds are as fine as a timeline takes.
const toMillis = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/** What an edit Peal renders comes to: its aspect and its length as far as numbers say. */
export interface EditVideo {
  readonly aspect: "16:9" | "1:1" | "9:16";
  readonly durationSeconds: number;
}

/**
 * The output, size and length rules, in that order: an MP4 at `preview`,
 * `mobile`, `sd`, `hd` or `1080`, in 16:9, 9:16 or 1:1, without `size`,
 * `range`, `scaleTo`, `repeat`, `poster` or `thumbnail`, at 30 frames a
 * second at most (`outputNotSupported`); 20 tracks and 200 clips at most
 * (`editTooLarge`); every clip whose start and length are numbers ending
 * by 300 seconds (`editTooLong`). A clip that starts or lasts `auto`,
 * `end` or as another clip is bounded by the composer's own render.
 */
export const editVideoOf = (edit: Schema.JsonObject): EditVideo | EditProblem => {
  const output = objectAt(edit, "output") ?? {};
  const aspect = stringAt(output, "aspectRatio") ?? "16:9";
  const fps = Option.getOrUndefined(decodeNumber(output["fps"]));
  const supported =
    (stringAt(output, "format") ?? "mp4") === "mp4" &&
    resolutions.has(stringAt(output, "resolution") ?? "1080") &&
    aspects.has(aspect) &&
    refusedOutputKeys.every((key) => output[key] === undefined) &&
    (output["fps"] === undefined || (fps !== undefined && fps <= maxEditFps));
  if (!supported) return "outputNotSupported";
  const tracks = (arrayAt(objectAt(edit, "timeline") ?? {}, "tracks") ?? []).map(
    (track) => arrayAt(jsonObjectOf(track) ?? {}, "clips") ?? [],
  );
  if (
    tracks.length > maxEditTracks ||
    tracks.reduce((total, track) => total + track.length, 0) > maxEditClips
  ) {
    return "editTooLarge";
  }
  let end = 0;
  for (const clip of tracks.flat()) {
    const object = jsonObjectOf(clip) ?? {};
    const start = Option.getOrUndefined(decodeNumber(object["start"]));
    const length = Option.getOrUndefined(decodeNumber(object["length"]));
    if (start !== undefined && length !== undefined) {
      const clipEnd = toMillis(start + length);
      if (clipEnd > maxEditSeconds) return "editTooLong";
      end = Math.max(end, clipEnd);
    }
  }
  return { aspect: aspect as EditVideo["aspect"], durationSeconds: end };
};

/** The aspect an edit renders in, 16:9 where its output names none Peal renders. */
export const editAspectOf = (edit: Schema.JsonObject): EditVideo["aspect"] => {
  const video = editVideoOf(edit);
  return Predicate.isString(video) ? "16:9" : video.aspect;
};

/**
 * An edit's first problem, as a slideshow's brief: not a JSON object, a
 * file named another way, an output Peal does not render, too large or too
 * long; and the files the brief lists must be the ones it names, in order,
 * and its aspect the edit's.
 */
export const editProblemOf = <T>(
  edit: T,
  assetIds: ReadonlyArray<string>,
  aspect: string,
): EditProblem | "slides" | undefined => {
  const object = jsonObjectOf(edit);
  if (object === undefined) return "editInvalid";
  const withDefaults = withOutputDefaults(object);
  const files = editFilesOf(withDefaults);
  if (Predicate.isString(files)) return files;
  const video = editVideoOf(withDefaults);
  if (Predicate.isString(video)) return video;
  if (video.aspect !== aspect) return "outputNotSupported";
  const named = editAssetIdsOf(withDefaults);
  if (named.length === 0) return "slides";
  return named.length === assetIds.length && named.every((id, index) => assetIds[index] === id)
    ? undefined
    : "editInvalid";
};
