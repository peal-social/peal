import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MediaType } from "./MediaType.ts";
import { PlatformName } from "./PlatformName.ts";
import { TextUnitSchema } from "./PostText.ts";

// From packages/peal-server/src/publishing/domain/content-violation.ts on
// main, with the same tags: the reasons a platform's rules refuse a post.
// An account is `accountId` where the old server said `channelId`.

// On one account, and in one part of the post: `part` is the part's place
// in the post, left out for the first.
const onAccount = {
  accountId: ChannelId,
  part: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  platform: PlatformName,
};

// One of the options the post has on the account, by name.
const onOption = { ...onAccount, field: Schema.String };

const tooMany = { ...onAccount, count: Schema.Int, maximum: Schema.Int };

// One of the post's files, on one account.
const onMedia = { ...onAccount, assetId: MediaAssetId };

const sized = { ...onMedia, height: Schema.Int, width: Schema.Int };

/**
 * Something about a post's content that keeps it from being scheduled. Each
 * names what is wrong, never the content itself.
 */
export const Violation = Schema.Union([
  // A part's override names an account the post does not go to.
  Schema.TaggedStruct("overrideWithoutChannel", { accountId: ChannelId }),
  // The options on the account are another platform's.
  Schema.TaggedStruct("optionsForOtherPlatform", { ...onAccount, optionsPlatform: PlatformName }),
  // The account's platform needs this option (`field`), and it has none.
  Schema.TaggedStruct("optionMissing", onOption),
  // The option is longer than the platform takes, in code points.
  Schema.TaggedStruct("optionTooLong", { ...onOption, length: Schema.Int, maximum: Schema.Int }),
  // The platform refuses the option's value, for a reason of the field's.
  Schema.TaggedStruct("optionInvalid", onOption),
  // The post would go out on the account with no text and no file.
  Schema.TaggedStruct("empty", onAccount),
  // The text on the account is longer than its platform takes.
  Schema.TaggedStruct("textTooLong", { ...onAccount, length: Schema.Int, maximum: Schema.Int, unit: TextUnitSchema }),
  // The text holds characters its platform refuses, each named once, in the platform's order.
  Schema.TaggedStruct("forbiddenCharacters", { ...onAccount, characters: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("tooManyMedia", tooMany),
  // More parts than the platform takes: `maximum` is 1 where it takes a post alone.
  Schema.TaggedStruct("tooManyParts", tooMany),
  // A first comment the platform takes none of under this post, as the option `field` says.
  Schema.TaggedStruct("commentsTurnedOff", { ...onAccount, field: Schema.String }),
  // The post asks a poll, which Peal sends to none of the platform's posts.
  Schema.TaggedStruct("pollNotSupported", onAccount),
  Schema.TaggedStruct("pollChoiceCount", { ...onAccount, count: Schema.Int, maximum: Schema.Int, minimum: Schema.Int }),
  // A choice, by its place from 1, is empty or longer than the platform takes.
  Schema.TaggedStruct("pollChoiceLength", {
    ...onAccount,
    choice: Schema.Int,
    length: Schema.Int,
    maximum: Schema.Int,
    unit: TextUnitSchema,
  }),
  // A choice, by its place from 1, says the same as one before it.
  Schema.TaggedStruct("pollChoiceRepeated", { ...onAccount, choice: Schema.Int }),
  Schema.TaggedStruct("pollDurationOutOfRange", {
    ...onAccount,
    durationMinutes: Schema.Int,
    maximumMinutes: Schema.Int,
    minimumMinutes: Schema.Int,
  }),
  // Several picks, which the platform does not take.
  Schema.TaggedStruct("pollMultipleChoice", onAccount),
  // A file beside the poll, which the platform refuses.
  Schema.TaggedStruct("pollWithMedia", onAccount),
  // The platform publishes nothing without an image or a video.
  Schema.TaggedStruct("mediaRequired", onAccount),
  Schema.TaggedStruct("tooManyHashtags", tooMany),
  Schema.TaggedStruct("tooManyMentions", tooMany),
  Schema.TaggedStruct("tooManyLinks", tooMany),
  Schema.TaggedStruct("tooManyVideos", tooMany),
  // Images and videos together, which the platform never shows in one post.
  Schema.TaggedStruct("mixedMedia", onAccount),
  Schema.TaggedStruct("mediaTypeUnsupported", { ...onMedia, contentType: MediaType }),
  Schema.TaggedStruct("mediaTooLarge", { ...onMedia, byteSize: Schema.Int, maximum: Schema.Int }),
  Schema.TaggedStruct("mediaTooSmall", { ...onMedia, byteSize: Schema.Int, minimum: Schema.Int }),
  Schema.TaggedStruct("videoTooLong", { ...onMedia, durationMs: Schema.Int, maximumMs: Schema.Int }),
  Schema.TaggedStruct("videoTooShort", { ...onMedia, durationMs: Schema.Int, minimumMs: Schema.Int }),
  Schema.TaggedStruct("tooManyPixels", { ...sized, maximum: Schema.Int }),
  Schema.TaggedStruct("sideOutOfRange", { ...sized, maximum: Schema.Int, minimum: Schema.Int }),
  Schema.TaggedStruct("sideSumTooLarge", { ...sized, maximum: Schema.Int }),
  Schema.TaggedStruct("mediaTotalTooLarge", { ...onAccount, maximum: Schema.Int, total: Schema.Int }),
  Schema.TaggedStruct("aspectRatioUnsupported", { ...sized, maximum: Schema.Number, minimum: Schema.Number }),
  Schema.TaggedStruct("altTextTooLong", { ...onMedia, length: Schema.Int, maximum: Schema.Int }),
]);
export type Violation = typeof Violation.Type;
