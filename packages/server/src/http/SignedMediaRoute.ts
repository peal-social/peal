import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { fetchMediaBytes } from "../adapters/social/MediaFetch.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { isSafeMediaObjectKey, MediaStorage } from "../media/MediaStorage.ts";
import { isSignedMediaLinkValid, SIGNED_MEDIA_PATH } from "../media/SignedMediaLinks.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";

/** TikTok's own limit for one photo. */
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
/** TikTok may ask for all 35 photos of a post at once. Each is in memory while it is sent. */
const MAX_PHOTOS_AT_ONCE = 4;
const PHOTO_DOWNLOAD_TIMEOUT_MS = 60_000;

const notFound = HttpServerResponse.jsonUnsafe({ error: "Not found" }, { status: 404 });

/**
 * Hands a photo of a private bucket to whoever holds its signed link, which is how TikTok reads the
 * photos of a post. A bad link and a missing file get the same answer.
 */
export const addSignedMediaRoute = (router: HttpRouter.HttpRouter) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const storage = yield* MediaStorage;
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const slots = yield* Semaphore.make(MAX_PHOTOS_AT_ONCE);

    yield* router.add(
      "GET",
      `${SIGNED_MEDIA_PATH}/:workspaceId/:mediaAssetId/:expiresAt/:signature`,
      () =>
        Effect.gen(function* () {
          const {
            expiresAt = "",
            mediaAssetId = "",
            signature = "",
            workspaceId = "",
          } = yield* HttpRouter.params;
          const link = { expiresAt, mediaAssetId, signature, workspaceId };
          if (Option.isNone(maybePublicHttp) || !(yield* isSignedMediaLinkValid(config, link))) {
            return notFound;
          }

          const asset = yield* store.getMediaAsset(workspaceId, mediaAssetId);
          if (
            asset === null ||
            !asset.contentType.startsWith("image/") ||
            !isSafeMediaObjectKey(asset.objectKey, workspaceId)
          ) {
            return notFound;
          }

          const client = maybePublicHttp.value.clientWithPolicy({
            maxBytes: MAX_PHOTO_BYTES,
            timeoutMs: PHOTO_DOWNLOAD_TIMEOUT_MS,
          });
          const bytes = yield* storage.presignDownload(asset.objectKey).pipe(
            Effect.flatMap((url) =>
              fetchMediaBytes(client, "tiktok", url, { maxBytes: MAX_PHOTO_BYTES }),
            ),
            (download) => slots.withPermit(download),
          );

          return HttpServerResponse.uint8Array(bytes, {
            contentType: asset.contentType,
            headers: {
              "cache-control": "private, no-store",
              "content-security-policy": "default-src 'none'; sandbox",
              "x-content-type-options": "nosniff",
            },
          });
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not hand over a photo", { reason: error.reason }).pipe(
              Effect.as(HttpServerResponse.jsonUnsafe({ error: "Try again" }, { status: 503 })),
            ),
          ),
        ),
    );
  });
