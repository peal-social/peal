import type { MediaKind } from "@peal/shared/Platforms";
import { mediaKindOf } from "@peal/shared/Platforms";
import type { PealFilterBarMenu } from "@peal/ui/app";
import {
  formatViewingCount,
  PealBadge,
  PealButton,
  PealCard,
  PealEmptyState,
  PealFilterSortBar,
  pealIcons,
  PealInput,
  PealSettingsListCard,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SampleMediaAsset } from "../../state/WorkspaceData.ts";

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
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onOpenUploadModal: M;
  readonly onResetDisplay: M;
  readonly onSelectFilter: (filter: MediaFilter) => M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onUpdateAltText: (assetId: string, altText: string) => M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly searchQuery: string;
  readonly sort: MediaSort;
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

/** Zero-recompression Media Library with shared Filter + Display toolbar (Grid / List, Ordering, Properties). */
export const MediaView = <M>(h: Html.H<M>, options: MediaViewOptions<M>) => {
  const query = options.searchQuery.trim().toLowerCase();
  const filtered = options.assets.filter((asset) => {
    if (options.activeFilter !== "all" && mediaKindOf(asset.contentType) !== options.activeFilter) {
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

  const sorted = filtered.toSorted((left, right) => {
    if (options.sort === "largest") {
      return right.byteSize - left.byteSize;
    }

    if (options.sort === "smallest") {
      return left.byteSize - right.byteSize;
    }

    return left.filename.localeCompare(right.filename);
  });

  const showPreview = options.displayProps.includes("preview");
  const showAltText = options.displayProps.includes("altText");
  const showFileInfo = options.displayProps.includes("fileInfo");
  const displayDirty =
    options.layout !== "grid" ||
    options.sort !== "name" ||
    options.displayProps.length !== defaultMediaDisplayProps.length;

  const countByKind = (kind: MediaKind): number =>
    options.assets.filter((asset) => mediaKindOf(asset.contentType) === kind).length;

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
            : "Upload MP4, MOV, JPEG, PNG, WebP, or PDF files with zero re-compression.",
        title: "No media found",
        variant: "media",
      }),

    // Grid layout
    sorted.length > 0 &&
      options.layout === "grid" &&
      h.div.class("grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3").children(
        sorted.map((asset) =>
          PealCard(h, {
            action: showFileInfo
              ? [PealBadge(h, { label: asset.contentType, tone: "neutral" })]
              : [],
            className: "flex flex-col justify-between",
            key: asset.id,
            children: [
              h.div.class("space-y-3").children(
                showPreview &&
                  h.div
                    .class(
                      "relative flex h-28 items-center justify-center overflow-hidden rounded-xl border border-gray-200 bg-gray-50 bg-[radial-gradient(#d1d5db_1px,transparent_1px)] [background-size:12px_12px] text-center dark:border-obsidian-700 dark:bg-obsidian-950 dark:bg-[radial-gradient(#27282b_1px,transparent_1px)]",
                    )
                    .children(
                      asset.publicUrl !== undefined &&
                        asset.publicUrl.length > 0 &&
                        mediaKindOf(asset.contentType) === "image" &&
                        h.img
                          .attrs({
                            alt: asset.altText || asset.filename,
                            loading: "lazy",
                            src: asset.publicUrl,
                          })
                          .class("h-full w-full object-cover"),
                      asset.publicUrl !== undefined &&
                        asset.publicUrl.length > 0 &&
                        mediaKindOf(asset.contentType) === "video" &&
                        h.video
                          .attrs({
                            muted: "",
                            playsinline: "",
                            preload: "metadata",
                            src: asset.publicUrl,
                          })
                          .class("h-full w-full object-cover"),
                      (asset.publicUrl === undefined ||
                        asset.publicUrl.length === 0 ||
                        mediaKindOf(asset.contentType) === "document") &&
                        h.div
                          .class(
                            "space-y-0.5 rounded-lg border border-border bg-card/90 px-3.5 py-2 shadow-2xs backdrop-blur-xs",
                          )
                          .children(
                            h.p
                              .class("text-xs font-medium tabular-nums text-foreground")
                              .children(asset.dimensions),
                            showFileInfo &&
                              h.p
                                .class("font-mono text-[11px] tabular-nums text-muted-foreground")
                                .children(
                                  asset.durationLabel === null
                                    ? formatMegabytes(asset.byteSize)
                                    : `${asset.durationLabel} · ${formatMegabytes(asset.byteSize)}`,
                                ),
                          ),
                    ),
                showAltText &&
                  PealInput(h, {
                    id: `alt-text-${asset.id}`,
                    label: "Alt text",
                    onInput: (altText) => options.onUpdateAltText(asset.id, altText),
                    value: asset.altText,
                  }),
                h.div.class("flex items-center justify-between gap-2 pt-1").children(
                  PealButton(h, {
                    children: ["Delete"],
                    onPress: options.onDeleteAsset(asset.id),
                    size: "sm",
                    variant: "ghost",
                  }),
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

    // List layout
    sorted.length > 0 &&
      options.layout === "list" &&
      PealSettingsListCard(h, {
        children: sorted.map((asset) =>
          h.div
            .key(`media-row-${asset.id}`)
            .class(
              "flex flex-col gap-3 px-5 py-3.5 text-[13px] transition-colors hover:bg-sidebar/50 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.div
                .class("min-w-0 md:col-span-4")
                .children(
                  h.p.class("truncate font-medium text-foreground").children(asset.filename),
                  showAltText &&
                    h.p.class("truncate text-xs text-muted-foreground").children(asset.altText),
                ),
              h.div
                .class("md:col-span-2")
                .children(PealBadge(h, { label: asset.contentType, tone: "neutral" })),
              h.div
                .class("font-mono text-xs tabular-nums text-muted-foreground md:col-span-3")
                .children(
                  showFileInfo
                    ? `${asset.dimensions} · ${formatMegabytes(asset.byteSize)}`
                    : asset.dimensions,
                ),
              h.div.class("flex flex-wrap items-center justify-end gap-2 md:col-span-3").children(
                PealButton(h, {
                  children: ["Use in post"],
                  onPress: options.onAttachToComposer(asset.id),
                  size: "sm",
                  variant: "secondary",
                }),
                PealButton(h, {
                  children: ["Delete"],
                  onPress: options.onDeleteAsset(asset.id),
                  size: "sm",
                  variant: "ghost",
                }),
              ),
            ),
        ),
        columns: [
          { className: "md:col-span-4", label: "File" },
          { className: "md:col-span-2", label: "Type" },
          { className: "md:col-span-3", label: "Specs" },
          { align: "right", className: "md:col-span-3", label: "" },
        ],
        footerText: `${formatViewingCount(sorted.length, options.assets.length, "asset")} · Original quality`,
        headerClassName: "md:grid-cols-12",
      }),
  );
};
