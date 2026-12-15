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
          { badge: String(options.assets.length), id: "all", label: "All" },
          { id: "video", label: "Video" },
          { id: "image", label: "Images" },
          { id: "document", label: "PDFs" },
        ],
        onSelect: options.onSelectFilter,
      }),
      PealBadge(h, { label: "Original quality", tone: "neutral" }),
    ),
    filtered.length === 0 &&
      PealEmptyState(h, {
        description: "Upload MP4, MOV, JPEG, PNG, WebP, or PDF files.",
        title: "No media yet",
      }),
    filtered.length > 0 &&
      h.div.class("grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3").children(
        filtered.map((asset) =>
          PealCard(h, {
            action: [PealBadge(h, { label: asset.contentType, tone: "neutral" })],
            key: asset.id,
            children: [
              h.div.class("space-y-3").children(
                h.div
                  .class(
                    "flex h-24 items-center justify-center rounded-lg border border-zinc-200/70 bg-zinc-50 px-4 text-center dark:border-zinc-800 dark:bg-zinc-950/70",
                  )
                  .children(
                    h.div
                      .class("space-y-1")
                      .children(
                        h.p
                          .class(
                            "text-xs font-medium tabular-nums text-zinc-900 dark:text-zinc-100",
                          )
                          .children(asset.dimensions),
                        h.p
                          .class(
                            "text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400",
                          )
                          .children(
                            asset.durationLabel === null
                              ? formatMegabytes(asset.byteSize)
                              : `${asset.durationLabel} · ${formatMegabytes(asset.byteSize)}`,
                          ),
                      ),
                  ),
                PealInput(h, {
                  id: `alt-text-${asset.id}`,
                  label: "Alt text",
                  onInput: (altText) => options.onUpdateAltText(asset.id, altText),
                  value: asset.altText,
                }),
                h.div.class("flex justify-end").children(
                  PealButton(h, {
                    children: ["Use in post"],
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
