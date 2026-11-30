import * as Domain from "@alchemy.run/domain";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { clientsAt, serverRpcPath } from "#api/domain.ts";
import type { DomainClients } from "#api/domain.ts";
import { serverUrl } from "#api/server-url.ts";

// The domain models' clients as the web app's server reaches them while it
// renders a page: the HTTP protocol (`Domain.protocolHttp`), straight to
// the server at PEAL_API_URL, each request carrying the visitor's cookie,
// which the server's session reads. Only reads go this way: a command is
// the browser's, with its `Origin`.

/** An HTTP client that sends the visitor's cookie with every request. */
const withCookie = (cookie: string) =>
  Layer.effect(
    HttpClient.HttpClient,
    HttpClient.HttpClient.pipe(
      Effect.map((client) =>
        HttpClient.mapRequest(
          client,
          HttpClientRequest.setHeader("cookie", cookie)
        )
      )
    )
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Every client, for one request of the app's server, as its visitor. */
export const serverClients = (
  cookie: string
): Layer.Layer<DomainClients, unknown> =>
  Layer.unwrap(
    Effect.gen(function* clientsOfServer() {
      const base = (yield* serverUrl).replace(/\/+$/u, "");

      return clientsAt((name) =>
        Domain.protocolHttp(`${base}${serverRpcPath(name)}`)
      );
    })
  ).pipe(Layer.provide(withCookie(cookie)));
