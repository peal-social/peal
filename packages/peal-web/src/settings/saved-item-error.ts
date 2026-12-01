import { Cause, Exit, Option, Schema } from "effect";

// Why a change to something a workspace keeps for its posts (a tag, a
// signature, a queue, a channel set) failed, as the SavedItems.errors
// catalogue explains it, from the publishing model's refusals.

/** A failure the catalogue explains without anything more. */
export const SavedItemErrorKeySchema = Schema.Literals([
  "forbidden",
  "invalid",
  "invalidTimeZone",
  "nameTaken",
  "notFound",
  "setNotFound",
  "unknown",
  "unknownChannels",
]);

export type SavedItemErrorKey = typeof SavedItemErrorKeySchema.Type;

export type SavedItemError =
  | { readonly key: SavedItemErrorKey }
  // The workspace keeps as many as it may: `allowed`.
  | { readonly allowed: number; readonly key: "tooMany" };

// The model's refusals that need nothing more to be explained, by tag.
const reasons = new Map<string, SavedItemErrorKey>([
  ["MissingPermission", "forbidden"],
  ["ContentRejected", "invalid"],
  ["NameInUse", "nameTaken"],
  ["TagNotFound", "notFound"],
  ["SignatureNotFound", "notFound"],
  ["QueueNotFound", "notFound"],
  ["SocialAccountSetNotFound", "notFound"],
  ["PostNotFound", "notFound"],
  ["UnknownSocialAccounts", "unknownChannels"],
]);

const Refusal = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("LimitReached"),
    maximum: Schema.Number,
  }),
  Schema.Struct({ _tag: Schema.String }),
]);

const decodeRefusal = Schema.decodeUnknownOption(Refusal);

// A channel set is not found as a queue names it: the queue is there.
const explain =
  (inQueue: boolean) =>
  (refusal: typeof Refusal.Type): SavedItemError => {
    if ("maximum" in refusal) {
      return { allowed: refusal.maximum, key: "tooMany" };
    }

    if (inQueue && refusal._tag === "SocialAccountSetNotFound") {
      return { key: "setNotFound" };
    }

    return { key: reasons.get(refusal._tag) ?? "unknown" };
  };

/**
 * How a call ended, for the catalogue to explain, or none if it worked.
 * Anything but the model's own refusals, such as the server being down, is
 * unknown.
 */
export const savedItemErrorOf = <A, E>(
  exit: Exit.Exit<A, E>,
  // Whether the change was to a queue, which names a channel set.
  inQueue = false
): Option.Option<SavedItemError> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeRefusal),
          Option.map(explain(inQueue)),
          Option.getOrElse((): SavedItemError => ({ key: "unknown" }))
        )
      );
