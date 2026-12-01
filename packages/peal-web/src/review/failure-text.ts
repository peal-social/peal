import { Cause, Exit, Option, Schema } from "effect";
import type { useTranslations } from "next-intl";

type Translate = ReturnType<typeof useTranslations<"Review">>;

// What a failed review request says, by the publishing model's refusal:
// the catalogue's `Review.errors` words, under the names they were written
// for, so a refusal the model renames reads as the generic words rather
// than as a tag.

/** A failed review request, by its tag and what it says of itself. */
export interface ReviewFailure {
  readonly _tag: string;
  readonly problem?: string;
  readonly reason?: string;
}

const Failure = Schema.Struct({
  _tag: Schema.String,
  problem: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
});

const decodeFailure = Schema.decodeUnknownOption(Failure);

/** The refusal a failed exit carries, or an unexpected one. */
export const failureOfExit = (
  exit: Exit.Exit<unknown, unknown>
): ReviewFailure | null =>
  Exit.isSuccess(exit)
    ? null
    : Option.getOrElse(
        decodeFailure(Option.getOrUndefined(Cause.findErrorOption(exit.cause))),
        (): ReviewFailure => ({ _tag: "Unexpected" })
      );

// The model's refusals by the catalogue's names for them.
const catalogueTags: ReadonlyMap<string, string> = new Map([
  ["ApprovalNeedsPerson", "Forbidden"],
  ["InvalidTransition", "ApprovalNotPending"],
  ["LinkAccessDenied", "ReviewAccessDenied"],
  ["MissingPermission", "Forbidden"],
  ["PostNotReviewable", "ApprovalNotPending"],
  ["ThreadNotFound", "CommentNotFound"],
]);

const catalogueTag = (failure: ReviewFailure): string => {
  if (failure._tag === "VisitorRefused") {
    return failure.reason === "captchaRequired"
      ? "ReviewCaptchaRequired"
      : "TooManyReviewRequests";
  }

  return catalogueTags.get(failure._tag) ?? failure._tag;
};

// What the catalogue calls a comment's problem, by the model's name.
const problemOf = (problem: string): string =>
  problem === "quote" ? "selection" : problem;

/** What a failed review request means, as the reader acts on it. */
export const failureText = (t: Translate, failure: ReviewFailure): string =>
  failure._tag === "CommentRejected" && failure.problem !== undefined
    ? t("errors.comment", { problem: problemOf(failure.problem) })
    : t("errors.failure", { failure: catalogueTag(failure) });
