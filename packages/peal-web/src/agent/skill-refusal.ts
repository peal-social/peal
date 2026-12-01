import { Cause, Exit, Option, Schema } from "effect";

// Why a skill could not be saved or deleted, as the settings page says it:
// the agent model's refusals by their tag, a role that may not, or
// anything else (the network, an answer lost: `UnknownOutcome`).

/** What the settings page says of a failed save or delete. */
export type SkillProblem =
  | "forbidden"
  | "nameTaken"
  | "notFound"
  | "tooMany"
  | "unexpected";

const byTag = new Map<string, SkillProblem>([
  ["MissingPermission", "forbidden"],
  ["NameTaken", "nameTaken"],
  ["PersonRequired", "forbidden"],
  ["SkillNotFound", "notFound"],
  ["TooManySkills", "tooMany"],
]);

const decodeTagged = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String })
);

/** What an exit that failed says to the person; null for a success. */
export const skillProblemOf = <A, E>(
  exit: Exit.Exit<A, E>
): SkillProblem | null => {
  if (Exit.isSuccess(exit)) {
    return null;
  }

  return Cause.findErrorOption(exit.cause).pipe(
    Option.flatMap(decodeTagged),
    Option.flatMap(({ _tag }) => Option.fromUndefinedOr(byTag.get(_tag))),
    Option.getOrElse((): SkillProblem => "unexpected")
  );
};
