import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import { blueskySettings } from "./BlueskySettings.ts";
import { blueskyPaths, clientMetadataOf, jwksOf } from "./OAuth.ts";

/**
 * Bluesky's OAuth client documents, which Bluesky's servers read without a
 * sign-in: the client's metadata at its id
 * (`/api/channels/oauth/bluesky/client-metadata.json`) and its public keys
 * (`jwks.json`), where the operator runs a confidential client
 * (`BLUESKY_CLIENT_KEYS`). Without one, neither path is served. The
 * addresses are the old server's: the client id names the metadata's, and
 * a session renews under the client id it was issued to.
 */
export const BlueskyClientRoutes = blueskySettings.pipe(
  Effect.orDie,
  Effect.map((settings) => {
    const oauth = settings.oauth;
    if (oauth?.mode._tag !== "confidential") return Layer.empty;
    const cached = { headers: { "cache-control": "public, max-age=600" } };
    return HttpRouter.addAll([
      HttpRouter.route(
        "GET",
        blueskyPaths.metadata,
        Effect.succeed(HttpServerResponse.jsonUnsafe(clientMetadataOf(oauth), cached)),
      ),
      HttpRouter.route(
        "GET",
        blueskyPaths.jwks,
        Effect.succeed(HttpServerResponse.jsonUnsafe(jwksOf(oauth.mode), cached)),
      ),
    ]);
  }),
  Layer.unwrap,
);
