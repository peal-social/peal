import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MediaType } from "./MediaType.ts";
import { Login, PlatformName } from "./PlatformName.ts";

/** One of the workspace's social accounts that takes posts, as the social accounts model knows it. */
export const KnownSocialAccount = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: PlatformName,
  login: Schema.NullOr(Login),
  // The name it shows under (the workspace's, its display name, its handle), when known: for a review page.
  name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});
export type KnownSocialAccount = typeof KnownSocialAccount.Type;

/** One of the workspace's files, ready to be sent, as the media model knows it. */
export const KnownFile = Schema.Struct({
  assetId: MediaAssetId,
  type: MediaType,
  byteSize: Schema.Int,
  durationMs: Schema.NullOr(Schema.Int),
  width: Schema.NullOr(Schema.Int),
  height: Schema.NullOr(Schema.Int),
});
export type KnownFile = typeof KnownFile.Type;

/**
 * What the social accounts and media models know of the social accounts and files a
 * post names: each social account the workspace has connected and that takes
 * posts, with its platform, and each file of the workspace's that is ready.
 * One the post names and this leaves out is not the workspace's, or is
 * gone. The rules a platform sets are checked against it when the post
 * gets its time.
 */
export const Facts = Schema.Struct({
  socialAccounts: Schema.Array(KnownSocialAccount),
  files: Schema.Array(KnownFile),
  /**
   * Whether the workspace's new posts go out with their links shortened
   * unless they say, as the short links model keeps it; false when not
   * told.
   */
  shortenLinks: Schema.optionalKey(Schema.Boolean),
});
export type Facts = typeof Facts.Type;

/**
 * The facts `LookUp` found before the command reached its decision. `decide`
 * reads it as it reads the actor.
 */
export class Known extends Domain.RequestContext<Known>()("Peal/Publishing/Known", Facts) {}
