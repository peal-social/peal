import { Cause, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

// What a screen says when a model or the session refuses: each refusal by
// its tag, as the model declares it (`InvitationTaken`, `LastOwner`…), its
// words under `Refusals` in the catalogues. A tag the catalogues do not
// name reads as the generic refusal; a lost answer offers to try again
// with the same command id (`UnknownOutcome`).

/** The refusals the catalogues word, by tag. */
export const wordedRefusals = [
  "AlreadyMember",
  "InvalidClickRange",
  "InvalidCursor",
  "InvalidExpiry",
  "InvitationNotFound",
  "InvitationTaken",
  "KeyNotFound",
  "KeyTaken",
  "LastOwner",
  "MemberNotFound",
  "MissingPermission",
  "NoRoom",
  "NotSignedIn",
  "PermissionNotGrantable",
  "PersonRequired",
  "SecondFactorRequired",
  "SecondStepRequired",
  "SlugTaken",
  "TooManyInvitations",
  "Unauthorized",
  "WorkspaceExists",
  "WorkspaceNotFound",
] as const;

export type WordedRefusal = (typeof wordedRefusals)[number];

/** What a screen shows of a failed call. */
export type Refusal =
  | { readonly _tag: "Refused"; readonly key: WordedRefusal | "generic" }
  | { readonly _tag: "Unknown"; readonly commandId: string };

const decodeUnknown = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.Literal("UnknownOutcome"),
    commandId: Schema.String,
  })
);

const decodeWorded = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.Literals(wordedRefusals) })
);

/** The refusal a failed call's cause is, for the screen to word. */
export const refusalOf = (cause: Cause.Cause<unknown>): Refusal => {
  const failure = Option.getOrUndefined(Cause.findErrorOption(cause));

  return Option.match(decodeUnknown(failure), {
    onNone: () => ({
      _tag: "Refused",
      key: Option.match(decodeWorded(failure), {
        onNone: () => "generic",
        onSome: ({ _tag }) => _tag,
      }),
    }),
    onSome: ({ commandId }) => ({ _tag: "Unknown", commandId }),
  });
};

/** The refusal of a failed atom's result, if it failed. */
export const refusalOfResult = <A, E>(
  result: AsyncResult.AsyncResult<A, E>
): Option.Option<Refusal> =>
  AsyncResult.isFailure(result)
    ? Option.some(refusalOf(result.cause))
    : Option.none();
