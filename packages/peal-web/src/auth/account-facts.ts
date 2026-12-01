import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { cache } from "react";

import { serverUrl } from "#api/server-url.ts";
import { MeasurementChoiceSchema } from "#auth/measurement-choice.ts";
import { requestCookie } from "#auth/session.ts";

export { MeasurementChoiceSchema } from "#auth/measurement-choice.ts";

export type { StandingChoice } from "#auth/measurement-choice.ts";

/**
 * What the server says of the person's account beside the session
 * (`GET /api/me`): whether it has a password (an account a sign-in
 * provider made has none until they set one), and the measurement choice
 * that still stands, else null.
 */
export const AccountFactsSchema = Schema.Struct({
  hasPassword: Schema.Boolean,
  measurement: Schema.NullOr(MeasurementChoiceSchema),
});

export type AccountFacts = typeof AccountFactsSchema.Type;

const decode = Schema.decodeUnknownEffect(AccountFactsSchema);

/** `GET /api/me` with the visitor's cookie, from the app's server at PEAL_API_URL; none without a session. */
export const accountFactsEffect = Effect.fn("accountFacts")(
  function* accountFacts(cookie: string) {
    const client = yield* HttpClient.HttpClient;
    const base = (yield* serverUrl).replace(/\/+$/u, "");

    const response = yield* client.execute(
      HttpClientRequest.get(`${base}/api/me`).pipe(
        HttpClientRequest.setHeader("cookie", cookie)
      )
    );

    if (response.status === 401 || response.status === 403) {
      return Option.none<AccountFacts>();
    }

    return Option.some(yield* decode(yield* response.json));
  },
  Effect.timeout("5 seconds"),
  Effect.provide(FetchHttpClient.layer)
);

/**
 * For Server Components: what the server says of the person's account,
 * read once per request; none when nobody is signed in or reading it
 * failed, which is logged.
 */
export const accountFacts = cache(
  async (): Promise<Option.Option<AccountFacts>> => {
    const cookie = await requestCookie();

    if (cookie === null) {
      return Option.none();
    }

    return await Effect.runPromise(
      accountFactsEffect(cookie).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            "The account's facts could not be read",
            cause
          ).pipe(Effect.as(Option.none<AccountFacts>()))
        )
      )
    );
  }
);
