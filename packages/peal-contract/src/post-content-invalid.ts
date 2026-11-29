import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";
import { ByteCountSchema } from "./int64.ts";
import { MediaContentTypeSchema } from "./media.ts";
import { PlatformSchema } from "./platform.ts";
import { TextUnitSchema } from "./post-text.ts";

const UuidSchema = Schema.String.annotate({ format: "uuid" });

const described = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotateKey({ description });

// On one channel, and in one part of the post: `part` is the part's place,
// from 1, and is left out for the first part, and for what is said of the
// whole post there.
const onChannel = {
  channelId: described(UuidSchema, "The id of the channel it is about."),
  part: described(
    Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    "The place of the part it is about, from 1 for the first part after the post's own. Left out for the post's first part, and for what is said of the whole post on the channel."
  ),
  platform: described(PlatformSchema, "The channel's platform."),
};

const tooMany = {
  ...onChannel,
  count: described(Schema.Int, "How many there are."),
  maximum: described(Schema.Int, "The most the platform takes."),
};

// One of the options the post has on the channel, by name.
const onOption = {
  ...onChannel,
  field: described(
    Schema.String,
    "The option's name, as its platform's options name it."
  ),
};

// One of the post's images or videos, on one channel.
const onMedia = {
  ...onChannel,
  mediaId: described(UuidSchema, "The id of the image or video it is about."),
};

const sized = {
  ...onMedia,
  height: described(Schema.Int, "The file's height, in pixels."),
  width: described(Schema.Int, "The file's width, in pixels."),
};

const notForChannel = {
  channelId: described(
    UuidSchema,
    "The id of the channel, which the post is not for."
  ),
};

const codePoints = {
  length: described(Schema.Int, "Its length, in code points."),
  maximum: described(
    Schema.Int,
    "The most the platform takes, in code points."
  ),
};

const counted = {
  length: described(Schema.Int, "Its length, counted in `unit`."),
  maximum: described(
    Schema.Int,
    "The most the platform takes, counted in `unit`."
  ),
  unit: described(TextUnitSchema, "What is counted."),
};

const choice = described(Schema.Int, "The choice's place, from 1.");

// The server's list (src/publishing/domain/content-violation.ts) is the
// source; a test keeps the two equal.
export const ContentViolationSchema = Schema.Union([
  // The post is for no channel.
  Schema.TaggedStruct("noChannels", {}),
  // A text override names a channel the post is not for.
  Schema.TaggedStruct("overrideWithoutChannel", notForChannel),
  // Options name a channel the post is not for.
  Schema.TaggedStruct("optionsWithoutChannel", notForChannel),
  // The options on the channel are another platform's.
  Schema.TaggedStruct("optionsForOtherPlatform", {
    ...onChannel,
    optionsPlatform: described(
      PlatformSchema,
      "The platform the options are for."
    ),
  }),
  // The channel's platform needs this option (`field`), and it has none.
  Schema.TaggedStruct("optionMissing", onOption),
  // The option is longer than the platform takes, in code points.
  Schema.TaggedStruct("optionTooLong", { ...onOption, ...codePoints }),
  // The platform refuses the option's value, for a reason of the field's
  // own: a YouTube title with "<" or ">", a blank tag or one with a comma,
  // a category that is not a number; a TikTok post disclosed as commercial
  // without saying whose (`commercialContent`), or a paid partnership only
  // its creator may see (`brandContent`).
  Schema.TaggedStruct("optionInvalid", onOption),
  // The post would go out on the channel with no text and no media.
  Schema.TaggedStruct("empty", onChannel),
  // The text on the channel is longer than its platform takes.
  Schema.TaggedStruct("textTooLong", { ...onChannel, ...counted }),
  // The text on the channel holds characters its platform refuses (YouTube:
  // "<" and ">"), each named once.
  Schema.TaggedStruct("forbiddenCharacters", {
    ...onChannel,
    characters: described(
      Schema.Array(Schema.String),
      "The characters the platform refuses that the text holds, each once."
    ),
  }),
  Schema.TaggedStruct("tooManyMedia", tooMany),
  // The post has more parts than the platform takes: `maximum` is 1 where
  // it takes a post alone, with no thread and no comment after it.
  Schema.TaggedStruct("tooManyParts", tooMany),
  // The part is a first comment the channel's account has not let Peal
  // post: connect the channel again to grant the comment permission.
  Schema.TaggedStruct("partsNeedReconnect", onChannel),
  // The part is a first comment the platform takes none of under this
  // post, as the option `field` says (YouTube turns comments off on a
  // video made for kids).
  Schema.TaggedStruct("commentsTurnedOff", onOption),
  // The post asks a poll, which Peal sends to none of the platform's posts.
  Schema.TaggedStruct("pollNotSupported", onChannel),
  // The poll has fewer or more choices than the platform takes.
  Schema.TaggedStruct("pollChoiceCount", {
    ...onChannel,
    count: described(Schema.Int, "How many choices the poll has."),
    maximum: described(Schema.Int, "The most choices the platform takes."),
    minimum: described(Schema.Int, "The fewest choices the platform takes."),
  }),
  // A choice, by its place from 1, is empty or longer than the platform
  // takes, counted in `unit`.
  Schema.TaggedStruct("pollChoiceLength", { ...onChannel, choice, ...counted }),
  // A choice, by its place from 1, says the same as one before it.
  Schema.TaggedStruct("pollChoiceRepeated", { ...onChannel, choice }),
  // The poll stays open longer or shorter than the platform takes.
  Schema.TaggedStruct("pollDurationOutOfRange", {
    ...onChannel,
    durationMinutes: described(
      Schema.Int,
      "How many minutes the poll stays open."
    ),
    maximumMinutes: described(
      Schema.Int,
      "The longest the platform takes, in minutes."
    ),
    minimumMinutes: described(
      Schema.Int,
      "The shortest the platform takes, in minutes."
    ),
  }),
  // The poll lets readers pick several choices, which the platform does
  // not.
  Schema.TaggedStruct("pollMultipleChoice", onChannel),
  // The post shows a file beside its poll, which the platform refuses.
  Schema.TaggedStruct("pollWithMedia", onChannel),
  // The platform publishes nothing without an image or a video.
  Schema.TaggedStruct("mediaRequired", onChannel),
  Schema.TaggedStruct("tooManyHashtags", tooMany),
  Schema.TaggedStruct("tooManyMentions", tooMany),
  // More different links than the platform takes in one post.
  Schema.TaggedStruct("tooManyLinks", tooMany),
  // More videos than the platform shows in one post.
  Schema.TaggedStruct("tooManyVideos", tooMany),
  // Images and videos together, which the platform never shows in one post.
  Schema.TaggedStruct("mixedMedia", onChannel),
  // The platform takes no file of this type.
  Schema.TaggedStruct("mediaTypeUnsupported", {
    ...onMedia,
    contentType: described(MediaContentTypeSchema, "The file's type."),
  }),
  // The file is larger than the platform takes, in bytes.
  Schema.TaggedStruct("mediaTooLarge", {
    ...onMedia,
    byteSize: described(ByteCountSchema, "The file's size, in bytes."),
    maximum: described(
      ByteCountSchema,
      "The largest the platform takes, in bytes."
    ),
  }),
  // The file is smaller than the platform takes, in bytes.
  Schema.TaggedStruct("mediaTooSmall", {
    ...onMedia,
    byteSize: described(ByteCountSchema, "The file's size, in bytes."),
    minimum: described(
      ByteCountSchema,
      "The smallest the platform takes, in bytes."
    ),
  }),
  // The video lasts longer than the platform takes, in milliseconds.
  Schema.TaggedStruct("videoTooLong", {
    ...onMedia,
    durationMs: described(
      Schema.Int,
      "How long the video lasts, in milliseconds."
    ),
    maximumMs: described(
      Schema.Int,
      "The longest the platform takes, in milliseconds."
    ),
  }),
  Schema.TaggedStruct("videoTooShort", {
    ...onMedia,
    durationMs: described(
      Schema.Int,
      "How long the video lasts, in milliseconds."
    ),
    minimumMs: described(
      Schema.Int,
      "The shortest the platform takes, in milliseconds."
    ),
  }),
  // Width times height is more than the platform takes.
  Schema.TaggedStruct("tooManyPixels", {
    ...sized,
    maximum: described(
      Schema.Int,
      "The most pixels the platform takes, width times height."
    ),
  }),
  // A side is shorter or longer than the platform takes, in pixels.
  Schema.TaggedStruct("sideOutOfRange", {
    ...sized,
    maximum: described(
      Schema.Int,
      "The longest side the platform takes, in pixels."
    ),
    minimum: described(
      Schema.Int,
      "The shortest side the platform takes, in pixels."
    ),
  }),
  // Width plus height is more than the platform takes, in pixels.
  Schema.TaggedStruct("sideSumTooLarge", {
    ...sized,
    maximum: described(
      Schema.Int,
      "The most the platform takes for width plus height, in pixels."
    ),
  }),
  // The part's files weigh more together than the platform takes in one
  // post, in bytes.
  Schema.TaggedStruct("mediaTotalTooLarge", {
    ...onChannel,
    maximum: described(
      ByteCountSchema,
      "The most the platform takes for the part's files together, in bytes."
    ),
    total: described(ByteCountSchema, "The part's files together, in bytes."),
  }),
  // Width over height is outside what the platform takes.
  Schema.TaggedStruct("aspectRatioUnsupported", {
    ...sized,
    maximum: described(
      Schema.Number,
      "The widest the platform takes, as width over height."
    ),
    minimum: described(
      Schema.Number,
      "The narrowest the platform takes, as width over height."
    ),
  }),
  // The alt text is longer than the platform keeps, in code points.
  Schema.TaggedStruct("altTextTooLong", { ...onMedia, ...codePoints }),
]).annotate({
  description:
    "Something about a post's content that keeps it from being saved or scheduled. Its `_tag` says what; its fields say where (`channelId`, `platform`, `part` from 1 for a part after the first, `mediaId`, `field` for an option) and by how much (`count`, `length`, `maximum`, `minimum`).",
  identifier: "ContentViolation",
});

export type ContentViolation = typeof ContentViolationSchema.Type;

/** The post's content breaks the rules of its channels' platforms. */
export class PostContentInvalid extends Schema.TaggedError<PostContentInvalid>()(
  "PostContentInvalid",
  {
    ...errorEnvelope,
    violations: Schema.Array(ContentViolationSchema).annotateKey({
      description: "Every violation found, all at once.",
    }),
  },
  {
    description:
      "The post's content breaks the rules of its channels' platforms: `violations` says how, channel by channel, for its images and videos, media by media, and for its options on a channel, option by option (`field`).",
    httpApiStatus: 422,
  }
) {}
