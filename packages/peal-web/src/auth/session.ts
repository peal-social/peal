import { Effect, Exit, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { headers } from "next/headers";
import { cache } from "react";

import { serverUrl } from "#api/server-url.ts";
import { meOf, SessionAnswer } from "#auth/me.ts";
import type { Me } from "#auth/me.ts";

export type { Me } from "#auth/me.ts";

const decodeSession = Schema.decodeUnknownEffect(SessionAnswer);

/**
 * The signed-in person, from Better Auth's `GET /api/auth/get-session`
 * with the visitor's cookies, or none. Server code reaches the server at
 * PEAL_API_URL, not through the proxy.
 */
export const currentUserEffect = Effect.fn("currentUser")(
  function* currentUser(cookie: string) {
    const client = yield* HttpClient.HttpClient;
    const base = (yield* serverUrl).replace(/\/+$/u, "");

    const response = yield* client.execute(
      HttpClientRequest.get(`${base}/api/auth/get-session`).pipe(
        // Read fresh, not from the session's cookie cache, which keeps the
        // active workspace as it was for five minutes after it changes.
        HttpClientRequest.setUrlParam("disableCookieCache", "true"),
        HttpClientRequest.setHeader("cookie", cookie)
      )
    );

    // A banned person, like one signed out, sees the public pages.
    if (response.status === 401 || response.status === 403) {
      return Option.none<Me>();
    }

    return meOf(yield* decodeSession(yield* response.json));
  },
  Effect.timeout("5 seconds"),
  Effect.provide(FetchHttpClient.layer)
);

/**
 * The person, or none when reading them failed, which is logged: for what
 * every page shows, so that the server being down leaves the pages up.
 */
export const orSignedOut = <E, R>(
  user: Effect.Effect<Option.Option<Me>, E, R>
) =>
  user.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("The signed-in user could not be read", cause).pipe(
        Effect.as(Option.none<Me>())
      )
    )
  );

/** The request's cookie header, if it has one. */
export const requestCookie = async (): Promise<string | null> => {
  const incoming = await headers();

  return incoming.get("cookie");
};

// Read once per request, however many components ask; each decides what a
// failure means.
const readCurrentUser = cache(async () => {
  const cookie = await requestCookie();

  return cookie === null
    ? Exit.succeed(Option.none<Me>())
    : await Effect.runPromiseExit(currentUserEffect(cookie));
});

/**
 * For Server Components: the person the request's cookies sign in, if any.
 * Fails when the session could not be read.
 */
export const currentUser = async (): Promise<Option.Option<Me>> =>
  await Effect.runPromise(await readCurrentUser());

/**
 * For the frame, on every page: the same person, or none when reading the
 * session fails, so the page still renders, with a way to sign in.
 */
export const currentUserOrNone = async (): Promise<Option.Option<Me>> =>
  await Effect.runPromise(orSignedOut(await readCurrentUser()));
