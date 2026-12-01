import { DateTime, Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { serverUrl } from "#api/server-url.ts";

/** The Meta apps whose users may ask Peal to delete their data. */
export type MetaApp = "facebook" | "instagram" | "threads";

/**
 * What a data deletion request's status page shows: the request, as plain
 * values a client component takes; none with this code; or the server not
 * answering.
 */
export type DeletionLookup =
  | {
      readonly _tag: "found";
      readonly app: MetaApp;
      readonly channelsDeleted: number;
      /** When it was done, in milliseconds since the epoch. */
      readonly completedAt: number;
      readonly confirmationCode: string;
    }
  | { readonly _tag: "notFound" }
  | { readonly _tag: "unavailable" };

const StatusSchema = Schema.Struct({
  app: Schema.Literals(["facebook", "instagram", "threads"]),
  accountsRemoved: Schema.Int,
  completedAt: Schema.DateTimeUtcFromString,
  confirmationCode: Schema.String,
});

const decodeStatus = Schema.decodeUnknownEffect(StatusSchema);

const notFound: DeletionLookup = { _tag: "notFound" };

const unavailable: DeletionLookup = { _tag: "unavailable" };

/**
 * The request with this confirmation code, from the server's
 * `GET /api/data-deletion/requests/:code`. Nobody signs in for it: Meta
 * links the user here. Server code reaches the server at PEAL_API_URL.
 */
export const lookUpDeletion = Effect.fn("lookUpDeletion")(
  function* lookUpDeletion(code: string) {
    const base = (yield* serverUrl).replace(/\/+$/u, "");
    const client = yield* HttpClient.HttpClient;

    const response = yield* client.execute(
      HttpClientRequest.get(
        `${base}/api/data-deletion/requests/${encodeURIComponent(code)}`
      )
    );

    if (response.status === 404) {
      return notFound;
    }

    const status = yield* decodeStatus(yield* response.json);

    return {
      _tag: "found",
      app: status.app,
      channelsDeleted: status.accountsRemoved,
      completedAt: DateTime.toEpochMillis(status.completedAt),
      confirmationCode: status.confirmationCode,
    } satisfies DeletionLookup;
  },
  Effect.timeout("5 seconds"),
  Effect.provide(FetchHttpClient.layer),
  Effect.catchCause((cause) =>
    Effect.logWarning("A data deletion status could not be read", cause).pipe(
      Effect.as(unavailable)
    )
  )
);
