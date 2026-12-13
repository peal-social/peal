import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { AppLinks } from "./AppLinks.ts";
import { DigestLinks } from "./DigestLinks.ts";
import { unsubscribePath } from "./MailerLive.ts";

// Never cached, never indexed: the address is a capability.
const kept = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };

const tokenOf = (url: string) =>
  decodeURIComponent(new URL(url, "http://localhost").pathname.slice(unsubscribePath.length));

/**
 * Turns the token's holder's weekly digest off, for the token's
 * generation: `StopDigest` on the notifications model's internal Api, as
 * the system, with a command id named after the person and the
 * generation, so a client that posts twice stops it once. True when the
 * token is good; a good token of an older generation stops nothing, as
 * the model decides.
 */
export const unsubscribe = Effect.fn("Notifications.unsubscribe")(function* (token: string) {
  const links = yield* DigestLinks;
  const holder = yield* links.read(token);
  if (Option.isNone(holder)) return false;
  const { userId, generation } = holder.value;
  const notifications = yield* NotificationsInternalApi.Client;
  yield* notifications
    .StopDigest(
      { userId, generation },
      { commandId: `stop-digest:${userId}:${String(generation)}` },
    )
    .pipe(Effect.orDie);

  return true;
});

/**
 * The weekly digest's `List-Unsubscribe` address, outside the public API,
 * without credentials, as a mail client calls it (RFC 8058): a POST, which
 * mail clients send with `List-Unsubscribe=One-Click`, turns the digest
 * off (200), or answers 404 to a token that is not good. A GET, as a link
 * opened in a browser or fetched ahead by a mail scanner, changes nothing
 * and sends the reader to the web app, whose settings hold the choices.
 * The path holds a capability: the wiring keeps it out of traces and logs,
 * as the former server did.
 */
export const UnsubscribeRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    `${unsubscribePath}*`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const done = yield* unsubscribe(tokenOf(request.url));

      return HttpServerResponse.empty({ headers: kept, status: done ? 200 : 404 });
    }),
  ),
  HttpRouter.add(
    "GET",
    `${unsubscribePath}*`,
    Effect.gen(function* () {
      const links = yield* AppLinks;

      return HttpServerResponse.empty({
        headers: { ...kept, location: links.page("/", "en") },
        status: 302,
      });
    }),
  ),
);
