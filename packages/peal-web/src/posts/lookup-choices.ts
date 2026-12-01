import { Cause, Match, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

// What a field filled by a lookup offers on a channel: the values its
// platform answers for the account, read when the composer opens the
// channel's options (`#posts/lookups.ts`).

/** A value the account has, as the field's list shows it. */
export interface LookupChoice {
  readonly label: string;
  readonly value: string;
}

/**
 * Why the platform's answer could not be had: the channel is turned off
 * or must be reconnected, the platform asked to slow down or could not be
 * reached, or this server reads no such list (`unavailable`), where the
 * field takes the value typed.
 */
export type LookupFailure =
  | "disabled"
  | "rateLimited"
  | "reconnect"
  | "unavailable"
  | "unreachable";

/** The values a lookup field offers, or why it has none yet. */
export type LookupChoices =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly reason: LookupFailure }
  | {
      readonly _tag: "loaded";
      readonly choices: readonly LookupChoice[];
      /** The account has more than the composer read. */
      readonly truncated: boolean;
    };

/** Every page read of a lookup, as far as the composer goes. */
export interface LookupItems<Item> {
  readonly items: readonly Item[];
  /** Pages were left unread. */
  readonly truncated: boolean;
}

// The refusals the model's `Lookup` answers with, by their tags: the
// platform's (`LookupFailed`), or an account the workspace has that takes
// no posts now (`UnknownSocialAccounts`: one turned off, or waiting).
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal("LookupFailed"),
      reason: Schema.Literals([
        "notSupported",
        "unavailable",
        "rateLimited",
        "reconnectNeeded",
        "notFound",
      ]),
    }),
    Schema.Struct({ _tag: Schema.Literal("UnknownSocialAccounts") }),
    // The server's own routes (a TikTok creator): an account off or to
    // reconnect, the platform's wait, a platform this server has no
    // adapter for.
    Schema.Struct({
      _tag: Schema.Literal("CannotPost"),
      reason: Schema.Literals(["disabled", "reconnect"]),
    }),
    Schema.Struct({ _tag: Schema.Literal("RateLimited") }),
    Schema.Struct({ _tag: Schema.Literal("NotOffered") }),
  ])
);

const byReason = {
  notFound: "unreachable",
  notSupported: "unavailable",
  rateLimited: "rateLimited",
  reconnectNeeded: "reconnect",
  unavailable: "unreachable",
} as const satisfies Record<string, LookupFailure>;

/** Why a lookup failed, from its failure. */
export const lookupFailureOf = (cause: Cause.Cause<unknown>): LookupFailure =>
  Cause.findErrorOption(cause).pipe(
    Option.flatMap(decodeRefusal),
    Option.match({
      onNone: (): LookupFailure => "unreachable",
      onSome: (refusal): LookupFailure =>
        Match.valueTags(refusal, {
          CannotPost: ({ reason }): LookupFailure => reason,
          LookupFailed: ({ reason }): LookupFailure => byReason[reason],
          NotOffered: (): LookupFailure => "unavailable",
          RateLimited: (): LookupFailure => "rateLimited",
          UnknownSocialAccounts: (): LookupFailure => "disabled",
        }),
    })
  );

/** The choices a lookup's result gives, each item shown by `choiceOf`. */
export const choicesOf = <Item>(
  result: AsyncResult.AsyncResult<LookupItems<Item>, unknown>,
  choiceOf: (item: Item) => LookupChoice
): LookupChoices => {
  if (AsyncResult.isSuccess(result)) {
    return {
      _tag: "loaded",
      choices: result.value.items.map(choiceOf),
      truncated: result.value.truncated,
    };
  }

  return AsyncResult.isFailure(result)
    ? { _tag: "failed", reason: lookupFailureOf(result.cause) }
    : { _tag: "loading" };
};
