import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

// The limits of packages/peal-contract/src/post-text.ts, which every
// platform's own rules narrow.

/** The most a part's text may hold, in UTF-16 units, on any platform. */
export const maxTextLength = 65_536;

/** The most files a part may show. */
export const maxMedia = 20;

/** A post's first part and the 24 that may follow it (a thread, a first comment). */
export const maxParts = 25;

/** The longest a part may wait after the one before it went live: a day. */
export const maxDelaySeconds = 86_400;

/**
 * One part of a post: the post itself first, then each part that follows
 * it on the platform (the rest of a thread, a first comment), sent once the
 * part before it is live and `delaySeconds` have passed.
 */
export const Part = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(maxTextLength)),
  media: Schema.Array(MediaAssetId).check(Schema.isMaxLength(maxMedia)),
  delaySeconds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxDelaySeconds })),
});
export type Part = typeof Part.Type;

/**
 * What a post says, part by part. The workspace wrote it: it stays in the
 * post and its views, and never enters a saga's payload or a call to the
 * platforms' gate, which reads it from the `Outgoing` view by the post's id.
 */
export const Content = Schema.Struct({
  parts: Schema.Array(Part).check(Schema.isMinLength(1), Schema.isMaxLength(maxParts)),
});
export type Content = typeof Content.Type;

/** A part that says nothing: no text and no file. */
export const isEmpty = (part: Part): boolean => part.text.trim() === "" && part.media.length === 0;
