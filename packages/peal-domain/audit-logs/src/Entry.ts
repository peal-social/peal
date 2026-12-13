import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

// The values one audit log is made of: what was done (`action`), who did it
// (`actor`), what it acted on (`targets`), how it ended (`result`, with its
// `reason`), and through which surface.

/**
 * What was done: a command of a member-facing Api, as
 * `<domain>.<command>` in camelCase (`shortLinks.chooseDefault`), the
 * dotted form Peal already keeps its operations in.
 */
export const Action = Schema.String.check(
  Schema.isPattern(/^[a-z][A-Za-z\d]*(?:\.[a-z][A-Za-z\d]*)+$/u),
);
export type Action = typeof Action.Type;

const camel = (words: ReadonlyArray<string>) =>
  words
    .map(
      (word, i) =>
        (i === 0 ? word.charAt(0).toLowerCase() : word.charAt(0).toUpperCase()) + word.slice(1),
    )
    .join("");

/** The action a command of an Api is: `short-links` and `ChooseDefault` make `shortLinks.chooseDefault`. */
export const actionOf = (apiName: string, command: string): string =>
  `${camel(apiName.split("-"))}.${camel([command])}`;

/** How it ended: `success`, or `failure` with the reason in `reason`. */
export const EntryResult = Schema.Literals(["success", "failure"]);
export type EntryResult = typeof EntryResult.Type;

/**
 * Why it failed: the tag of the rejection that refused it. Null on a
 * success, and on a failure of the server's own, which refused nothing.
 */
export const Reason = Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Za-z]\w{0,99}$/u)));
export type Reason = typeof Reason.Type;

/** Who did it: a member (`user`, by user id) or an API key (`apiKey`, by its id). */
export const EntryActor = Schema.Struct({
  type: Schema.Literals(["user", "apiKey"]),
  id: Schema.NonEmptyString,
});
export type EntryActor = typeof EntryActor.Type;

/**
 * The surface the call came through, as the server's entry route says it:
 * the public API (`api`), the Domain protocol the CLI speaks (`rpc`), the
 * MCP endpoint (`mcp`), or the server's own code (`internal`). Persisted
 * names: add, never rename.
 */
export const Surface = Schema.Literals(["api", "rpc", "mcp", "internal"]);
export type Surface = typeof Surface.Type;

const targetType = /^[a-z][A-Za-z\d]{0,63}$/u;
const targetId = /^[\w-]{1,128}$/u;

/** One thing a command acted on: its type (`post`, `link`) and its id. */
export const Target = Schema.Struct({
  type: Schema.String.check(Schema.isPattern(targetType)),
  id: Schema.String.check(Schema.isPattern(targetId)),
});
export type Target = typeof Target.Type;

/** What a command acted on, in the order its input names them. */
export const Targets = Schema.Array(Target);
export type Targets = typeof Targets.Type;

// The fields whose type is not their name without `Id`. `accountId` is the social accounts model's own name for its account.
const typeByField = new Map<string, string>([
  ["code", "link"],
  ["targetId", "postTarget"],
  ["accountId", "socialAccount"],
]);

/**
 * What a command acted on, from its input, by field name: `code` is a
 * `link`, `targetId` a `postTarget`, `accountId` a `socialAccount`, and any other `<type>Id` field a
 * `<type>` (`workspaceId` a `workspace`, `postId` a `post`). A field that
 * names nothing (`byDefault`), or a value that is no id (too long, or
 * holding other characters), is left out, as a field holds whatever its
 * sender wrote.
 */
export const targetsOf = <T extends Readonly<Record<string, unknown>>>(input: T): Targets =>
  Object.entries(input).flatMap(([field, value]) => {
    const type = typeByField.get(field) ?? (field.endsWith("Id") ? field.slice(0, -2) : undefined);
    return type !== undefined &&
      targetType.test(type) &&
      Predicate.isString(value) &&
      targetId.test(value)
      ? [{ type, id: value }]
      : [];
  });
