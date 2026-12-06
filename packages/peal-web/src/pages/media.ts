import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Film, Image, LayoutGrid, List, Trash2, Upload } from "lucide";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFileInput,
  uiFilterChip,
  uiKeyValueRow,
  uiSkeleton,
  uiStatusDot,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import { uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import { uiInspectorPane } from "peal-ui/effect/workspace/split-pane";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { BrowserClientsLayer, MediaUI } from "#api/domain-ui.ts";
import { MediaApi } from "#api/domain.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { browserTransfer, Transfer } from "#media/transfer.ts";
import { uploadApiOf } from "#media/upload-api.ts";
import { uploadFile } from "#media/upload-file.ts";

const MediaKindFilter = Schema.Literals(["", "image", "video"]);
const MediaLayoutMode = Schema.Literals(["grid", "list"]);

const UploadItemSchema = Schema.Struct({
  error: Schema.NullOr(Schema.String),
  fileName: Schema.String,
  localId: Schema.String,
  status: Schema.Literals(["done", "failed", "uploading"]),
});

const MediaMsg = UiSchema.TaggedEnum({
  ChangedKind: { kind: MediaKindFilter },
  ChangedLayout: { layout: MediaLayoutMode },
  ChangedSearch: { value: Schema.String },
  ChoseFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  ClearedSearch: {},
  ClickedConfirmDelete: {},
  ClickedMore: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedDeleteDialog: {},
  ClosedInspector: {},
  DismissedUpload: { localId: Schema.String },
  Done: {},
  Failed: { assetId: Schema.String, failure: MediaUI.DeleteAsset.error },
  InspectedAsset: { assetId: Schema.String },
  RequestedDelete: { assetId: Schema.String },
  UploadCompleted: { localId: Schema.String },
  UploadFailed: { localId: Schema.String, message: Schema.String },
});

const retryMediaListCmd = Command.make("MediaPage/RetryList", {}, () => MediaUI.List.invalidate());

const newUploadId = (): string =>
  `up_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;

const uploadMediaCmd = Command.make(
  "MediaPage/UploadFile",
  {
    args: Schema.Struct({
      file: Schema.instanceOf(File),
      localId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ file, localId, workspaceId }) =>
    MediaApi.Client.pipe(
      Effect.flatMap((client) =>
        uploadFile(uploadApiOf(client, workspaceId), file, {
          altText: "",
          events: {
            onCompleting: () => {},
            onPrepared: () => {},
            onProgress: () => {},
          },
        }),
      ),
      Effect.provide(BrowserClientsLayer),
      Effect.provideService(Transfer, browserTransfer),
      Effect.tap(() => MediaUI.List.invalidate()),
      Effect.match({
        onFailure: (err) => MediaMsg.UploadFailed({ localId, message: err.reason }),
        onSuccess: () => MediaMsg.UploadCompleted({ localId }),
      }),
    ),
);

const runDeleteAsset = (assetId: string, workspaceId: string, commandId?: string) =>
  MediaUI.DeleteAsset.make({
    commandId,
    input: {
      assetId: MediaAssetId.make(assetId),
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => MediaMsg.Failed({ assetId, failure }),
      onSuccess: () => MediaMsg.Done(),
    }),
  );

const formatBytes = (bytes: number): string => {
  if (bytes >= 1_048_576) {
    return `${(bytes / 1_048_576).toFixed(1)} MB`;
  }

  if (bytes >= 1_024) {
    return `${Math.round(bytes / 1_024)} KB`;
  }

  return `${bytes} B`;
};

const assetKindOf = (contentType: string): "audio" | "document" | "image" | "video" => {
  if (contentType.startsWith("image/")) {
    return "image";
  }

  if (contentType.startsWith("video/")) {
    return "video";
  }

  if (contentType.startsWith("audio/")) {
    return "audio";
  }

  return "document";
};

const assetStatusTone = (status: string): StatusTone => {
  if (status === "ready") {
    return "success";
  }

  if (status === "rejected") {
    return "destructive";
  }

  return "brand";
};

export const MediaPage = Html.component({
  message: MediaMsg,
  model: Schema.Struct({
    confirmDeleteAssetId: Schema.NullOr(Schema.String),
    failedAssetId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(MediaUI.DeleteAsset.error),
    inspectedAssetId: Schema.NullOr(Schema.String),
    kind: MediaKindFilter,
    layout: MediaLayoutMode,
    search: Schema.String,
    uploads: Schema.Array(UploadItemSchema),
  }),
  name: "MediaPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    assets: {
      args: ({ model }) => ({
        input: {
          ...(model.kind === "" ? {} : { kind: model.kind }),
          ...(model.search.trim() === "" ? {} : { name: model.search.trim() }),
        },
      }),
      query: MediaUI.List,
    },
  },
}).make({
  init: () => ({
    confirmDeleteAssetId: null,
    failedAssetId: null,
    failure: null,
    inspectedAssetId: null,
    kind: "",
    layout: "list",
    search: "",
    uploads: [],
  }),
  update: {
    ChangedKind: ($, { kind }) => $.evolve({ kind }),
    ChangedLayout: ($, { layout }) => $.evolve({ layout }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ChoseFiles: ($, { files }) => {
      if (files.length === 0) {
        return $.model;
      }

      const entries = files.map((file) => ({
        file,
        item: {
          error: null,
          fileName: file.name,
          localId: newUploadId(),
          status: "uploading" as const,
        },
      }));

      return $.evolve({
        uploads: (prev) => [...entries.map((entry) => entry.item), ...prev],
      }).run(
        ...entries.map((entry) =>
          uploadMediaCmd.make({
            file: entry.file,
            localId: entry.item.localId,
            workspaceId: $.props.workspaceId,
          }),
        ),
      );
    },
    ClearedSearch: ($) => $.evolve({ kind: "", search: "" }),
    ClickedConfirmDelete: ($) => {
      const targetId = $.model.confirmDeleteAssetId;

      if (targetId === null) {
        return $.model;
      }

      return $.evolve({
        confirmDeleteAssetId: null,
        failedAssetId: null,
        failure: null,
        inspectedAssetId: $.model.inspectedAssetId === targetId ? null : $.model.inspectedAssetId,
      }).run(runDeleteAsset(targetId, $.props.workspaceId));
    },
    ClickedMore: ($) => $.loadMore("assets"),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.failedAssetId === null
        ? $.model
        : $.evolve({ failedAssetId: null, failure: null }).run(
            runDeleteAsset($.model.failedAssetId, $.props.workspaceId, commandId),
          ),
    ClickedRetryRead: ($) => $.run(retryMediaListCmd.make().pipe(Command.asNoop)),
    ClosedDeleteDialog: ($) => $.evolve({ confirmDeleteAssetId: null }),
    ClosedInspector: ($) => $.evolve({ inspectedAssetId: null }),
    DismissedUpload: ($, { localId }) =>
      $.evolve({ uploads: (prev) => prev.filter((item) => item.localId !== localId) }),
    Done: ($) => $.evolve({ failedAssetId: null, failure: null }),
    Failed: ($, { assetId, failure }) => $.evolve({ failedAssetId: assetId, failure }),
    InspectedAsset: ($, { assetId }) =>
      $.evolve({ inspectedAssetId: $.model.inspectedAssetId === assetId ? null : assetId }),
    RequestedDelete: ($, { assetId }) => $.evolve({ confirmDeleteAssetId: assetId }),
    UploadCompleted: ($, { localId }) =>
      $.evolve({
        uploads: (prev) =>
          prev.map((item) =>
            item.localId === localId ? { ...item, error: null, status: "done" as const } : item,
          ),
      }),
    UploadFailed: ($, { localId, message }) =>
      $.evolve({
        uploads: (prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, error: message, status: "failed" as const }
              : item,
          ),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const hasFilter = model.search.trim() !== "" || model.kind !== "";

    const formatDate = (at: DateTime.Utc): string =>
      new Intl.DateTimeFormat(h.props.locale === "fr" ? "fr-FR" : "en-US", {
        dateStyle: "medium",
      }).format(DateTime.toDateUtc(at));

    const assetsList = Option.match(AsyncResult.value(h.queries.assets), {
      onNone: () => [],
      onSome: (v) => v.items,
    });

    const deleteTarget =
      model.confirmDeleteAssetId !== null
        ? (assetsList.find((a) => a.assetId === model.confirmDeleteAssetId) ?? null)
        : null;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          h.input
            .attrs({
              "aria-label": tr.t("Media.library.search"),
              "data-slot": "view-bar-search",
              placeholder: tr.t("Media.library.searchPlaceholder"),
              type: "search",
              value: model.search,
            })
            .class(
              "hairline h-7 w-48 shrink-0 rounded-full bg-surface-2/50 px-3 text-ui-xs text-foreground placeholder:text-ink-tertiary outline-none transition-[background-color,border-color,box-shadow] duration-150 focus:border-brand-focus focus:bg-surface-1 focus:ring-1 focus:ring-brand-focus/40",
            )
            .on("input", (event) => MediaMsg.ChangedSearch({ value: event.value })),
          uiToggleGroup(h, {
            ariaLabel: tr.t("Media.library.kindFilter"),
            items: [
              { label: tr.t("Media.library.title"), value: "" },
              {
                icon: Image,
                label: tr.t("Media.library.kind", { kind: "image" }),
                value: "image",
              },
              {
                icon: Film,
                label: tr.t("Media.library.kind", { kind: "video" }),
                value: "video",
              },
            ],
            key: "media-kind-filter",
            onChange: (values) => {
              const next = values[0];
              const kind = next === "image" || next === "video" ? next : "";

              return MediaMsg.ChangedKind({ kind });
            },
            value: [model.kind],
            variant: "pill",
          }),
          hasFilter &&
            uiFilterChip(h, {
              label: tr.t("Media.library.clearSearch"),
              onRemove: MediaMsg.ClearedSearch(),
              removeAriaLabel: tr.t("Media.library.clearSearch"),
              tone: "brand",
            }),
        ],
        right: [
          uiToggleGroup(h, {
            ariaLabel: tr.t("Lists.layout"),
            items: [
              { icon: List, label: tr.t("Posts.List.layoutList"), value: "list" },
              { icon: LayoutGrid, label: tr.t("Media.library.title"), value: "grid" },
            ],
            key: "media-layout-toggle",
            onChange: (values) =>
              MediaMsg.ChangedLayout({ layout: values[0] === "grid" ? "grid" : "list" }),
            value: [model.layout],
            variant: "pill",
          }),
          h.label
            .class(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3 text-xs font-medium text-white hover:bg-brand-hover surface-highlight",
            )
            .children(
              icon(h, Upload, "size-3.5"),
              tr.t("Media.library.upload"),
              uiFileInput(h, {
                accept: "image/*,video/*,audio/*,application/pdf",
                multiple: true,
              }).on("change", ({ files }) => MediaMsg.ChoseFiles({ files: [...files] })),
            ),
        ],
      }),
      model.failure !== null &&
        h.div.class("p-4 pb-0").children(
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => MediaMsg.ClickedRetryCommand({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        ),
      model.uploads.length > 0 &&
        h.div
          .class("flex flex-col gap-1.5 border-b border-hairline-tertiary bg-surface-2 px-4 py-2")
          .children(
            ...model.uploads.map((upload) =>
              h.div
                .key(upload.localId)
                .class("flex items-center justify-between gap-2 text-xs")
                .children(
                  h.span.class("truncate font-medium text-foreground").children(upload.fileName),
                  h.div.class("flex shrink-0 items-center gap-2").children(
                    uiBadge(
                      h,
                      tr.t(
                        `Media.uploader.phase.${upload.status === "uploading" ? "sending" : upload.status}`,
                      ),
                      upload.status === "failed"
                        ? "destructive"
                        : upload.status === "done"
                          ? "outline"
                          : "secondary",
                    ),
                    upload.status !== "uploading" &&
                      uiButton(h, {
                        onPress: MediaMsg.DismissedUpload({ localId: upload.localId }),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Media.uploader.remove")),
                  ),
                ),
            ),
          ),
      AsyncResult.isFailure(h.queries.assets) &&
        h.div.class("p-4").children(
          readFailureAlert(h, readFailureOf(h.queries.assets), {
            fallbackKey: "Media.library.loadFailed",
            locale: h.props.locale,
            onRetry: MediaMsg.ClickedRetryRead(),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.assets), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.assets)
            ? null
            : h.div
                .class("flex flex-col gap-2 p-4")
                .children(uiSkeleton(h, "h-10 w-full"), uiSkeleton(h, "h-10 w-full")),
        onSome: (value) => {
          const { items } = value;

          if (items.length === 0) {
            return h.div.class("p-6").children(
              hasFilter
                ? uiEmptyState(h, {
                    action: uiButton(h, {
                      onPress: MediaMsg.ClearedSearch(),
                      size: "sm",
                      variant: "outline",
                    }).children(tr.t("Media.library.clearSearch")),
                    description: tr.t("Media.library.noMatchHint"),
                    title: tr.t("Media.library.noMatchTitle"),
                  })
                : uiEmptyState(h, {
                    description: tr.t("Media.library.empty"),
                    title: tr.t("Media.library.emptyTitle"),
                  }),
            );
          }

          const inspected =
            model.inspectedAssetId !== null
              ? (items.find((a) => a.assetId === model.inspectedAssetId) ?? null)
              : null;

          const countLine = h.p
            .class("px-3 pt-2 font-mono text-xs tabular-nums text-ink-tertiary")
            .children(
              tr.t("Media.library.resultsShown", {
                count: items.length,
                more: value.more._tag === "Available" ? "true" : "false",
              }),
            );

          return h.div.class("flex min-h-0 flex-1").children(
            h.div.class("flex min-w-0 flex-1 flex-col overflow-y-auto").children(
              countLine,
              model.layout === "grid"
                ? h.div.class("grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3").children(
                    ...items.map((item) => {
                      const kind = assetKindOf(item.contentType);
                      const isActive = model.inspectedAssetId === item.assetId;

                      return h.div
                        .key(item.assetId)
                        .class(
                          isActive
                            ? "flex cursor-pointer flex-col gap-2 rounded-lg border border-brand bg-surface-2 p-3"
                            : "hairline rounded-card flex cursor-pointer flex-col gap-2 bg-surface-2/45 p-3 shadow-card transition-colors duration-150 hover:bg-surface-2/75",
                        )
                        .on("click", () => MediaMsg.InspectedAsset({ assetId: item.assetId }))
                        .children(
                          h.div
                            .class("flex items-center justify-between gap-2")
                            .children(
                              h.span
                                .class(
                                  "inline-flex items-center gap-1.5 text-xs font-medium text-foreground",
                                )
                                .children(
                                  uiStatusDot(h, assetStatusTone(item.status)),
                                  tr.t("Media.library.kind", { kind }),
                                ),
                              h.span
                                .class("font-mono text-xs tabular-nums text-ink-tertiary")
                                .children(formatBytes(item.byteSize)),
                            ),
                          h.span
                            .class("truncate font-mono text-xs text-ink-muted")
                            .children(item.assetId),
                          h.div
                            .class("flex items-center justify-between gap-2")
                            .children(
                              h.span
                                .class("font-mono text-xs tabular-nums text-ink-tertiary")
                                .children(formatDate(item.createdAt)),
                              item.aiGenerated &&
                                uiBadge(h, tr.t("Media.library.aiGenerated"), "outline"),
                            ),
                        );
                    }),
                  )
                : uiDataList(h, {
                    ariaLabel: tr.t("Media.library.title"),
                    children: items.map((item) => {
                      const kind = assetKindOf(item.contentType);

                      return uiDataRow(h, {
                        active: model.inspectedAssetId === item.assetId,
                        identifier: formatBytes(item.byteSize),
                        onOpen: MediaMsg.InspectedAsset({ assetId: item.assetId }),
                        rowKey: item.assetId,
                        timestamp: formatDate(item.createdAt),
                        title: `${tr.t("Media.library.kind", { kind })} · ${item.contentType}`,
                        tone: assetStatusTone(item.status),
                        trailing: [
                          item.aiGenerated &&
                            uiBadge(h, tr.t("Media.library.aiGenerated"), "outline"),
                          uiBadge(h, tr.t(`Media.status.${item.status}`), "secondary"),
                          uiButton(h, {
                            ariaLabel: tr.t("Media.library.deleteLabel", { kind }),
                            onPress: MediaMsg.RequestedDelete({ assetId: item.assetId }),
                            size: "icon-xs",
                            variant: "ghost",
                          }).children(icon(h, Trash2, "size-3.5")),
                        ],
                      });
                    }),
                  }),
              value.more._tag === "Available" &&
                h.div.class("flex justify-center p-3").children(
                  uiButton(h, {
                    onPress: MediaMsg.ClickedMore(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("Media.library.loadMore")),
                ),
            ),
            inspected !== null &&
              uiInspectorPane(h, {
                actions: uiButton(h, {
                  onPress: MediaMsg.RequestedDelete({ assetId: inspected.assetId }),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Trash2, "size-3"), tr.t("Media.library.delete")),
                body: [
                  uiKeyValueRow(h, {
                    children: h.span
                      .class("truncate font-mono text-xs")
                      .children(inspected.assetId),
                    label: "ID",
                  }),
                  uiKeyValueRow(h, {
                    children: h.span.class("font-mono text-xs").children(inspected.contentType),
                    label: tr.t("Media.library.kindFilter"),
                  }),
                  uiKeyValueRow(h, {
                    children: h.span
                      .class("font-mono text-xs tabular-nums")
                      .children(formatBytes(inspected.byteSize)),
                    label: tr.t("Media.library.title"),
                  }),
                  uiKeyValueRow(h, {
                    children: uiBadge(h, tr.t(`Media.status.${inspected.status}`), "secondary"),
                    label: tr.t("Posts.List.status"),
                  }),
                  uiKeyValueRow(h, {
                    children: h.span
                      .class("font-mono text-xs tabular-nums")
                      .children(formatDate(inspected.createdAt)),
                    label: tr.t("Posts.List.orderCreated"),
                  }),
                  inspected.aiGenerated &&
                    uiAlert(h, { description: tr.t("Media.library.aiGenerated") }),
                ],
                closeLabel: tr.t("Media.library.previewClose"),
                onClose: MediaMsg.ClosedInspector(),
                subtitle: formatBytes(inspected.byteSize),
                title: tr.t("Media.library.kind", { kind: assetKindOf(inspected.contentType) }),
              }),
          );
        },
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Media.library.keep"),
        confirmLabel: tr.t("Media.library.deleteConfirm"),
        description: tr.t("Media.library.deleteDescription"),
        destructive: true,
        key: "media-delete-confirm",
        onCancel: () => MediaMsg.ClosedDeleteDialog(),
        onConfirm: () => MediaMsg.ClickedConfirmDelete(),
        open: model.confirmDeleteAssetId !== null,
        title: tr.t("Media.library.deleteTitle", {
          kind: deleteTarget !== null ? assetKindOf(deleteTarget.contentType) : "image",
        }),
      }),
    );
  },
});
