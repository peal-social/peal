import type { MediaKind } from "@peal/shared/Platforms";
import { mediaKindOf } from "@peal/shared/Platforms";
import type { PealFilterBarMenu, PealIconNode } from "@peal/ui/app";
import {
  formatMediaType,
  PealBadge,
  PealButton,
  PealEmptyState,
  PealFilterSortBar,
  PealIcon,
  pealIcons,
  PealInput,
  PealSettingsListCard,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import {
  DEFAULT_LIST_PAGE_SIZE,
  formatWindowedFooterText,
  memoizeLast,
  selectListWindow,
  showMoreLabel,
} from "../../app/ListWindow.ts";
import type { SampleMediaAsset } from "../../state/WorkspaceData.ts";

export const MEDIA_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;

type MediaFilter = "all" | MediaKind;
type MediaLayout = "grid" | "list";
type MediaSort = "name" | "largest" | "smallest";

export const defaultMediaDisplayProps: readonly string[] = ["preview", "altText", "fileInfo"];

const mediaPropertyLabels: readonly { readonly id: string; readonly label: string }[] = [
  { id: "preview", label: "Preview" },
  { id: "altText", label: "Alt text" },
  { id: "fileInfo", label: "File info" },
];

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

const isMediaSort = (value: string): value is MediaSort =>
  value === "name" || value === "largest" || value === "smallest";

interface MediaViewOptions<M> {
  readonly activeFilter: MediaFilter;
  readonly activeFilterCategory: string | null;
  readonly assets: readonly SampleMediaAsset[];
  readonly displayProps: readonly string[];
  readonly filterQuery: string;
  readonly layout: MediaLayout;
  readonly onAttachToComposer: (assetId: string) => M;
  readonly onBackFilterCategory: M;
  readonly onChangeFilterQuery: (query: string) => M;
  readonly onChangeLayout: (layout: MediaLayout) => M;
  readonly onChangeSearch: (query: string) => M;
  readonly onChangeSort: (sort: MediaSort) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onDeleteAsset: (assetId: string) => M;
  readonly onLoadMore?: M;
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onOpenUploadModal: M;
  readonly onResetDisplay: M;
  readonly onSelectFilter: (filter: MediaFilter) => M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onUpdateAltText: (assetId: string, altText: string) => M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly pinnedAssetId?: string | null;
  readonly searchQuery: string;
  readonly sort: MediaSort;
  readonly visibleCount?: number;
}

const formatMegabytes = (bytes: number): string => {
  if (bytes < 1024) {
    return `${String(Math.max(0, Math.round(bytes)))} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const renderMediaImage = <M>(h: Html.H<M>, asset: SampleMediaAsset, source: string) =>
  h.img
    .attrs({ alt: asset.altText || asset.filename, loading: "lazy", src: source })
    .class("h-full w-full object-cover");

const renderMediaOpenPdfAction = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  source: string,
  variant: "card" | "thumb",
) =>
  variant === "card"
    ? h.a
        .attrs({ href: source, rel: "noopener noreferrer", target: "_blank" })
        .class(
          "inline-flex flex-col items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-gray-700 transition-colors hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-200 dark:hover:text-white",
        )
        .children(
          PealIcon(
            h,
            mediaKindIcons.document,
            "h-7 w-7 text-gray-400 dark:text-obsidian-400",
            1.25,
          ),
          "Open PDF",
        )
    : h.a
        .attrs({
          "aria-label": `Open PDF ${asset.filename}`,
          href: source,
          rel: "noopener noreferrer",
          target: "_blank",
          title: "Open PDF",
        })
        .class(
          "inline-flex h-full w-full items-center justify-center text-gray-500 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400 dark:hover:text-white",
        )
        .children(PealIcon(h, mediaKindIcons.document, "h-4 w-4"));

const renderMediaFallbackIcon = <M>(h: Html.H<M>, kind: MediaKind, variant: "card" | "thumb") =>
  variant === "card"
    ? PealIcon(h, mediaKindIcons[kind], "h-7 w-7 text-gray-300 dark:text-obsidian-600", 1.25)
    : PealIcon(h, mediaKindIcons[kind], "h-4 w-4 text-gray-400 dark:text-obsidian-500");

const renderMediaThumbnailContent = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  kind: MediaKind,
  source: string,
  variant: "card" | "thumb",
) => {
  if (source.length === 0) {
    return renderMediaFallbackIcon(h, kind, variant);
  }

  if (kind === "image") {
    return renderMediaImage(h, asset, source);
  }

  if (kind === "document") {
    return renderMediaOpenPdfAction(h, asset, source, variant);
  }

  if (variant === "card" && kind === "video") {
    return h.video
      .attrs({ controls: "", muted: "", playsinline: "", preload: "metadata", src: source })
      .class("h-full w-full bg-black object-contain");
  }

  return renderMediaFallbackIcon(h, kind, variant);
};

const renderMediaThumbnail = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  variant: "card" | "thumb",
) => {
  const kind = mediaKindOf(asset.contentType);
  const frameClass =
    variant === "card"
      ? "flex aspect-video items-center justify-center overflow-hidden border-b border-border bg-gray-50 dark:bg-obsidian-950"
      : "flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-gray-50 dark:bg-obsidian-950";

  return h.div
    .class(frameClass)
    .children(renderMediaThumbnailContent(h, asset, kind, asset.publicUrl ?? "", variant));
};

const renderMediaItemActions = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  onAttachToComposer: (assetId: string) => M,
  onDeleteAsset: (assetId: string) => M,
  className: string,
) =>
  h.div.class(className).children(
    PealButton(h, {
      children: ["Use in post"],
      onPress: onAttachToComposer(asset.id),
      size: "sm",
      variant: "secondary",
    }),
    PealButton(h, {
      ariaLabel: `Delete ${asset.filename}`,
      children: ["Delete"],
      onPress: onDeleteAsset(asset.id),
      size: "sm",
      variant: "ghost",
    }),
  );

const formatMediaDetails = (asset: SampleMediaAsset): string =>
  [
    formatMediaType(asset.contentType),
    asset.dimensions,
    ...(asset.durationLabel === null ? [] : [asset.durationLabel]),
    formatMegabytes(asset.byteSize),
  ].join(" · ");

const mediaKindCountsCache = new WeakMap<
  readonly SampleMediaAsset[],
  Readonly<Record<MediaKind, number>>
>();

const countMediaByKind = (
  assets: readonly SampleMediaAsset[],
): Readonly<Record<MediaKind, number>> => {
  const cached = mediaKindCountsCache.get(assets);
  if (cached !== undefined) {
    return cached;
  }

  const counts: Record<MediaKind, number> = { document: 0, image: 0, video: 0 };
  for (const asset of assets) {
    counts[mediaKindOf(asset.contentType)] += 1;
  }
  mediaKindCountsCache.set(assets, counts);

  return counts;
};

const selectVisibleMediaAssets = memoizeLast(
  (
    assets: readonly SampleMediaAsset[],
    query: string,
    activeFilter: MediaFilter,
    sort: MediaSort,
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

    return filtered.toSorted((left, right) => {
      if (sort === "largest") {
        return right.byteSize - left.byteSize;
      }

      if (sort === "smallest") {
        return left.byteSize - right.byteSize;
      }

      return left.filename.localeCompare(right.filename);
    });
  },
);

const renderMediaGridCard = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  onAttachToComposer: (assetId: string) => M,
  onDeleteAsset: (assetId: string) => M,
  onUpdateAltText: (assetId: string, altText: string) => M,
  showPreview: boolean,
  showFileInfo: boolean,
  showAltText: boolean,
) =>
  h.article
    .key(asset.id)
    .class("flex flex-col overflow-hidden rounded-2xl border border-border bg-card")
    .children(
      showPreview && renderMediaThumbnail(h, asset, "card"),
      h.div.class("flex flex-1 flex-col gap-4 p-5").children(
        h.div
          .class("min-w-0 space-y-1")
          .children(
            h.h2
              .attr("title", asset.filename)
              .class("truncate text-sm font-medium text-foreground")
              .children(asset.filename),
            showFileInfo &&
              h.p
                .class("truncate text-xs tabular-nums text-muted-foreground")
                .children(formatMediaDetails(asset)),
          ),
        showAltText &&
          PealInput(h, {
            id: `alt-text-${asset.id}`,
            label: "Alt text",
            onInput: (altText) => onUpdateAltText(asset.id, altText),
            placeholder: "Describe it for screen readers",
            value: asset.altText,
          }),
        renderMediaItemActions(
          h,
          asset,
          onAttachToComposer,
          onDeleteAsset,
          "mt-auto flex items-center gap-1.5",
        ),
      ),
    );

const renderMediaGridSection = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SampleMediaAsset[],
  visibleCount: number,
  totalAssets: number,
  pinnedAssetId: string | null,
  onAttachToComposer: (assetId: string) => M,
  onDeleteAsset: (assetId: string) => M,
  onUpdateAltText: (assetId: string, altText: string) => M,
  showPreview: boolean,
  showFileInfo: boolean,
  showAltText: boolean,
  onLoadMore: M | undefined,
) => {
  const visible = selectListWindow(sorted, visibleCount, pinnedAssetId);
  const hasMore = visible.length < sorted.length;

  return h.div.class("space-y-4").children(
    h.div
      .class("grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3")
      .children(
        visible.map((asset) =>
          h.lazy(
            renderMediaGridCard<M>,
            asset,
            onAttachToComposer,
            onDeleteAsset,
            onUpdateAltText,
            showPreview,
            showFileInfo,
            showAltText,
          ),
        ),
      ),
    hasMore &&
      h.div
        .class(
          "flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card px-5 py-3 text-xs text-muted-foreground",
        )
        .children(
          h.span.class("tabular-nums").children(
            formatWindowedFooterText({
              matched: sorted.length,
              noun: "asset",
              shown: visible.length,
              suffix: " · Original quality",
              total: totalAssets,
            }),
          ),
          onLoadMore !== undefined &&
            PealButton(h, {
              children: [showMoreLabel(visible.length, sorted.length)],
              key: "media-grid-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "secondary",
            }),
        ),
  );
};

const renderMediaListRow = <M>(
  h: Html.H<M>,
  asset: SampleMediaAsset,
  onAttachToComposer: (assetId: string) => M,
  onDeleteAsset: (assetId: string) => M,
  onUpdateAltText: (assetId: string, altText: string) => M,
  showPreview: boolean,
  showAltText: boolean,
  showFileInfo: boolean,
) => {
  const kind = mediaKindOf(asset.contentType);
  const hasPdfLink = kind === "document" && (asset.publicUrl ?? "").length > 0;

  return h.div
    .key(`media-row-${asset.id}`)
    .class(
      "flex flex-col gap-3 px-5 py-3.5 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
    )
    .children(
      h.div.class("flex min-w-0 items-start gap-3 md:col-span-5").children(
        showPreview && renderMediaThumbnail(h, asset, "thumb"),
        h.div.class("min-w-0 flex-1 space-y-1.5").children(
          h.div.class("flex min-w-0 items-center gap-2").children(
            h.p
              .attr("title", asset.filename)
              .class("truncate font-medium text-foreground")
              .children(asset.filename),
            hasPdfLink &&
              h.a
                .attrs({
                  href: asset.publicUrl,
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class(
                  "shrink-0 text-xs font-medium text-gray-600 underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-300 dark:hover:text-white",
                )
                .children("Open PDF"),
          ),
          showAltText &&
            PealInput(h, {
              hideLabel: true,
              id: `alt-text-${asset.id}`,
              label: `Alt text for ${asset.filename}`,
              onInput: (altText) => onUpdateAltText(asset.id, altText),
              placeholder: "Describe it for screen readers",
              value: asset.altText,
            }),
        ),
      ),
      h.div
        .class("md:col-span-2")
        .children(PealBadge(h, { label: formatMediaType(asset.contentType), tone: "neutral" })),
      h.div
        .class("text-xs tabular-nums text-muted-foreground md:col-span-2")
        .children(showFileInfo ? `${asset.dimensions} · ${formatMegabytes(asset.byteSize)}` : ""),
      renderMediaItemActions(
        h,
        asset,
        onAttachToComposer,
        onDeleteAsset,
        "flex flex-wrap items-center justify-end gap-2 md:col-span-3",
      ),
    );
};

const renderMediaListSection = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SampleMediaAsset[],
  visibleCount: number,
  totalAssets: number,
  pinnedAssetId: string | null,
  onAttachToComposer: (assetId: string) => M,
  onDeleteAsset: (assetId: string) => M,
  onUpdateAltText: (assetId: string, altText: string) => M,
  showPreview: boolean,
  showAltText: boolean,
  showFileInfo: boolean,
  onLoadMore: M | undefined,
) => {
  const visible = selectListWindow(sorted, visibleCount, pinnedAssetId);
  const hasMore = visible.length < sorted.length;

  return PealSettingsListCard(h, {
    children: visible.map((asset) =>
      h.lazy(
        renderMediaListRow<M>,
        asset,
        onAttachToComposer,
        onDeleteAsset,
        onUpdateAltText,
        showPreview,
        showAltText,
        showFileInfo,
      ),
    ),
    columns: [
      { className: "md:col-span-5", label: "File" },
      { className: "md:col-span-2", label: "Type" },
      { className: "md:col-span-2", label: showFileInfo ? "Specs" : "" },
      { align: "right", className: "md:col-span-3", label: "" },
    ],
    ...(hasMore && onLoadMore !== undefined
      ? {
          footerAction: [
            PealButton(h, {
              children: [showMoreLabel(visible.length, sorted.length)],
              key: "media-list-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    footerText: formatWindowedFooterText({
      matched: sorted.length,
      noun: "asset",
      shown: visible.length,
      suffix: " · Original quality",
      total: totalAssets,
    }),
    headerClassName: "md:grid-cols-12",
  });
};

/** Zero-recompression Media Library with shared Filter + Display toolbar (Grid / List, Ordering, Properties). */
export const MediaView = <M>(h: Html.H<M>, options: MediaViewOptions<M>) => {
  const query = options.searchQuery.trim().toLowerCase();
  const sorted = selectVisibleMediaAssets(
    options.assets,
    query,
    options.activeFilter,
    options.sort,
  );
  const visibleCount = options.visibleCount ?? MEDIA_PAGE_SIZE;
  const pinnedAssetId = options.pinnedAssetId ?? null;
  const showPreview = options.displayProps.includes("preview");
  const showAltText = options.displayProps.includes("altText");
  const showFileInfo = options.displayProps.includes("fileInfo");
  const displayDirty =
    options.layout !== "grid" ||
    options.sort !== "name" ||
    options.displayProps.length !== defaultMediaDisplayProps.length;

  const countsByKind = countMediaByKind(options.assets);
  const countByKind = (kind: MediaKind): number => countsByKind[kind];

  return h.div.class("space-y-4").children(
    PealFilterSortBar(h, {
      activeFilterCategory: options.activeFilterCategory,
      display: {
        isDirty: displayDirty,
        onReset: options.onResetDisplay,
        ordering: {
          id: "media-sort",
          label: "Ordering",
          onChange: (value) => options.onChangeSort(isMediaSort(value) ? value : "name"),
          options: [
            { label: "Name A–Z", value: "name" },
            { label: "Largest first", value: "largest" },
            { label: "Smallest first", value: "smallest" },
          ],
          value: options.sort,
        },
        properties: mediaPropertyLabels.map((prop) => ({
          active: options.displayProps.includes(prop.id),
          id: prop.id,
          label: prop.label,
          onToggle: options.onToggleDisplayProp(prop.id),
        })),
        viewModes: [
          {
            active: options.layout === "grid",
            icon: pealIcons.layoutGrid,
            id: "grid",
            label: "Grid",
            onSelect: options.onChangeLayout("grid"),
          },
          {
            active: options.layout === "list",
            icon: pealIcons.layoutList,
            id: "list",
            label: "List",
            onSelect: options.onChangeLayout("list"),
          },
        ],
      },
      filterQuery: options.filterQuery,
      filters: [
        {
          ...(options.activeFilter !== "all"
            ? { activeLabel: mediaKindLabels[options.activeFilter] }
            : {}),
          icon: pealIcons.image,
          id: "media-kind-filter",
          label: "Type",
          onChange: (value) => options.onSelectFilter(isMediaFilter(value) ? value : "all"),
          onClear: options.onSelectFilter("all"),
          options: [
            { count: options.assets.length, label: "All media", value: "all" },
            { count: countByKind("video"), label: "Video", value: "video" },
            { count: countByKind("image"), label: "Images", value: "image" },
            { count: countByKind("document"), label: "PDFs", value: "document" },
          ],
          value: options.activeFilter,
        },
      ],
      onBackFilterCategory: options.onBackFilterCategory,
      onChangeFilterQuery: options.onChangeFilterQuery,
      onChangeSearch: options.onChangeSearch,
      onClearAll: options.onClearFilters,
      onCloseMenu: options.onCloseMenus,
      onOpenFilterCategory: options.onOpenFilterCategory,
      onToggleMenu: options.onToggleFilterBarMenu,
      openMenu: options.openFilterBarMenu,
      searchAriaLabel: "Search media",
      searchPlaceholder: "Search media…",
      searchValue: options.searchQuery,
    }),

    sorted.length === 0 &&
      PealEmptyState(h, {
        action: [
          ...(query.length > 0 || options.activeFilter !== "all"
            ? [
                PealButton(h, {
                  children: ["Clear filters"],
                  onPress: options.onClearFilters,
                  size: "sm",
                  variant: "secondary",
                }),
              ]
            : []),
          PealButton(h, {
            children: ["Upload media"],
            onPress: options.onOpenUploadModal,
            size: "sm",
            variant: "primary",
          }),
        ],
        description:
          query.length > 0 || options.activeFilter !== "all"
            ? "No media matches the current search or filters."
            : "Upload MP4, MOV, JPEG, PNG, WebP, or PDF files. Peal keeps the original quality.",
        title:
          query.length > 0 || options.activeFilter !== "all" ? "No matching media" : "No media yet",
        variant: "media",
      }),

    // Grid layout
    sorted.length > 0 &&
      options.layout === "grid" &&
      h.lazy(
        renderMediaGridSection<M>,
        "media-grid",
        sorted,
        visibleCount,
        options.assets.length,
        pinnedAssetId,
        options.onAttachToComposer,
        options.onDeleteAsset,
        options.onUpdateAltText,
        showPreview,
        showFileInfo,
        showAltText,
        options.onLoadMore,
      ),

    // List layout
    sorted.length > 0 &&
      options.layout === "list" &&
      h.lazy(
        renderMediaListSection<M>,
        "media-list",
        sorted,
        visibleCount,
        options.assets.length,
        pinnedAssetId,
        options.onAttachToComposer,
        options.onDeleteAsset,
        options.onUpdateAltText,
        showPreview,
        showAltText,
        showFileInfo,
        options.onLoadMore,
      ),
  );
};
