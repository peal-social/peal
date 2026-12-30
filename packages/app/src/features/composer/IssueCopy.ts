import { TIKTOK_BRANDED_CANNOT_BE_PRIVATE, TIKTOK_DISCLOSURE_INCOMPLETE } from "./TikTokConsent.ts";

interface ComposerIssue {
  readonly code: string;
  readonly message: string;
}

const FILE_TYPE_NAMES = new Map<string, string>([
  ["application/pdf", "PDFs"],
  ["image/gif", "GIFs"],
  ["image/jpeg", "JPEG images"],
  ["image/png", "PNG images"],
  ["image/webp", "WebP images"],
  ["video/mp4", "MP4 videos"],
  ["video/quicktime", "MOV videos"],
]);

const countOf = (count: number, singular: string): string =>
  `${String(count)} ${singular}${count === 1 ? "" : "s"}`;

const readableSize = (bytes: number): string =>
  bytes >= 1_000_000
    ? `${String(Math.round(bytes / 1_000_000))} MB`
    : `${String(Math.round(bytes / 1000))} KB`;

const tooManyFiles = (message: string): string => {
  const allowed = countOf(Number(/at most (\d+)/iu.exec(message)?.[1] ?? 1), "file");
  const fileType = FILE_TYPE_NAMES.get(message.split(" ")[0] ?? "");

  return fileType === undefined
    ? `Attach at most ${allowed}.`
    : `A post with ${fileType} takes at most ${allowed}.`;
};

interface IssueFacts {
  /** The numbers in the validator's sentence, in order. */
  readonly first: number;
  readonly message: string;
  readonly second: number;
}

const PLAIN_MESSAGES = new Map<string, (facts: IssueFacts) => string>([
  ["aspect_ratio_out_of_range", () => "The picture is too wide or too tall."],
  [
    "dimensions_out_of_range",
    ({ first, second }) =>
      second > 0
        ? `Each side has to be between ${String(first)} and ${String(second)} pixels.`
        : "The picture has too many pixels.",
  ],
  ["duration_out_of_range", () => "The video is too short or too long."],
  [
    "media_byte_size_out_of_range",
    ({ first, message }) =>
      message.startsWith("File is smaller")
        ? `The file has to be at least ${readableSize(first)}.`
        : `The file is over ${readableSize(first)}.`,
  ],
  ["media_required", () => "Add an image or a video."],
  ["mixed_media_kinds", () => "Images, videos and PDFs can't go in the same post."],
  ["text_too_long", ({ first, second }) => `${countOf(first - second, "character")} too long.`],
  ["tiktok_branded_content_cannot_be_private", () => TIKTOK_BRANDED_CANNOT_BE_PRIVATE],
  ["tiktok_commercial_disclosure_incomplete", () => TIKTOK_DISCLOSURE_INCOMPLETE],
  [
    "tiktok_option_needs_photos",
    ({ message }) =>
      message.includes("photoTitle") ? "Clear the TikTok title. It's for photos only." : message,
  ],
  ["tiktok_photo_title_too_long", ({ first }) => `The title is over ${String(first)} characters.`],
  ["tiktok_privacy_level_required", () => "Select an audience."],
  ["too_many_hashtags", ({ first }) => `Use at most ${countOf(first, "hashtag")}.`],
  ["too_many_links", ({ first }) => `Use at most ${countOf(first, "link")}.`],
  ["too_many_media", ({ message }) => tooManyFiles(message)],
  ["too_many_mentions", ({ first }) => `Use at most ${countOf(first, "mention")}.`],
  ["too_many_videos", ({ first }) => `Attach at most ${countOf(first, "video")}.`],
  [
    "unsupported_media_type",
    ({ message }) =>
      `Doesn't take ${FILE_TYPE_NAMES.get(message.split(" ")[0] ?? "") ?? "this type of file"}.`,
  ],
]);

const plainMessage = ({ code, message }: ComposerIssue): string => {
  const [first = 0, second = 0] = (message.match(/\d+/gu) ?? []).map(Number);

  return PLAIN_MESSAGES.get(code)?.({ first, message, second }) ?? message;
};

/** The validator writes for the API. The composer says the same thing for the person writing. */
export const plainIssue = <I extends ComposerIssue>(issue: I): I => ({
  ...issue,
  message: plainMessage(issue),
});
