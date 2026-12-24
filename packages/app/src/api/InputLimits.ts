import { maxReviewCommentLength, maxReviewerNameLength, maxWebhookUrlLength } from "@peal/domain";
import {
  maxAltTextLength,
  maxMediaPerPost,
  maxPostParts,
  maxPostTargets,
  maxPostTextLength,
} from "@peal/shared/PostText";

interface PostPartInput {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly mediaIds: readonly string[];
  readonly text: string;
}

interface PostTargetInput {
  readonly firstComment?: string | undefined;
  readonly overrideParts?: readonly PostPartInput[] | undefined;
}

const count = new Intl.NumberFormat("en-US");

const overLimit = (
  problem: string,
  actual: number,
  limit: number,
  unit: string,
): string | undefined =>
  actual > limit
    ? `${problem}: ${count.format(actual)} ${unit}. The limit is ${count.format(limit)}.`
    : undefined;

const partLimitError = (part: PostPartInput): string | undefined =>
  overLimit("The post text is too long", part.text.length, maxPostTextLength, "characters") ??
  overLimit("The post has too many files", part.mediaIds.length, maxMediaPerPost, "files") ??
  overLimit(
    "An alt text is too long",
    Math.max(0, ...Object.values(part.altTextByMediaId ?? {}).map((altText) => altText.length)),
    maxAltTextLength,
    "characters",
  );

const partsLimitError = (parts: readonly PostPartInput[]): string | undefined =>
  overLimit("The post has too many parts", parts.length, maxPostParts, "parts") ??
  parts.map(partLimitError).find((error) => error !== undefined);

/** The first server limit that a post is over, in words for the person who saves it. */
export const postLimitError = (post: {
  readonly parts: readonly PostPartInput[];
  readonly targets: readonly PostTargetInput[];
}): string | undefined =>
  partsLimitError(post.parts) ??
  overLimit(
    "The post goes to too many accounts",
    post.targets.length,
    maxPostTargets,
    "accounts",
  ) ??
  post.targets
    .map(
      (target) =>
        overLimit(
          "The first comment is too long",
          target.firstComment?.length ?? 0,
          maxPostTextLength,
          "characters",
        ) ?? partsLimitError(target.overrideParts ?? []),
    )
    .find((error) => error !== undefined);

/** The server limit that a client's answer to a review is over, in words for that client. */
export const reviewAnswerLimitError = (answer: {
  readonly comment?: string | null;
  readonly reviewerName: string;
}): string | undefined =>
  overLimit(
    "Your name is too long",
    answer.reviewerName.length,
    maxReviewerNameLength,
    "characters",
  ) ??
  overLimit(
    "Your comment is too long",
    answer.comment?.length ?? 0,
    maxReviewCommentLength,
    "characters",
  );

/** The server limit that a webhook URL is over, in words for the person who enters it. */
export const webhookUrlLimitError = (url: string): string | undefined =>
  overLimit("The webhook URL is too long", url.length, maxWebhookUrlLength, "characters");
