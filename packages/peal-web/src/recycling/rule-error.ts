import { Cause, Exit, Option, Schema } from "effect";

// Why a change to a recycling rule failed, as the Recycling.errors
// catalogue explains it, from the publishing model's refusals.

/** Why a post cannot repeat, as the model says it. */
export type NotRecyclableReason =
  | "draft"
  | "awaitingApproval"
  | "cancelled"
  | "repeating"
  | "occurrence";

export type RuleError =
  | {
      readonly key:
        | "endsTooSoon"
        | "ended"
        | "forbidden"
        | "notFound"
        | "unknown";
    }
  | { readonly key: "notRecyclable"; readonly reason: NotRecyclableReason }
  | { readonly allowed: number; readonly key: "tooMany" };

const Refusal = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("PostNotRecyclable"),
    reason: Schema.Literals([
      "draft",
      "awaitingApproval",
      "cancelled",
      "repeating",
      "occurrence",
    ]),
  }),
  Schema.Struct({
    _tag: Schema.Literal("TooManyRecyclingRules"),
    maximum: Schema.Number,
  }),
  Schema.Struct({ _tag: Schema.String }),
]);

const decodeRefusal = Schema.decodeUnknownOption(Refusal);

const keys = new Map<
  string,
  "endsTooSoon" | "ended" | "forbidden" | "notFound"
>([
  ["MissingPermission", "forbidden"],
  ["PostNotFound", "notFound"],
  ["QueueNotFound", "notFound"],
  ["RecyclingEndsTooSoon", "endsTooSoon"],
  ["RecyclingRuleEnded", "ended"],
  ["RecyclingRuleNotFound", "notFound"],
]);

const explain = (refusal: typeof Refusal.Type): RuleError => {
  if ("reason" in refusal) {
    return { key: "notRecyclable", reason: refusal.reason };
  }

  if ("maximum" in refusal) {
    return { allowed: refusal.maximum, key: "tooMany" };
  }

  return { key: keys.get(refusal._tag) ?? "unknown" };
};

/** How a call ended, for the catalogue to explain, or none if it worked. */
export const ruleErrorOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<RuleError> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.flatMap(decodeRefusal),
          Option.map(explain),
          Option.getOrElse((): RuleError => ({ key: "unknown" }))
        )
      );
