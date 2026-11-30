import { Effect, Exit, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { headers } from "next/headers";

import { serverUrl } from "#api/server-url.ts";

const decodeClient = Schema.decodeUnknownEffect(
  Schema.Struct({ client_name: Schema.optionalKey(Schema.String) })
);

/**
 * The name an OAuth client registered with, as Better Auth tells the
 * signed-in visitor whose cookies are given, or none.
 */
export const clientNameEffect = Effect.fn("clientName")(
  function* clientName(cookie: string, clientId: string) {
    const client = yield* HttpClient.HttpClient;
    const base = (yield* serverUrl).replace(/\/+$/u, "");

    // Better Auth's OAuth provider: what a client shows of itself.
    const response = yield* client.execute(
      HttpClientRequest.get(`${base}/api/auth/oauth2/public-client`).pipe(
        HttpClientRequest.setUrlParam("client_id", clientId),
        HttpClientRequest.setHeader("cookie", cookie)
      )
    );

    const described = yield* decodeClient(yield* response.json);

    return Option.fromUndefinedOr(described.client_name);
  },
  Effect.timeout("5 seconds"),
  Effect.provide(FetchHttpClient.layer)
);

/**
 * For Server Components: the client's name, or none when it has none or
 * reading it failed, which is logged; the page then names it generically.
 */
export const clientName = async (
  clientId: string
): Promise<Option.Option<string>> => {
  const incoming = await headers();
  const cookie = incoming.get("cookie");

  if (cookie === null) {
    return Option.none();
  }

  const read = await Effect.runPromiseExit(
    clientNameEffect(cookie, clientId).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning("An OAuth client could not be read", cause)
      )
    )
  );

  return Exit.isSuccess(read) ? read.value : Option.none();
};
