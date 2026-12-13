import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";

export const DenialTagSchema = Schema.Literals([
  "Unauthorized",
  "WorkspaceNotFound",
  "SecondStepRequired",
]);

export type DenialTag = typeof DenialTagSchema.Type;

/** Extracts a session/workspace denial tag from an EffectUI command or query error value. */
export const extractDenialTagFromFailure = (failure: unknown): DenialTag | null => {
  if (typeof failure !== "object" || failure === null || !("_tag" in failure)) {
    return null;
  }
  const tagged = failure as { readonly _tag: unknown; readonly error?: unknown };
  if (
    tagged._tag !== "Denied" ||
    typeof tagged.error !== "object" ||
    tagged.error === null ||
    !("_tag" in tagged.error)
  ) {
    return null;
  }
  const errTag = (tagged.error as { readonly _tag: unknown })._tag;
  return errTag === "Unauthorized" ||
    errTag === "WorkspaceNotFound" ||
    errTag === "SecondStepRequired"
    ? errTag
    : null;
};

/** Extracts a session/workspace denial tag from an EffectUI query failure `Cause`. */
export const extractQueryDenialTag = <E>(cause: Cause.Cause<E>): DenialTag | null => {
  const err = Cause.findErrorOption(cause);
  return Option.isSome(err) ? extractDenialTagFromFailure(err.value) : null;
};

/**
 * Extracts a session/workspace denial tag from an EffectUI infinite query result,
 * covering both initial/refetch failures (`Failure`) and page 2+ pagination
 * failures (`Success` with `more._tag === "Failed"`).
 */
export const extractInfiniteQueryDenialTag = <
  A extends { readonly more: { readonly _tag: string } },
  E,
>(
  result: AsyncResult.AsyncResult<A, E>,
): DenialTag | null => {
  if (AsyncResult.isFailure(result)) {
    return extractQueryDenialTag(result.cause);
  }
  if (
    result._tag === "Success" &&
    result.value.more._tag === "Failed" &&
    "error" in result.value.more
  ) {
    return extractDenialTagFromFailure(result.value.more.error);
  }
  return null;
};

const isRejectionFailure = (value: unknown, rejectionTag: string): boolean => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) {
    return false;
  }
  const tagged = value as { readonly _tag: unknown; readonly rejection?: unknown };
  return (
    tagged._tag === "Rejected" &&
    typeof tagged.rejection === "object" &&
    tagged.rejection !== null &&
    "_tag" in tagged.rejection &&
    (tagged.rejection as { readonly _tag: unknown })._tag === rejectionTag
  );
};

/** Checks whether an EffectUI query failure `Cause` is a domain `Rejected` with the given `_tag`. */
export const isRejectionQueryCause = <E>(cause: Cause.Cause<E>, rejectionTag: string): boolean => {
  const err = Cause.findErrorOption(cause);
  return Option.isSome(err) && isRejectionFailure(err.value, rejectionTag);
};

/**
 * Checks whether an EffectUI infinite query result failed with a domain
 * `Rejected` matching `rejectionTag` on either the initial/refetch request
 * (`Failure`) or a page 2+ pagination request (`Success` with `more._tag === "Failed"`).
 */
export const isInfiniteQueryRejection = <A extends { readonly more: { readonly _tag: string } }, E>(
  result: AsyncResult.AsyncResult<A, E>,
  rejectionTag: string,
): boolean => {
  if (AsyncResult.isFailure(result)) {
    return isRejectionQueryCause(result.cause, rejectionTag);
  }
  if (
    result._tag === "Success" &&
    result.value.more._tag === "Failed" &&
    "error" in result.value.more
  ) {
    return isRejectionFailure(result.value.more.error, rejectionTag);
  }
  return false;
};
