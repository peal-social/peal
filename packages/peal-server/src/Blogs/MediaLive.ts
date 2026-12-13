import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Media } from "peal-domain-blogs/Clearance/Media.external";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** An article's file as the media model answered its hold. */
export type Hold =
  | { readonly _tag: "Held"; readonly image: boolean }
  | { readonly _tag: "Missing" };

/**
 * The media library's holds, for articles, over the media model's
 * internal Api, acting as the system: an article holds a file with
 * `HoldAsset` (holder `article/<id>`) and lets it go with `ReleaseAsset`.
 * Each command is named after what asked: a per-attempt hold key from
 * `ClearanceLive` (`hold:<holdId>:<assetId>`, where `<holdId>` includes a
 * fresh per-attempt UUID so retries after rollback never replay a cached
 * `HoldAsset` receipt), or the event for a hold again
 * (`hold:<occurrence>:<assetId>`), the event or refusal attempt for a release
 * (`release:<occurrence>:<assetId>`). A hold
 * says whether the file is an image (its kind, as `Delivery` reads it). A file media will not let the article hold (gone,
 * another workspace's, not ready, audio) is missing.
 */
export class ArticleHolds extends Context.Service<
  ArticleHolds,
  {
    readonly hold: (args: {
      readonly assetId: MediaAssetId;
      readonly workspaceId: WorkspaceId;
      readonly articleId: string;
      readonly commandId: string;
    }) => Effect.Effect<Hold>;
    readonly release: (args: {
      readonly assetId: MediaAssetId;
      readonly articleId: string;
      readonly occurrence: string;
    }) => Effect.Effect<void>;
  }
>()("Peal/Blogs/ArticleHolds") {}

export const ArticleHoldsLive = Layer.effect(
  ArticleHolds,
  Effect.gen(function* () {
    const media = yield* MediaInternalApi.Client;

    return ArticleHolds.of({
      hold: ({ assetId, workspaceId, articleId, commandId }) =>
        Effect.gen(function* () {
          const held = yield* media
            .HoldAsset(
              { assetId, workspaceId, holder: { type: "article", id: articleId } },
              { commandId: `hold:${commandId}:${assetId}`, consistency: "strong" },
            )
            .pipe(
              Effect.as(true),
              Effect.catchTag(["AssetNotFound", "NotPublishable"], () => Effect.succeed(false)),
            );
          if (!held) return { _tag: "Missing" } as const;
          const file = yield* media
            .Delivery({ workspaceId, assetId, minutes: 1 }, { atLeast: [] })
            .pipe(
              Effect.map((delivered) => delivered.kind === "image"),
              Effect.catchTag(["AssetNotFound", "NotPublishable"], () => Effect.succeed(false)),
            );

          return { _tag: "Held", image: file } as const;
        }).pipe(Effect.orDie),
      release: ({ assetId, articleId, occurrence }) =>
        media
          .ReleaseAsset(
            { assetId, holder: { type: "article", id: articleId } },
            { commandId: `release:${occurrence}:${assetId}` },
          )
          .pipe(Effect.asVoid, Effect.orDie),
    });
  }),
);

/**
 * The blogs model's `Media`: the `Release` policy's releases, and its holds
 * of a file a late release let go, over {@link ArticleHolds}. A file media
 * will not let the article hold again stays unheld.
 */
export const MediaLive = Media.toLayer(
  Effect.gen(function* () {
    const holds = yield* ArticleHolds;

    return {
      release: ({ assetId, holder, occurrence }) =>
        holds.release({ assetId, articleId: holder.id, occurrence }),
      hold: ({ assetId, holder, workspaceId, occurrence }) =>
        holds
          .hold({ assetId, workspaceId, articleId: holder.id, commandId: occurrence })
          .pipe(Effect.asVoid),
    };
  }),
);
