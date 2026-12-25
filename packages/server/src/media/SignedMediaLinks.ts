import * as Clock from "effect/Clock";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { isUnverifiedTikTokPullUrl } from "../adapters/social/TikTokAdapter.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { stripTrailingSlashes, timingSafeEqualHex } from "../shared/ServerHelpers.ts";
import { hasS3Credentials } from "./MediaStorage.ts";

/** Where TikTok reads the photos of a private bucket, on Peal's own domain. */
export const SIGNED_MEDIA_PATH = "/api/media/signed";

/** TikTok gives a download an hour from its start, and may start it some time after the post is sent. */
export const SIGNED_MEDIA_TTL_SECONDS = 2 * 60 * 60;

type LinkConfig = Pick<
  ServerConfigValues,
  "apiUrl" | "authSecret" | "s3AccessKeyId" | "s3PublicBaseUrl" | "s3SecretAccessKey"
>;

interface MediaLink {
  readonly expiresAtSeconds: number;
  readonly mediaAssetId: string;
  readonly workspaceId: string;
}

const utf8Encoder = new TextEncoder();
const MacLayer = Mac.layerWebCrypto.pipe(Layer.provideMerge(SecureRandom.layerWebCrypto));
const LinkMessageJson = Schema.fromJsonString(
  Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.Finite]),
);

const signatureOf = (
  config: Pick<LinkConfig, "authSecret">,
  { expiresAtSeconds, mediaAssetId, workspaceId }: MediaLink,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(
      Mac.hmacSha256,
      utf8Encoder.encode(Redacted.value(config.authSecret)),
    );
    const message = yield* Schema.encodeEffect(LinkMessageJson)([
      "peal/media-link/v1",
      workspaceId,
      mediaAssetId,
      expiresAtSeconds,
    ]);

    const tag = yield* mac.sign(key, utf8Encoder.encode(message));

    return Buffer.from(tag).toString("hex");
  }).pipe(Effect.provide(MacLayer), Effect.orDie);

/**
 * The address signed links start with, or `null` when TikTok reads photos from the storage's own
 * public address. TikTok only reads from a domain verified for its app, which a storage provider's
 * domain never is, and it doesn't follow redirects. So Peal hands the file over itself.
 */
export const signedMediaBaseUrl = (config: LinkConfig): string | null => {
  const hasOwnAddress = Option.exists(
    config.s3PublicBaseUrl,
    (url) => url.trim().length > 0 && !isUnverifiedTikTokPullUrl(url),
  );

  return hasOwnAddress || !hasS3Credentials(config) || !config.apiUrl.startsWith("https://")
    ? null
    : `${stripTrailingSlashes(config.apiUrl)}${SIGNED_MEDIA_PATH}`;
};

/** A link anyone holding it can read one file from, until it expires. `null` as above. */
export const signMediaLink = (
  config: LinkConfig,
  file: Omit<MediaLink, "expiresAtSeconds">,
): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    const baseUrl = signedMediaBaseUrl(config);
    if (baseUrl === null) {
      return null;
    }
    const nowMs = yield* Clock.currentTimeMillis;
    const expiresAtSeconds = Math.floor(nowMs / 1000) + SIGNED_MEDIA_TTL_SECONDS;
    const signature = yield* signatureOf(config, { ...file, expiresAtSeconds });

    return [
      baseUrl,
      encodeURIComponent(file.workspaceId),
      encodeURIComponent(file.mediaAssetId),
      String(expiresAtSeconds),
      signature,
    ].join("/");
  });

/** Whether Peal signed this link and it hasn't expired. */
export const isSignedMediaLinkValid = (
  config: Pick<LinkConfig, "authSecret">,
  link: Omit<MediaLink, "expiresAtSeconds"> & {
    readonly expiresAt: string;
    readonly signature: string;
  },
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const { expiresAt, signature, ...file } = link;
    if (!/^\d{1,12}$/u.test(expiresAt)) {
      return false;
    }
    const expiresAtSeconds = Number(expiresAt);
    const nowMs = yield* Clock.currentTimeMillis;
    const expected = yield* signatureOf(config, { ...file, expiresAtSeconds });

    return nowMs < expiresAtSeconds * 1000 && timingSafeEqualHex(expected, signature);
  });
