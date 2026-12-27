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
  ["mixed_media_kinds", () => "Images and videos can't go in the same post."],
  ["text_too_long", ({ first, second }) => `${countOf(first - second, "character")} too long.`],
  ["too_many_hashtags", ({ first }) => `Use at most ${countOf(first, "hashtag")}.`],
  ["too_many_links", ({ first }) => `Use at most ${countOf(first, "link")}.`],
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
