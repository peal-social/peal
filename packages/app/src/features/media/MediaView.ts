import type { MediaKind } from "@peal/shared/Platforms";
import { mediaKindOf } from "@peal/shared/Platforms";
import type { PealIconNode } from "@peal/ui/app";
import {
  formatMediaType,
  pealActionMenu,
  pealButton,
  pealEmptyState,
  pealIcon,
  pealIcons,
  pealInput,
  pealToolbar,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import {
  DEFAULT_LIST_PAGE_SIZE,
  memoizeLast,
  selectListWindow,
  showMoreLabel,
} from "../../app/ListWindow.ts";
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";
import type { SampleMediaAsset } from "../../state/WorkspaceData.ts";

export const MEDIA_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;

type MediaFilter = "all" | MediaKind;

const mediaKindLabels: Readonly<Record<MediaKind, string>> = {
  document: "PDFs",
  image: "Images",
  video: "Video",
};

const mediaKindIcons: Readonly<Record<MediaKind, PealIconNode>> = {
  document: pealIcons.fileText,
  image: pealIcons.image,
  video: pealIcons.video,
};

const isMediaFilter = (value: string): value is MediaFilter =>
  value === "all" || value === "video" || value === "image" || value === "document";

export interface MediaActions<M> {
  readonly onAttachToComposer: (assetId: string) => M;
  readonly onCloseMenus: M;
  readonly onDeleteAsset: (assetId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onUpdateAltText: (assetId: string, altText: string) => M;
}

interface MediaViewOptions<M> {
  /** Keep this object stable between renders, so cards that didn't change are skipped. */
  readonly actions: MediaActions<M>;
  readonly activeFilter: MediaFilter;
  readonly assets: readonly SampleMediaAsset[];
  /** Shown instead of "No media yet" when the files haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly onChangeSearch: (query: string) => M;
  readonly onClearFilters: M;
  readonly onLoadMore?: M;
  readonly onOpenUploadModal: M;
  readonly onSelectFilter: (filter: MediaFilter) => M;
  readonly openRowMenuId: string | null;
  readonly pinnedAssetId?: string | null;
  readonly searchQuery: string;
  readonly visibleCount?: number;
}

const formatMegabytes = (bytes: number): string => {
  if (bytes < 1024) {
    return `${String(Math.max(0, Math.round(bytes)))}\u00A0B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)}\u00A0KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)}\u00A0MB`;
};

const renderMediaPreview = <M>(h: Html.H<M>, asset: SampleMediaAsset) => {
  const kind = mediaKindOf(asset.contentType);
  const source = asset.publicUrl ?? "";

  if (source.length > 0 && kind === "image") {
    return h.img
      .attrs({ alt: asset.altText || asset.filename, loading: "lazy", src: source })
      .class("h-full w-full object-cover");
  }

  if (source.length > 0 && kind === "video") {
    return h.video
      .attrs({ controls: "", muted: "", playsinline: "", preload: "metadata", src: source })
      .class("h-full w-full bg-ui-contrast-bg-base object-contain");
  }

  const icon = pealIcon(h, mediaKindIcons[kind], "h-6 w-6 text-ui-fg-muted", 1.5);

  return source.length > 0
    ? h.a
        .attrs({
          "aria-label": `Open PDF ${asset.filename}`,
          href: source,
          rel: "noopener noreferrer",
          target: "_blank",
          title: "Open PDF",
        })
        .class(
          "flex h-full w-full items-center justify-center transition-fg hover:bg-ui-bg-subtle-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-border-interactive",
        )
        .children(icon)
    : icon;
};

const formatMediaDetails = (asset: SampleMediaAsset): string =>
  [
    formatMediaType(asset.contentType),
    asset.dimensions,
    ...(asset.durationLabel === null ? [] : [asset.durationLabel]),
    formatMegabytes(asset.byteSize),
  ].join(" · ");

const selectVisibleMediaAssets = memoizeLast(
  (
    assets: readonly SampleMediaAsset[],
    query: string,
    activeFilter: MediaFilter,
  ): readonly SampleMediaAsset[] => {
    const filtered = assets.filter((asset) => {
      if (activeFilter !== "all" && mediaKindOf(asset.contentType) !== activeFilter) {
        return false;
      }

      if (query.length > 0) {
        const text = `${asset.filename} ${asset.altText} ${asset.contentType}`.toLowerCase();

        if (!text.includes(query)) {
          return false;
        }
      }

      return true;
    });

    return filtered.toSorted((left, right) => left.filename.localeCompare(right.filename));
  },
);

const renderMediaCard = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  actions: MediaActions<M>,
  menuOpen: boolean,
) => {
  const isVideo = mediaKindOf(asset.contentType) === "video";

  return h.article
    .key(asset.id)
    .class(
      "flex min-w-0 flex-col overflow-hidden rounded-lg bg-ui-bg-base shadow-elevation-card-rest transition-fg hover:shadow-elevation-card-hover",
    )
    .children(
      h.div
        .class(
          isVideo
            ? "flex aspect-video items-center justify-center overflow-hidden border-b border-ui-border-base bg-ui-contrast-bg-base"
            : "flex aspect-video items-center justify-center overflow-hidden border-b border-ui-border-base bg-ui-bg-subtle",
        )
        .children(renderMediaPreview(h, asset)),
      h.div.class("flex flex-1 flex-col gap-3 p-3.5").children(
        h.div.class("flex items-start justify-between gap-2").children(
          h.div
            .class("min-w-0")
            .children(
              h.h2
                .attr("title", asset.filename)
                .class("truncate txt-compact-small-plus text-ui-fg-base")
                .children(asset.filename),
              h.p
                .class("mt-0.5 tabular-nums txt-compact-xsmall text-ui-fg-muted")
                .children(formatMediaDetails(asset)),
            ),
          pealActionMenu(h, {
            ariaLabel: `Actions for ${asset.filename}`,
            items: [
              {
                id: "use",
                label: "Use in post",
                onSelect: actions.onAttachToComposer(asset.id),
              },
              {
                danger: true,
                id: "delete",
                label: "Delete",
                onSelect: actions.onDeleteAsset(asset.id),
              },
            ],
            key: `media-menu-${asset.id}`,
            onClose: actions.onCloseMenus,
            onToggle: actions.onToggleRowMenu(`media-${asset.id}`),
            open: menuOpen,
          }),
        ),
        h.div.class("mt-auto").children(
          pealInput(h, {
            hideLabel: true,
            id: `alt-text-${asset.id}`,
            label: `Alt text for ${asset.filename}`,
            onInput: (altText) => actions.onUpdateAltText(asset.id, altText),
            placeholder: "Add alt text",
            // A file without alt text has its name there, and Peal never sends that to a network.
            value: asset.altText === asset.filename ? "" : asset.altText,
          }),
        ),
      ),
    );
};

const renderMediaGrid = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SampleMediaAsset[],
  visibleCount: number,
  pinnedAssetId: string | null,
  openRowMenuId: string | null,
  actions: MediaActions<M>,
  onLoadMore: M | undefined,
) => {
  const visible = selectListWindow(sorted, visibleCount, pinnedAssetId);

  return h.div.class("space-y-8").children(
    h.div
      .class("grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3")
      .children(
        visible.map((asset) =>
          h.lazy(renderMediaCard<M>, asset, actions, openRowMenuId === `media-${asset.id}`),
        ),
      ),
    visible.length < sorted.length &&
      onLoadMore !== undefined &&
      h.div.class("flex justify-center").children(
        pealButton(h, {
          children: [showMoreLabel(visible.length, sorted.length)],
          key: "media-grid-show-more",
          onPress: onLoadMore,
          size: "sm",
          variant: "ghost",
        }),
      ),
  );
};

/** Media library: search, one type filter, and a card per file. */
export const mediaView = <M>(h: Html.H<M>, options: MediaViewOptions<M>) => {
  const query = options.searchQuery.trim().toLowerCase();
  const sorted = selectVisibleMediaAssets(options.assets, query, options.activeFilter);
  const hasFilters = query.length > 0 || options.activeFilter !== "all";

  if (
    Array.isReadonlyArrayEmpty(options.assets) &&
    options.notice !== undefined &&
    options.notice !== null
  ) {
    return options.notice;
  }

  return h.div.class("space-y-6").children(
    Array.isReadonlyArrayNonEmpty(options.assets) &&
      pealToolbar(h, {
        filters: [
          {
            id: "media-kind-filter",
            label: "Type",
            onChange: (value) => options.onSelectFilter(isMediaFilter(value) ? value : "all"),
            options: [
              { label: "All types", value: "all" },
              { label: mediaKindLabels.image, value: "image" },
              { label: mediaKindLabels.video, value: "video" },
              { label: mediaKindLabels.document, value: "document" },
            ],
            value: options.activeFilter,
          },
        ],
        search: {
          label: "Search media",
          onChange: options.onChangeSearch,
          value: options.searchQuery,
        },
      }),
    sorted.length === 0
      ? pealEmptyState(h, {
          action: [
            hasFilters
              ? pealButton(h, {
                  children: ["Clear filters"],
                  onPress: options.onClearFilters,
                  variant: "secondary",
                })
              : pealButton(h, {
                  children: ["Upload media"],
                  onPress: options.onOpenUploadModal,
                  variant: "secondary",
                }),
          ],
          ...(hasFilters
            ? {}
            : { description: "Upload images, videos, or PDFs. Peal keeps the original quality." }),
          icon: pealIcons.image,
          title: hasFilters ? "No matching media" : "No media yet",
        })
      : h.lazy(
          renderMediaGrid<M>,
          "media-grid",
          sorted,
          options.visibleCount ?? MEDIA_PAGE_SIZE,
          options.pinnedAssetId ?? null,
          options.openRowMenuId,
          options.actions,
          options.onLoadMore,
        ),
  );
};
