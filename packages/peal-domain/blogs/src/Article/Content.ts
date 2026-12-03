import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { assetsOf, Body, bodyWithout } from "./Body.ts";

/**
 * What the site makes of the article when Peal sends it: a post `publish`ed
 * at once, a `draft` for someone to finish on the site, or a post `future`
 * that the site itself publishes at the article's time, sent by Peal as
 * soon as it is scheduled. WordPress's own words, which the sites take.
 */
export const SiteStatus = Schema.Literals(["publish", "draft", "future"]);
export type SiteStatus = typeof SiteStatus.Type;

/** What an article says, and how it lands on its site. Checked against the site's rules only when it is scheduled. */
export const Content = Schema.Struct({
  title: Schema.String.check(Schema.isMaxLength(2_000)),
  body: Body,
  excerpt: Schema.NullOr(Schema.String.check(Schema.isMaxLength(10_000))),
  // Names, as the site shows them: found there, or made.
  tags: Schema.Array(Schema.String.check(Schema.isMaxLength(1_000))).check(Schema.isMaxLength(200)),
  categories: Schema.Array(Schema.String.check(Schema.isMaxLength(1_000))).check(
    Schema.isMaxLength(200),
  ),
  // A file of the library, the site's featured image.
  coverId: Schema.NullOr(MediaAssetId),
  siteStatus: SiteStatus,
});
export type Content = typeof Content.Type;

/** Every file of the library the article shows: its cover, then its body's, once each. */
export const assetsShown = (content: Content): ReadonlyArray<MediaAssetId> => {
  const cover = content.coverId === null ? [] : [content.coverId];
  return [...cover, ...assetsOf(content.body).filter((id) => !cover.includes(id))];
};

/** What the article says without the library's file: no cover when it was the cover, and no image of it in the body. */
export const contentWithout = (content: Content, assetId: MediaAssetId): Content => ({
  ...content,
  body: bodyWithout(content.body, assetId),
  coverId: content.coverId === assetId ? null : content.coverId,
});
