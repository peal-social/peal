import * as Schema from "effect/Schema";
import { TargetOptionsSchema } from "peal-domain-shared/TargetOptions";
import type { TargetOptions } from "peal-domain-shared/TargetOptions";
import { PlatformName as PlatformSchema } from "./PlatformName.ts";
import type { PlatformName as Platform } from "./PlatformName.ts";
import { measureText } from "./PostText.ts";

// What a post says on one of its social accounts that only the social
// account's platform knows, tagged by `platform`. The schemas live in
// peal-domain-shared, as the public API takes and answers them too; this
// module keeps them under the publishing model's name, with the helpers that
// need its own rules.
export * from "peal-domain-shared/TargetOptions";

/** How YouTube counts a video's tags against `maxYouTubeTagsLength`. */
export const youTubeTagsLength = (tags: readonly string[]): number =>
  tags.reduce(
    (length, tag) => length + measureText(tag, "codePoints") + (tag.includes(" ") ? 2 : 0),
    Math.max(tags.length - 1, 0),
  );

/**
 * The text a platform's character limit counts on a social account, with the
 * options the post has there: the text itself, but on Mastodon, which
 * counts a content warning with it, the warning then the text, on every
 * part.
 */
export const countedText = (text: string, options: TargetOptions | undefined): string =>
  options?.platform === "mastodon" && options.contentWarning !== undefined
    ? `${options.contentWarning}${text}`
    : text;

const isOptions = Schema.is(TargetOptionsSchema);

/** The platforms that take options, in the platforms' order. */
export const optionsPlatforms: readonly Platform[] = PlatformSchema.literals.filter((platform) =>
  isOptions({ platform }),
);
