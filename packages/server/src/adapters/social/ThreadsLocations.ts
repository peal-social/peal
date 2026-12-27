import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SocialAdapterError } from "./SocialAdapter.ts";

const LOCATION_SEARCH_URL = "https://graph.threads.net/v1.0/location_search";
const MAX_PLACES = 10;
/** Meta's code for a call the app or the account has no permission for. */
const PERMISSION_DENIED_CODE = 10;

export interface ThreadsPlace {
  /** Where it is, to tell places with the same name apart. */
  readonly address: string;
  readonly id: string;
  readonly name: string;
}

const optionalText = Schema.optional(Schema.NullOr(Schema.String));

const SearchReply = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      address: optionalText,
      city: optionalText,
      country: optionalText,
      id: Schema.Union([Schema.String, Schema.Finite]),
      name: optionalText,
    }),
  ),
});

const ErrorReply = Schema.Struct({
  error: Schema.Struct({ code: Schema.optional(Schema.Finite) }),
});

const failure = (kind: SocialAdapterError["kind"], reason: string) =>
  new SocialAdapterError({ kind, platform: "threads", reason });

const unreachable = failure("pre_publish_error", "Threads didn't answer. Try the search again.");

const refusal = (status: number, code: number | undefined) => {
  if (status === 401 || code === 190) {
    return failure(
      "auth_expired",
      "Threads signed this account out. Reconnect it, then try again.",
    );
  }

  return code === PERMISSION_DENIED_CODE
    ? failure(
        "content_rejected",
        "This account can't add places yet. Reconnect it and allow places. If it still doesn't work, Meta hasn't approved places for this app.",
      )
    : unreachable;
};

/**
 * Looks up places to tag, by name. The request is written here because the SDK sends the text as
 * `query`, which Threads refuses: it only knows `q`.
 */
export const searchThreadsPlaces = (
  httpClient: HttpClient.HttpClient,
  accessToken: Redacted.Redacted<string>,
  text: string,
): Effect.Effect<readonly ThreadsPlace[], SocialAdapterError> =>
  Effect.gen(function* () {
    const response = yield* httpClient
      .execute(
        HttpClientRequest.get(LOCATION_SEARCH_URL).pipe(
          HttpClientRequest.setUrlParams({ fields: "id,name,address,city,country", q: text }),
          HttpClientRequest.bearerToken(accessToken),
        ),
      )
      .pipe(Effect.mapError(() => unreachable));

    if (response.status < 200 || response.status >= 300) {
      const maybeReply = yield* HttpClientResponse.schemaBodyJson(ErrorReply)(response).pipe(
        Effect.option,
      );

      return yield* refusal(
        response.status,
        Option.getOrUndefined(Option.map(maybeReply, ({ error }) => error.code)),
      );
    }

    const { data } = yield* HttpClientResponse.schemaBodyJson(SearchReply)(response).pipe(
      Effect.mapError(() => unreachable),
    );

    return data.slice(0, MAX_PLACES).map(({ address, city, country, id, name }) => ({
      address: [address, city, country]
        .filter((part) => part !== undefined && part !== null && part.length > 0)
        .join(", "),
      id: String(id),
      name: name ?? String(id),
    }));
  });
