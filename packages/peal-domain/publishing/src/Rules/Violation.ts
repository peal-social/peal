import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MediaType } from "./MediaType.ts";
import { PlatformName } from "./PlatformName.ts";
import { TextUnitSchema } from "./PostText.ts";

// From packages/peal-server/src/publishing/domain/content-violation.ts on
// main, with the same tags: the reasons a platform's rules refuse a post.
// A social account is `socialAccountId` where the old server said channel.

// On one social account, and in one part of the post: `part` is the part's place
// in the post, left out for the first.
const onSocialAccount = {
  socialAccountId: SocialAccountId,
  part: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  platform: PlatformName,
};

// One of the options the post has on the social account, by name.
const onOption = { ...onSocialAccount, field: Schema.String };

const tooMany = { ...onSocialAccount, count: Schema.Int, maximum: Schema.Int };

// One of the post's files, on one social account.
const onMedia = { ...onSocialAccount, assetId: MediaAssetId };

const sized = { ...onMedia, height: Schema.Int, width: Schema.Int };

/**
 * Something about a post's content that keeps it from being scheduled. Each
 * names what is wrong, never the content itself.
 */
export const Violation = Schema.Union([
  // A part's override names a social account the post does not go to.
  Schema.TaggedStruct("overrideWithoutSocialAccount", { socialAccountId: SocialAccountId }),
  // The options on the social account are another platform's.
  Schema.TaggedStruct("optionsForOtherPlatform", {
    ...onSocialAccount,
    optionsPlatform: PlatformName,
  }),
  // The social account's platform needs this option (`field`), and it has none.
  Schema.TaggedStruct("optionMissing", onOption),
  // The option is longer than the platform takes, in code points.
  Schema.TaggedStruct("optionTooLong", { ...onOption, length: Schema.Int, maximum: Schema.Int }),
  // The platform refuses the option's value, for a reason of the field's.
  Schema.TaggedStruct("optionInvalid", onOption),
  // The post would go out on the social account with no text and no file.
  Schema.TaggedStruct("empty", onSocialAccount),
  // The text on the social account is longer than its platform takes.
  Schema.TaggedStruct("textTooLong", {
    ...onSocialAccount,
    length: Schema.Int,
    maximum: Schema.Int,
    unit: TextUnitSchema,
  }),
  // The text holds characters its platform refuses, each named once, in the platform's order.
  Schema.TaggedStruct("forbiddenCharacters", {
    ...onSocialAccount,
    characters: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("tooManyMedia", tooMany),
  // More parts than the platform takes: `maximum` is 1 where it takes a post alone.
  Schema.TaggedStruct("tooManyParts", tooMany),
  // A first comment the platform takes none of under this post, as the option `field` says.
  Schema.TaggedStruct("commentsTurnedOff", { ...onSocialAccount, field: Schema.String }),
  // The post asks a poll, which Peal sends to none of the platform's posts.
  Schema.TaggedStruct("pollNotSupported", onSocialAccount),
  Schema.TaggedStruct("pollChoiceCount", {
    ...onSocialAccount,
    count: Schema.Int,
    maximum: Schema.Int,
    minimum: Schema.Int,
  }),
  // A choice, by its place from 1, is empty or longer than the platform takes.
  Schema.TaggedStruct("pollChoiceLength", {
    ...onSocialAccount,
    choice: Schema.Int,
    length: Schema.Int,
    maximum: Schema.Int,
    unit: TextUnitSchema,
  }),
  // A choice, by its place from 1, says the same as one before it.
  Schema.TaggedStruct("pollChoiceRepeated", { ...onSocialAccount, choice: Schema.Int }),
  Schema.TaggedStruct("pollDurationOutOfRange", {
    ...onSocialAccount,
    durationMinutes: Schema.Int,
    maximumMinutes: Schema.Int,
    minimumMinutes: Schema.Int,
  }),
  // Several picks, which the platform does not take.
  Schema.TaggedStruct("pollMultipleChoice", onSocialAccount),
  // A file beside the poll, which the platform refuses.
  Schema.TaggedStruct("pollWithMedia", onSocialAccount),
  // The platform publishes nothing without an image or a video.
  Schema.TaggedStruct("mediaRequired", onSocialAccount),
  Schema.TaggedStruct("tooManyHashtags", tooMany),
  Schema.TaggedStruct("tooManyMentions", tooMany),
  Schema.TaggedStruct("tooManyLinks", tooMany),
  Schema.TaggedStruct("tooManyVideos", tooMany),
  // Images and videos together, which the platform never shows in one post.
  Schema.TaggedStruct("mixedMedia", onSocialAccount),
  Schema.TaggedStruct("mediaTypeUnsupported", { ...onMedia, contentType: MediaType }),
  Schema.TaggedStruct("mediaTooLarge", { ...onMedia, byteSize: Schema.Int, maximum: Schema.Int }),
  Schema.TaggedStruct("mediaTooSmall", { ...onMedia, byteSize: Schema.Int, minimum: Schema.Int }),
  Schema.TaggedStruct("videoTooLong", {
    ...onMedia,
    durationMs: Schema.Int,
    maximumMs: Schema.Int,
  }),
  Schema.TaggedStruct("videoTooShort", {
    ...onMedia,
    durationMs: Schema.Int,
    minimumMs: Schema.Int,
  }),
  Schema.TaggedStruct("tooManyPixels", { ...sized, maximum: Schema.Int }),
  Schema.TaggedStruct("sideOutOfRange", { ...sized, maximum: Schema.Int, minimum: Schema.Int }),
  Schema.TaggedStruct("sideSumTooLarge", { ...sized, maximum: Schema.Int }),
  Schema.TaggedStruct("mediaTotalTooLarge", {
    ...onSocialAccount,
    maximum: Schema.Int,
    total: Schema.Int,
  }),
  Schema.TaggedStruct("aspectRatioUnsupported", {
    ...sized,
    maximum: Schema.Number,
    minimum: Schema.Number,
  }),
  Schema.TaggedStruct("altTextTooLong", { ...onMedia, length: Schema.Int, maximum: Schema.Int }),
]);
export type Violation = typeof Violation.Type;
