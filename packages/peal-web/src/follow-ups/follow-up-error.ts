import { Cause, Exit, Option, Schema } from "effect";

// Why a change to a follow-up rule failed, as the FollowUps.errors
// catalogue explains it, from the publishing model's refusals.

export type FollowUpError =
  | {
      readonly key: "ended" | "forbidden" | "notFound" | "taken" | "unknown";
    }
  | {
      readonly key: "notPossible";
      /** Why, as the catalogue's `errors.notPossible` names it. */
      readonly reason: "noAction";
    }
  | { readonly allowed: number; readonly key: "tooMany" };

const Refusal = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("TooManyRules"),
    maximum: Schema.Number,
  }),
  Schema.Struct({ _tag: Schema.String }),
]);

const decodeRefusal = Schema.decodeUnknownOption(Refusal);

const keys = new Map<string, "ended" | "forbidden" | "notFound" | "taken">([
  ["MissingPermission", "forbidden"],
  ["RuleAlreadyEnded", "ended"],
  ["FollowUpRuleNotFound", "notFound"],
  ["AlreadyFollowedUp", "taken"],
  ["PostNotFound", "notFound"],
]);

const explain = (refusal: typeof Refusal.Type): FollowUpError => {
  if ("maximum" in refusal) {
    return { allowed: refusal.maximum, key: "tooMany" };
  }

  if (refusal._tag === "NothingToFollowUp") {
    return { key: "notPossible", reason: "noAction" };
  }

  return { key: keys.get(refusal._tag) ?? "unknown" };
};

/** How a call ended, for the catalogue to explain, or none if it worked. */
export const followUpErrorOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<FollowUpError> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeRefusal),
          Option.map(explain),
          Option.getOrElse((): FollowUpError => ({ key: "unknown" }))
        )
      );
