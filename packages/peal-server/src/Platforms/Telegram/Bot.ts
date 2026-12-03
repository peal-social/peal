import { check, Credentials } from "@distilled.cloud/telegram/Credentials";
import { Retry } from "@distilled.cloud/telegram/Retry";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { platformRefusalCodes } from "peal-domain-publishing/Send/RefusalCodes";
import type { Outcome } from "../Adapter.ts";
import { unanswered } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { type SdkFailure, sdkFailureOf } from "../SdkFailure.ts";
import { type Limits, withLimits, withSdk } from "../SdkHttp.ts";

// How the Telegram adapter calls the Bot API's SDK
// (`@distilled.cloud/telegram`): with the member's bot's token, which the
// SDK puts in the path (`/bot<token>/<method>`), so nothing of a request's
// address is ever kept: `withSdk` opens no span and sends no trace, and
// every failure is read here as a status and Telegram's own
// `parameters`, never its `description`.

/** Where the Bot API is: `https://api.telegram.org`, a fake in tests. */
export const defaultTelegramApi = "https://api.telegram.org";

/** Whether the text has a bot token's shape (`<bot id>:<secret>`), checked before any call. */
export const isBotToken = (token: string): boolean => /^\d{1,20}:[\w-]{1,100}$/u.test(token);

// A token that is not a bot's: refused as Telegram refuses a bad token.
const notABotToken: SdkFailure = {
  _tag: "Answered",
  status: 401,
  code: null,
  body: undefined,
  retryAfterMillis: null,
};

/** Runs one SDK call with the bot's token at `api`, failing with how it failed. */
export const onBot =
  (http: PlatformHttp["Service"], api: string, token: string, limits: Partial<Limits> = {}) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    check({ token: Redacted.make(token), apiBaseUrl: api }).pipe(
      Effect.mapError(() => notABotToken),
      Effect.flatMap((checked) =>
        call.pipe(
          withSdk({ credentials: Credentials, retry: Retry }, checked),
          withLimits(limits),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError(sdkFailureOf),
        ),
      ),
    );

// "The group has been migrated to a supergroup with the specified identifier".
const Migrated = Schema.Struct({
  parameters: Schema.Struct({ migrate_to_chat_id: Schema.Number }),
});
const isMigrated = Schema.is(Migrated);

/**
 * A refusal Telegram answered, from its status (its `error_code`) and its
 * `parameters`: 401 (the token revoked) is the token's, which only
 * connecting again mends; 403 (the bot removed from the chat, or no longer
 * allowed to post there) is `cannotPost`, refused as sent: the token is
 * good, so renewing it mends nothing, and the member puts the bot back;
 * 429 a rate limit, for `retry_after`; a 400 with
 * `migrate_to_chat_id` `chatMigrated` (the group became a supergroup with
 * a new id); 413 a file too large; any other 4xx what was sent
 * (`telegram<code>`). A 5xx is null: the caller decides.
 */
export const refusalOf = (failure: Extract<SdkFailure, { readonly _tag: "Answered" }>) => {
  if (failure.status === 401) return TokenRefused.make();
  if (failure.status === 403) return ContentRefused.make({ code: platformRefusalCodes.cannotPost });
  if (failure.status === 429)
    return RateLimited.make({ code: null, retryAfterMillis: failure.retryAfterMillis });
  if (failure.status >= 500) return null;
  if (failure.status === 413) return MediaRefused.make({ code: "tooLarge" });
  if (failure.status === 400 && isMigrated(failure.body))
    return ContentRefused.make({ code: "chatMigrated" });
  return ContentRefused.make({ code: `telegram${failure.status}` });
};

/** A failed call that sends a message: no answer, a 5xx or an unreadable answer may follow a message sent. */
export const sendFailure = (
  failure: SdkFailure,
): Effect.Effect<Outcome, Exclude<ReturnType<typeof refusalOf>, null> | Unavailable> => {
  switch (failure._tag) {
    case "NoAnswer":
      return failure.noAnswer.sent === "unsent"
        ? Effect.fail(unanswered(failure.noAnswer))
        : Effect.succeed({ _tag: "Unknown", reason: "noResponse" });
    case "Unreadable":
      return Effect.succeed({ _tag: "Unknown", reason: "unreadableResponse" });
    case "Answered": {
      const refusal = refusalOf(failure);
      return refusal === null
        ? Effect.succeed({ _tag: "Unknown", reason: "noResponse" })
        : Effect.fail(refusal);
    }
  }
};

/** A failed call that changes nothing anyone sees yet, or is safe to make again: the platform unavailable, or its refusal. */
export const plainFailure = (failure: SdkFailure) => {
  switch (failure._tag) {
    case "NoAnswer":
      return unanswered(failure.noAnswer);
    case "Unreadable":
      return Unavailable.make({ code: "unreadableAnswer" });
    case "Answered":
      return refusalOf(failure) ?? Unavailable.make({ code: `http${failure.status}` });
  }
};

/** The status of an answered failure, if one came back. */
export const statusOf = (failure: SdkFailure): Option.Option<number> =>
  failure._tag === "Answered" ? Option.some(failure.status) : Option.none();
