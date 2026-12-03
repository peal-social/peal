import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { emailAssets } from "peal-emails";

/**
 * `GET /api/email-assets/<name>`: the pictures the emails show (the
 * letterhead's `PUBLIC_URL/api/email-assets`), from `peal-emails`. Names
 * are for ever, so each answer may be cached a year; an unknown name is 404.
 */
export const EmailAssetRoutes = HttpRouter.add(
  "GET",
  "/api/email-assets/*",
  Effect.map(HttpServerRequest, (request) => {
    const name = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname.replace(/^\/api\/email-assets\//u, ""),
    );
    const asset = emailAssets.get(name);
    return asset === undefined
      ? HttpServerResponse.empty({ status: 404 })
      : HttpServerResponse.uint8Array(asset.bytes, {
          contentType: asset.contentType,
          headers: { "cache-control": "public, max-age=31536000, immutable" },
        });
  }),
);
