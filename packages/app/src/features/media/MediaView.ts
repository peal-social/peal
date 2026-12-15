import type { MediaKind } from "@peal/shared/Platforms";
import { mediaKindOf } from "@peal/shared/Platforms";
import { PealBadge, PealButton, PealCard, PealEmptyState, PealInput, PealTabs } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SampleMediaAsset } from "../../state/WorkspaceData.ts";

export type MediaFilter = "all" | MediaKind;

export interface MediaViewOptions<M> {
  readonly activeFilter: MediaFilter;
  readonly assets: readonly SampleMediaAsset[];
  readonly onAttachToComposer: (assetId: string) => M;
  readonly onSelectFilter: (filter: MediaFilter) => M;
  readonly onUpdateAltText: (assetId: string, altText: string) => M;
}

const formatMegabytes = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** Zero-recompression Media Library with inline alt-text editing and Composer handoff. */
export const MediaView = <M>(h: Html.H<M>, options: MediaViewOptions<M>) => {
  const filtered =
    options.activeFilter === "all"
      ? options.assets
      : options.assets.filter((asset) => mediaKindOf(asset.contentType) === options.activeFilter);

  return h.div.class("space-y-4").children(
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.activeFilter,
        ariaLabel: "Filter media by kind",
        items: [
          { badge: String(options.assets.length), id: "all", label: "All assets" },
          { id: "video", label: "Video (Reels · Shorts · TikTok)" },
          { id: "image", label: "Images" },
          { id: "document", label: "PDF Carousels" },
        ],
        onSelect: options.onSelectFilter,
      }),
      PealBadge(h, { label: "Zero cloud re-compression", tone: "success" }),
    ),
    filtered.length === 0 &&
      PealEmptyState(h, {
        description:
          "Upload original MP4, MOV, JPEG, PNG, WebP, or LinkedIn PDF files directly to S3-compatible storage via presigned URLs.",
        title: "No media assets in this filter",
      }),
    filtered.length > 0 &&
      h.div.class("grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3").children(
        filtered.map((asset) =>
          PealCard(h, {
            action: [
              PealBadge(h, { label: asset.contentType, tone: "blue" }),
              asset.zeroRecompression && PealBadge(h, { label: "Original bytes", tone: "success" }),
            ],
            key: asset.id,
            children: [
              h.div.class("space-y-3").children(
                h.div
                  .class(
                    "flex h-28 items-center justify-center rounded-lg border border-neutral-200 bg-gradient-to-br from-[#eef1fe] via-[#f5f2ff] to-[#fffbeb] px-4 text-center",
                  )
                  .children(
                    h.div
                      .class("space-y-1")
                      .children(
                        h.p
                          .class("text-xs font-semibold text-neutral-900")
                          .children(asset.dimensions),
                        h.p
                          .class("text-[11px] font-mono text-neutral-600")
                          .children(
                            asset.durationLabel === null
                              ? formatMegabytes(asset.byteSize)
                              : `${asset.durationLabel} · ${formatMegabytes(asset.byteSize)}`,
                          ),
                      ),
                  ),
                PealInput(h, {
                  id: `alt-text-${asset.id}`,
                  label: "Accessible alt text",
                  onInput: (altText) => options.onUpdateAltText(asset.id, altText),
                  value: asset.altText,
                }),
                h.div.class("flex justify-end").children(
                  PealButton(h, {
                    children: ["Use in Composer"],
                    onPress: options.onAttachToComposer(asset.id),
                    size: "sm",
                    variant: "secondary",
                  }),
                ),
              ),
            ],
            title: asset.filename,
          }),
        ),
      ),
  );
};
