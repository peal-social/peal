import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InboxRefused, type Sending } from "../Inbox/InboxPlatforms.ts";
import type { Outcome } from "./Adapter.ts";
import type { NoAnswer, PlatformAnswer } from "./PlatformHttp.ts";
import { RateLimited } from "./Refusal/RateLimited.ts";
import { Unavailable } from "./Refusal/Unavailable.ts";

// What every adapter does with an exchange: bodies in and out, and the
// two rules that never change. A call that changes something and got no
// answer may have gone through: it is unknown, never a refusal. Anything
// else that went unanswered (a read, an upload nothing uses yet) is the
// platform being unavailable, which changes nothing and marks nothing.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A JSON body, with its content type. */
export const json = (value: unknown) => ({
  body: encoder.encode(JSON.stringify(value)),
  headers: { "content-type": "application/json", accept: "application/json" },
});

/** A form body (`application/x-www-form-urlencoded`), with its content type. */
export const form = (fields: Readonly<Record<string, string>>) => ({
  body: encoder.encode(new URLSearchParams(fields).toString()),
  headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
});

/** An answer's body read as `schema`: none when it cannot be read so. */
export const bodyAs =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (answer: PlatformAnswer): Option.Option<A> => {
    try {
      return Schema.decodeUnknownOption(schema)(JSON.parse(decoder.decode(answer.body)));
    } catch {
      return Option.none();
    }
  };

/** The answer's body read as `schema`, or the platform being unavailable. */
export const readAs =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (answer: PlatformAnswer): Effect.Effect<A, Unavailable> =>
    Effect.fromOption(bodyAs(schema)(answer), () => Unavailable.make({ code: "unreadableAnswer" }));

/** No answer to a read, an upload or a sign-in: the platform is unavailable; nothing changed. */
export const unanswered = (noAnswer: NoAnswer) =>
  Unavailable.make({ code: noAnswer.reason ?? "noAnswer" });

/** No answer to the call that makes something: it may have gone through. */
export const unknownOutcome = (noAnswer: NoAnswer): Effect.Effect<Outcome, Unavailable> =>
  noAnswer.sent === "unsent"
    ? Effect.fail(unanswered(noAnswer))
    : Effect.succeed({ _tag: "Unknown", reason: "noResponse" });

/** An unconfirmed inbox send whose answer did not arrive. */
export const unconfirmedNoResponse: Sending = { _tag: "Unconfirmed", reason: "noResponse" };

/** No answer to an inbox send: unsent is unavailable, anything sent may have landed. */
export const unconfirmedSending = (noAnswer: NoAnswer): Effect.Effect<Sending, InboxRefused> =>
  noAnswer.sent === "unsent"
    ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
    : Effect.succeed(unconfirmedNoResponse);

/** Maps a transport, server, or answered failure on an inbox send into `Sending` or `InboxRefused`. */
export const sendingFailureOf = <A extends { readonly _tag: "Answered"; readonly status: number }>(
  failed:
    | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
    | { readonly _tag: "Unreadable" }
    | A,
  reasonOf: (answered: A) => Parameters<typeof InboxRefused.make>[0]["reason"],
): Effect.Effect<Sending, InboxRefused> => {
  if (failed._tag === "NoAnswer") return unconfirmedSending(failed.noAnswer);
  if (failed._tag === "Unreadable" || failed.status >= 500) {
    return Effect.succeed(unconfirmedNoResponse);
  }
  return Effect.fail(InboxRefused.make({ reason: reasonOf(failed) }));
};

/** Maps a transport, server, or answered failure on an inbox moderation or reaction action. */
export const actionFailureOf = <A extends { readonly _tag: "Answered"; readonly status: number }>(
  failed:
    | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
    | { readonly _tag: "Unreadable" }
    | A,
  treatGoneAsDone: boolean,
  reasonOf: (answered: A) => Parameters<typeof InboxRefused.make>[0]["reason"],
): Effect.Effect<void, InboxRefused> => {
  if (failed._tag !== "Answered" || failed.status >= 500) {
    return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
  }
  const reason = reasonOf(failed);
  return reason === "commentGone" && treatGoneAsDone
    ? Effect.void
    : Effect.fail(InboxRefused.make({ reason }));
};

/** How long a 429 asked to wait, from `Retry-After` in seconds or as a date. */
export const retryAfterMillis = (answer: PlatformAnswer, now: number): number | null => {
  const value = answer.headers["retry-after"];
  if (value === undefined) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
};

/** A 429 as a rate limit, a 5xx as the platform being down: the two answers no platform means as a refusal. */
export const outage = (answer: PlatformAnswer, now: number): RateLimited | Unavailable | null =>
  answer.status === 429
    ? RateLimited.make({ code: null, retryAfterMillis: retryAfterMillis(answer, now) })
    : answer.status >= 500
      ? Unavailable.make({ code: `http${answer.status}` })
      : null;
