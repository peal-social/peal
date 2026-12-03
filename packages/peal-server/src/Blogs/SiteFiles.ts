import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** A file a site took: its own id for it, and the address it shows it at. */
export interface SiteFile {
  readonly siteMediaId: string;
  readonly url: string;
}

/**
 * The files each website took, by the social account and the library's
 * file: a fact the site gave, outside the event log (the old
 * `article_files` table). A site's adapter reads it before it uploads, so
 * a file goes to a site once across attempts, rounds and updates, and
 * writes it once the site answered. Ids and addresses only. Postgres in the
 * server (`blogs.site_files`), memory in tests.
 */
export class SiteFiles extends Context.Service<
  SiteFiles,
  {
    readonly get: (
      socialAccountId: SocialAccountId,
      assetId: MediaAssetId,
    ) => Effect.Effect<Option.Option<SiteFile>>;
    /** Keeps what the site answered; a file kept already stays as it was. */
    readonly put: (
      socialAccountId: SocialAccountId,
      assetId: MediaAssetId,
      file: SiteFile,
    ) => Effect.Effect<void>;
  }
>()("Peal/Blogs/SiteFiles") {}

/** The store in memory, fresh each time the Layer is built. */
export const MemorySiteFiles = Layer.sync(SiteFiles, () => {
  const files = new Map<string, SiteFile>();
  const keyOf = (socialAccountId: string, assetId: string) => `${socialAccountId}\n${assetId}`;
  return {
    get: (socialAccountId, assetId) =>
      Effect.sync(() => Option.fromUndefinedOr(files.get(keyOf(socialAccountId, assetId)))),
    put: (socialAccountId, assetId, file) =>
      Effect.sync(() => {
        const key = keyOf(socialAccountId, assetId);
        if (!files.has(key)) files.set(key, file);
      }),
  };
});
