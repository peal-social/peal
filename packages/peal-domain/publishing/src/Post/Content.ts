import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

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

/** The most alt text a file keeps, far above what platforms show. */
export const maxAltTextLength = 5000;

/** The text that describes a file to people who cannot see it. */
export const AltText = Schema.Struct({
  assetId: MediaAssetId,
  text: Schema.String.check(Schema.isMaxLength(maxAltTextLength)),
});
export type AltText = typeof AltText.Type;

/**
 * What a part has instead on one of its accounts: its own text there, and
 * its own files when `media` is given.
 */
export const Override = Schema.Struct({
  socialAccountId: SocialAccountId,
  text: Schema.String.check(Schema.isMaxLength(maxTextLength)),
  media: Schema.optionalKey(Schema.Array(MediaAssetId).check(Schema.isMaxLength(maxMedia))),
});
export type Override = typeof Override.Type;

/**
 * One part of a post: the post itself first, then each part that follows
 * it on the platform (the rest of a thread, a first comment), sent once the
 * part before it is live and `delaySeconds` have passed. `overrides` give
 * some social accounts a text, and files, of their own; `altTexts` describe its
 * files, an override's too.
 */
export const Part = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(maxTextLength)),
  media: Schema.Array(MediaAssetId).check(Schema.isMaxLength(maxMedia)),
  delaySeconds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxDelaySeconds })),
  overrides: Schema.optionalKey(Schema.Array(Override).check(Schema.isMaxLength(50))),
  altTexts: Schema.optionalKey(Schema.Array(AltText).check(Schema.isMaxLength(maxMedia * 2))),
});
export type Part = typeof Part.Type;

/** The most choices a poll keeps: no platform Peal sends one to takes more. */
export const maxPollChoices = 4;

/** The longest a choice is kept, in UTF-16 units; each platform's own limit is checked at scheduling. */
export const maxPollChoiceLength = 200;

/** The longest a poll is kept open, in minutes: the longest any platform takes (Mastodon's default). */
export const maxPollDurationMinutes = 43_829;

/**
 * A poll the post asks its readers with its first part, whose text is the
 * question, on the platforms that take one. A draft's may be unfinished:
 * scheduling checks it against each platform.
 */
export const Poll = Schema.Struct({
  choices: Schema.Array(Schema.String.check(Schema.isMaxLength(maxPollChoiceLength))).check(
    Schema.isMaxLength(maxPollChoices),
  ),
  durationMinutes: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: maxPollDurationMinutes }),
  ),
  multipleChoice: Schema.Boolean,
});
export type Poll = typeof Poll.Type;

/**
 * What a post says, part by part, and the poll it asks. The workspace wrote
 * it: it stays in the post and its views, and never enters a saga's payload
 * or a call to the platforms' gate, which reads it from the `Outgoing` view
 * by the post's id.
 */
export const Content = Schema.Struct({
  parts: Schema.Array(Part).check(Schema.isMinLength(1), Schema.isMaxLength(maxParts)),
  poll: Schema.optionalKey(Poll),
});
export type Content = typeof Content.Type;

/** A part that says nothing: no text and no file. */
export const isEmpty = (part: Part): boolean => part.text.trim() === "" && part.media.length === 0;

/** One part as it goes out on a social account: its override's text and files there, or its own. */
export interface Sent {
  readonly index: number;
  readonly text: string;
  readonly media: ReadonlyArray<MediaAssetId>;
  readonly altTexts: ReadonlyArray<AltText>;
}

/** The post's parts as they go out on a social account, in order. */
export const partsOn = (content: Content, socialAccountId: SocialAccountId): ReadonlyArray<Sent> =>
  content.parts.map((part, index) => {
    const override = (part.overrides ?? []).find(
      (each) => each.socialAccountId === socialAccountId,
    );
    return {
      index,
      text: override === undefined ? part.text : override.text,
      media: override?.media ?? part.media,
      altTexts: part.altTexts ?? [],
    };
  });

/** Every file the post shows, in any part, on any social account, each once. */
export const shownMedia = (content: Content): ReadonlyArray<MediaAssetId> => [
  ...new Set(
    content.parts.flatMap((part) => [
      ...part.media,
      ...(part.overrides ?? []).flatMap((override) => override.media ?? []),
    ]),
  ),
];

/** Every social account an override of any part names. */
export const overriddenSocialAccounts = (content: Content): ReadonlyArray<SocialAccountId> => [
  ...new Set(
    content.parts.flatMap((part) =>
      (part.overrides ?? []).map((override) => override.socialAccountId),
    ),
  ),
];
