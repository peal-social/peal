import { Credentials } from "@distilled.cloud/discord/Credentials";
import { Retry } from "@distilled.cloud/discord/Retry";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { type SdkFailure, sdkFailureOf } from "../SdkFailure.ts";
import { type Limits, withLimits, withSdk } from "../SdkHttp.ts";

// What the Discord adapter shares of a channel's webhook
// (docs.discord.com/developers/resources/webhook): how a member's address
// names it, how Peal keeps it, how the SDK (`@distilled.cloud/discord`)
// is called with it, and how Discord's refusals read. A webhook's token is
// in its address's path: nothing here keeps an address, `withSdk` opens no
// span, and every failure is read into a refusal of Peal's at once.

/** Where Discord's API is: version 10 on `discord.com`, a fake in tests. */
export const defaultDiscordApi = "https://discord.com/api/v10";

/** The User-Agent Discord asks of API clients ("DiscordBot ($url, $versionNumber)"). */
export const userAgent = "DiscordBot (https://github.com/peal-social/peal, 1.0)";

/** A webhook: its id and token. */
export interface Webhook {
  readonly id: string;
  readonly token: string;
}

// A webhook's address as Discord hands it out ("Copy Webhook URL"), on the
// older domain and the test builds too, with or without the API's version.
// Nothing else (no user, port, query or other host), so a token pasted
// for another site is never sent anywhere.
const addressPattern =
  /^https:\/\/(?:(?:canary|ptb)\.)?(?:discord\.com|discordapp\.com)\/api(?:\/v\d{1,2})?\/webhooks\/(?<id>\d{1,20})\/(?<token>[\w-]{1,256})\/?$/iu;

/** The webhook an address a member pasted names, if it is one. */
export const webhookOfAddress = (address: string): Option.Option<Webhook> => {
  const groups = addressPattern.exec(address.trim())?.groups;
  const id = groups?.["id"];
  const token = groups?.["token"];
  return id === undefined || token === undefined ? Option.none() : Option.some({ id, token });
};

// The secret a social account keeps: `<id>/<token>`.
const secretPattern = /^(?<id>\d{1,20})\/(?<token>[\w-]{1,256})$/u;

/** The secret kept for a webhook. */
export const secretOf = (webhook: Webhook) => `${webhook.id}/${webhook.token}`;

/** The webhook a kept secret names, if it is one. */
export const webhookOfSecret = (secret: string): Option.Option<Webhook> => {
  const groups = secretPattern.exec(secret)?.groups;
  const id = groups?.["id"];
  const token = groups?.["token"];
  return id === undefined || token === undefined ? Option.none() : Option.some({ id, token });
};

// The SDK always sends `Authorization` from its credentials; a webhook
// call takes none, and Discord refuses a bad one, so it is taken off the
// request before it leaves (the token in the path is the credential).
const withoutAuthorization = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.updateService(call, HttpClient.HttpClient, (client) =>
    HttpClient.mapRequest(client, (request) =>
      request.pipe(
        HttpClientRequest.removeHeader("authorization"),
        HttpClientRequest.setHeader("user-agent", userAgent),
      ),
    ),
  );

/** Runs one SDK webhook call at `api`, failing with how it failed. */
export const onWebhook =
  (http: PlatformHttp["Service"], api: string, limits: Partial<Limits> = {}) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      withoutAuthorization,
      withSdk(
        { credentials: Credentials, retry: Retry },
        { token: Redacted.make(""), tokenType: "Bot", apiBaseUrl: api },
      ),
      withLimits(limits),
      Effect.provideService(PlatformHttp, http),
      Effect.mapError(sdkFailureOf),
    );

/** Discord's JSON error codes Peal tells apart (docs.discord.com/developers/topics/opcodes-and-status-codes). */
export const codes = {
  unknownMessage: 10_008,
  unknownWebhook: 10_015,
  requestTooLarge: 40_005,
  invalidWebhookToken: 50_027,
  fileTooLarge: 50_045,
  forumNeedsThread: 220_001,
  threadsOnlyInForums: 220_003,
} as const;

const ErrorBody = Schema.Struct({ code: Schema.Finite });
const RateLimitBody = Schema.Struct({ retry_after: Schema.Finite });

/** Discord's own error number in a refusal, if the answer is Discord's. */
export const codeOf = (
  failure: Extract<SdkFailure, { readonly _tag: "Answered" }>,
): number | null => {
  const fromBody = Schema.decodeUnknownOption(ErrorBody)(failure.body);
  if (Option.isSome(fromBody)) return fromBody.value.code;
  const number = failure.code === null ? Number.NaN : Number(failure.code);
  return Number.isFinite(number) ? number : null;
};

/**
 * A refusal Discord answered, from its status and its JSON code, never its
 * message: an unknown webhook or an invalid token (on a 401, 403 or 404)
 * is the token's, the webhook deleted, and nothing renews it; 429 a rate
 * limit; a request or file too large the media's; a forum's post without
 * a title, or a title on a channel that is no forum, what was sent; any
 * other 4xx with Discord's JSON `discord<code>`. Null for what is left (a
 * 5xx, an answer that is not Discord's): the caller decides.
 */
export const refusalOf = (failure: Extract<SdkFailure, { readonly _tag: "Answered" }>) => {
  if (failure.status === 429) {
    const wait = Schema.decodeUnknownOption(RateLimitBody)(failure.body);
    return RateLimited.make({
      code: null,
      retryAfterMillis: Option.isSome(wait)
        ? Math.ceil(wait.value.retry_after * 1000)
        : failure.retryAfterMillis,
    });
  }
  if (failure.status >= 500) return null;
  const code = codeOf(failure);
  if (code === null) return null;
  if (
    (failure.status === 401 || failure.status === 403 || failure.status === 404) &&
    (code === codes.unknownWebhook || code === codes.invalidWebhookToken)
  ) {
    return TokenRefused.make();
  }
  return Match.value(code).pipe(
    Match.whenOr(codes.requestTooLarge, codes.fileTooLarge, () =>
      MediaRefused.make({ code: "tooLarge" }),
    ),
    Match.when(codes.forumNeedsThread, () =>
      ContentRefused.make({ code: "forumThreadNameRequired" }),
    ),
    Match.when(codes.threadsOnlyInForums, () =>
      ContentRefused.make({ code: "threadNameNotTaken" }),
    ),
    Match.orElse((other) => ContentRefused.make({ code: `discord${other}` })),
  );
};
