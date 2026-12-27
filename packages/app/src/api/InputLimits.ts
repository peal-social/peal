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
  {
    actual,
    limit,
    unit,
  }: { readonly actual: number; readonly limit: number; readonly unit: string },
): string | undefined =>
  actual > limit
    ? `${problem}: ${count.format(actual)} ${unit}. The limit is ${count.format(limit)}.`
    : undefined;

const partLimitError = (part: PostPartInput): string | undefined =>
  overLimit("The post text is too long", {
    actual: part.text.length,
    limit: maxPostTextLength,
    unit: "characters",
  }) ??
  overLimit("The post has too many files", {
    actual: part.mediaIds.length,
    limit: maxMediaPerPost,
    unit: "files",
  }) ??
  overLimit("An alt text is too long", {
    actual: Math.max(
      0,
      ...Object.values(part.altTextByMediaId ?? {}).map((altText) => altText.length),
    ),
    limit: maxAltTextLength,
    unit: "characters",
  });

const partsLimitError = (parts: readonly PostPartInput[]): string | undefined =>
  overLimit("The post has too many parts", {
    actual: parts.length,
    limit: maxPostParts,
    unit: "parts",
  }) ?? parts.map(partLimitError).find((error) => error !== undefined);

/** The first server limit that a post is over, in words for the person who saves it. */
export const postLimitError = (post: {
  readonly parts: readonly PostPartInput[];
  readonly targets: readonly PostTargetInput[];
}): string | undefined =>
  partsLimitError(post.parts) ??
  overLimit("The post goes to too many accounts", {
    actual: post.targets.length,
    limit: maxPostTargets,
    unit: "accounts",
  }) ??
  post.targets
    .map(
      (target) =>
        overLimit("The first comment is too long", {
          actual: target.firstComment?.length ?? 0,
          limit: maxPostTextLength,
          unit: "characters",
        }) ?? partsLimitError(target.overrideParts ?? []),
    )
    .find((error) => error !== undefined);

/** The server limit that a client's answer to a review is over, in words for that client. */
export const reviewAnswerLimitError = (answer: {
  readonly comment?: string | null;
  readonly reviewerName: string;
}): string | undefined =>
  overLimit("Your name is too long", {
    actual: answer.reviewerName.length,
    limit: maxReviewerNameLength,
    unit: "characters",
  }) ??
  overLimit("Your comment is too long", {
    actual: answer.comment?.length ?? 0,
    limit: maxReviewCommentLength,
    unit: "characters",
  });

/** The server limit that a webhook URL is over, in words for the person who enters it. */
export const webhookUrlLimitError = (url: string): string | undefined =>
  overLimit("The webhook URL is too long", {
    actual: url.length,
    limit: maxWebhookUrlLength,
    unit: "characters",
  });
