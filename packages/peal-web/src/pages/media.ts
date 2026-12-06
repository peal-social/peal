import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ExternalLink,
  FileText,
  Film,
  Image,
  LayoutGrid,
  List,
  Music,
  Trash2,
  Upload,
} from "lucide";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFileDrop,
  uiFileInput,
  uiFilterChip,
  uiKeyValueRow,
  uiSkeleton,
  uiStatusDot,
  uiSwitch,
  uiTextarea,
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

const isSafePreviewUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" &&
  (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("/"));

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

const kindIconOf = (kind: "audio" | "document" | "image" | "video") => {
  switch (kind) {
    case "image": {
      return Image;
    }

    case "video": {
      return Film;
    }

    case "audio": {
      return Music;
    }

    default: {
      return FileText;
    }
  }
};

// ---------------------------------------------------------------------------
// Media Asset Preview (signed MediaUI.Download thumbnail / player)
// ---------------------------------------------------------------------------

const MediaPreviewMsg = UiSchema.TaggedEnum({});

const MediaAssetPreview = Html.component({
  message: MediaPreviewMsg,
  model: Schema.Struct({}),
  name: "MediaAssetPreview",
  props: Schema.Struct({
    assetId: Schema.String,
    contentType: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    mode: Schema.Literals(["card", "inspector", "row"]),
    ready: Schema.Boolean,
  }),
  queries: {
    download: {
      args: ({ props }) =>
        props.ready ? { input: { assetId: MediaAssetId.make(props.assetId) } } : undefined,
      query: MediaUI.Download,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const kind = assetKindOf(h.props.contentType);
    const KindIcon = kindIconOf(kind);
    const kindLabel = tr.t("Media.library.kind", { kind });

    const containerClass =
      h.props.mode === "row"
        ? "hairline relative inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-2"
        : h.props.mode === "inspector"
          ? "hairline relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-card bg-surface-2"
          : "hairline relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md bg-surface-2";

    const fallbackIconSize =
      h.props.mode === "row"
        ? "size-3.5 text-ink-tertiary"
        : h.props.mode === "inspector"
          ? "size-8 text-ink-tertiary"
          : "size-6 text-ink-tertiary";

    if (!h.props.ready) {
      return h.div.class(containerClass).children(icon(h, KindIcon, fallbackIconSize));
    }

    return Option.match(AsyncResult.value(h.queries.download), {
      onNone: () =>
        h.div
          .class(containerClass)
          .children(
            AsyncResult.isFailure(h.queries.download)
              ? icon(h, KindIcon, fallbackIconSize)
              : h.props.mode === "row"
                ? icon(h, KindIcon, fallbackIconSize)
                : uiSkeleton(h, "h-full w-full"),
          ),
      onSome: ({ download }) => {
        const url = download.url;

        if (!isSafePreviewUrl(url)) {
          return h.div.class(containerClass).children(icon(h, KindIcon, fallbackIconSize));
        }

        if (kind === "image") {
          return h.div.class(containerClass).children(
            h.img
              .attrs({
                alt: kindLabel,
                loading: "lazy",
                src: url,
              })
              .class(
                h.props.mode === "inspector"
                  ? "h-full w-full object-contain"
                  : "h-full w-full object-cover",
              ),
          );
        }

        if (kind === "video") {
          return h.div.class(containerClass).children(
            h.video
              .attrs({
                ...(h.props.mode === "inspector"
                  ? { controls: "true" }
                  : { muted: "true", playsinline: "true" }),
                preload: "metadata",
                src: url,
              })
              .class(
                h.props.mode === "inspector"
                  ? "h-full w-full object-contain"
                  : "h-full w-full object-cover",
              ),
          );
        }

        if (kind === "audio" && h.props.mode === "inspector") {
          return h.div
            .class("hairline flex w-full flex-col items-center gap-2 rounded-card bg-surface-2 p-4")
            .children(
              icon(h, Music, "size-6 text-ink-tertiary"),
              h.audio.attrs({ controls: "true", src: url }).class("w-full"),
            );
        }

        if (kind === "document" && h.props.mode === "inspector") {
          return h.div
            .class("hairline flex w-full flex-col items-center gap-2 rounded-card bg-surface-2 p-4")
            .children(
              icon(h, FileText, "size-6 text-ink-tertiary"),
              h.a
                .attrs({
                  href: url,
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class(
                  "hairline inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-1 px-3 text-ui-xs font-medium text-foreground transition-colors duration-150 hover:bg-surface-3",
                )
                .children(tr.t("Media.library.openDocument"), icon(h, ExternalLink, "size-3")),
            );
        }

        return h.div.class(containerClass).children(icon(h, KindIcon, fallbackIconSize));
      },
    });
  },
});

// ---------------------------------------------------------------------------
// Media Asset Inspector Details (MediaUI.Details + DescribeAsset + MarkAiGenerated)
// ---------------------------------------------------------------------------

const InspectorAction = Schema.Union([
  Schema.TaggedStruct("Describe", { altText: Schema.String }),
  Schema.TaggedStruct("MarkAi", { aiGenerated: Schema.Boolean }),
]);

const InspectorFailure = Schema.Union([MediaUI.DescribeAsset.error, MediaUI.MarkAiGenerated.error]);

const MediaDetailsMsg = UiSchema.TaggedEnum({
  ChangedAltText: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedSaveAltText: {},
  SavedAltText: {},
  SavedAiFlag: {},
  CommandFailed: { action: InspectorAction, failure: InspectorFailure },
  ToggledAiGenerated: { aiGenerated: Schema.Boolean },
});

const runDescribeAsset = (
  assetId: string,
  workspaceId: string,
  altText: string,
  commandId?: string,
) =>
  MediaUI.DescribeAsset.make({
    commandId,
    input: {
      altText,
      assetId: MediaAssetId.make(assetId),
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        MediaDetailsMsg.CommandFailed({ action: { _tag: "Describe", altText }, failure }),
      onSuccess: () => MediaDetailsMsg.SavedAltText(),
    }),
  );

const runMarkAiGenerated = (
  assetId: string,
  workspaceId: string,
  aiGenerated: boolean,
  commandId?: string,
) =>
  MediaUI.MarkAiGenerated.make({
    commandId,
    input: {
      aiGenerated,
      assetId: MediaAssetId.make(assetId),
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        MediaDetailsMsg.CommandFailed({ action: { _tag: "MarkAi", aiGenerated }, failure }),
      onSuccess: () => MediaDetailsMsg.SavedAiFlag(),
    }),
  );

const MediaInspectorDetails = Html.component({
  message: MediaDetailsMsg,
  model: Schema.Struct({
    altDraft: Schema.NullOr(Schema.String),
    failedAction: Schema.NullOr(InspectorAction),
    failure: Schema.NullOr(InspectorFailure),
    savedNotice: Schema.Boolean,
    saving: Schema.Boolean,
  }),
  name: "MediaInspectorDetails",
  props: Schema.Struct({
    assetId: Schema.String,
    byteSize: Schema.Int,
    contentType: Schema.String,
    createdAtLabel: Schema.String,
    initialAiGenerated: Schema.Boolean,
    locale: Schema.Literals(["en", "fr"]),
    status: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) => ({ key: MediaAssetId.make(props.assetId) }),
      query: MediaUI.Details,
    },
  },
}).make({
  init: () => ({
    altDraft: null,
    failedAction: null,
    failure: null,
    savedNotice: false,
    saving: false,
  }),
  update: {
    ChangedAltText: ($, { value }) => $.evolve({ altDraft: value, savedNotice: false }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.failedAction === null || $.model.saving) {
        return $.model;
      }

      const action = $.model.failedAction;

      if (action._tag === "Describe") {
        return $.evolve({ failedAction: null, failure: null, saving: true }).run(
          runDescribeAsset($.props.assetId, $.props.workspaceId, action.altText, commandId),
        );
      }

      return $.evolve({ failedAction: null, failure: null, saving: true }).run(
        runMarkAiGenerated($.props.assetId, $.props.workspaceId, action.aiGenerated, commandId),
      );
    },
    ClickedSaveAltText: ($) => {
      if ($.model.saving || $.model.altDraft === null) {
        return $.model;
      }

      return $.evolve({ failedAction: null, failure: null, savedNotice: false, saving: true }).run(
        runDescribeAsset($.props.assetId, $.props.workspaceId, $.model.altDraft),
      );
    },
    CommandFailed: ($, { action, failure }) =>
      $.evolve({ failedAction: action, failure, saving: false }),
    SavedAiFlag: ($) => $.evolve({ failedAction: null, failure: null, saving: false }),
    SavedAltText: ($) =>
      $.evolve({ failedAction: null, failure: null, savedNotice: true, saving: false }),
    ToggledAiGenerated: ($, { aiGenerated }) =>
      $.model.saving
        ? $.model
        : $.evolve({ failedAction: null, failure: null, saving: true }).run(
            runMarkAiGenerated($.props.assetId, $.props.workspaceId, aiGenerated),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const liveDetails = Option.flatMap(AsyncResult.value(h.queries.details), ({ state }) => state);

    const fileName = Option.match(liveDetails, {
      onNone: () => null,
      onSome: (d) => d.fileName,
    });

    const serverAltText = Option.match(liveDetails, {
      onNone: () => "",
      onSome: (d) => d.altText ?? "",
    });

    const aiGenerated = Option.match(liveDetails, {
      onNone: () => h.props.initialAiGenerated,
      onSome: (d) => d.aiGenerated,
    });

    const metadata = Option.match(liveDetails, {
      onNone: () => null,
      onSome: (d) => d.metadata,
    });

    const holdersCount = Option.match(liveDetails, {
      onNone: () => 0,
      onSome: (d) => d.holders.length,
    });

    const altValue = model.altDraft ?? serverAltText;
    const altDirty = model.altDraft !== null && model.altDraft !== serverAltText;

    return h.div.class("flex flex-col gap-3").children(
      MediaAssetPreview(h, {
        key: `preview-inspector-${h.props.assetId}`,
        props: {
          assetId: h.props.assetId,
          contentType: h.props.contentType,
          locale: h.props.locale,
          mode: "inspector",
          ready: h.props.status === "ready",
        },
      }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => MediaDetailsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      fileName !== null &&
        h.p.class("truncate text-ui-xs font-medium text-foreground").children(fileName),
      uiKeyValueRow(h, {
        children: h.span.class("font-mono text-xs").children(h.props.contentType),
        label: tr.t("Media.library.kindFilter"),
      }),
      uiKeyValueRow(h, {
        children: h.span
          .class("font-mono text-xs tabular-nums")
          .children(formatBytes(h.props.byteSize)),
        label: tr.t("Media.library.title"),
      }),
      metadata !== null &&
        metadata.width !== null &&
        metadata.height !== null &&
        uiKeyValueRow(h, {
          children: h.span
            .class("font-mono text-xs tabular-nums")
            .children(`${String(metadata.width)} × ${String(metadata.height)}`),
          label: tr.t("Media.library.dimensions"),
        }),
      metadata !== null &&
        metadata.durationMs !== null &&
        uiKeyValueRow(h, {
          children: h.span
            .class("font-mono text-xs tabular-nums")
            .children(`${String(Math.round(metadata.durationMs / 1000))}s`),
          label: tr.t("Media.library.duration"),
        }),
      metadata !== null &&
        metadata.pages !== null &&
        uiKeyValueRow(h, {
          children: h.span.class("font-mono text-xs tabular-nums").children(String(metadata.pages)),
          label: tr.t("Media.library.pages"),
        }),
      uiKeyValueRow(h, {
        children: uiBadge(h, tr.t(`Media.status.${h.props.status}`), "secondary"),
        label: tr.t("Posts.List.status"),
      }),
      uiKeyValueRow(h, {
        children: h.span.class("font-mono text-xs tabular-nums").children(h.props.createdAtLabel),
        label: tr.t("Posts.List.orderCreated"),
      }),
      holdersCount > 0 &&
        uiKeyValueRow(h, {
          children: uiBadge(h, String(holdersCount), "outline"),
          label: tr.t("Media.library.inUse"),
        }),
      // AI-generated toggle (MediaUI.MarkAiGenerated)
      h.div.class("hairline-t flex items-center justify-between gap-2 pt-3").children(
        h.label
          .attr("for", `media-ai-${h.props.assetId}`)
          .class("text-ui-xs font-medium text-foreground")
          .children(tr.t("Media.library.aiGenerated")),
        uiSwitch(h, {
          ariaLabel: tr.t("Media.library.aiGenerated"),
          checked: aiGenerated,
          disabled: model.saving,
          id: `media-ai-${h.props.assetId}`,
          onToggle: (checked) => MediaDetailsMsg.ToggledAiGenerated({ aiGenerated: checked }),
        }),
      ),
      // Alt-text editor (MediaUI.DescribeAsset)
      h.div.class("hairline-t flex flex-col gap-1.5 pt-3").children(
        h.label
          .attr("for", `media-alt-${h.props.assetId}`)
          .class(labelClasses)
          .children(tr.t("Media.uploader.altText")),
        uiTextarea(h, {
          disabled: model.saving,
          id: `media-alt-${h.props.assetId}`,
          onUpdate: (value) => MediaDetailsMsg.ChangedAltText({ value }),
          placeholder: tr.t("Media.uploader.altTextHint"),
          rows: 3,
          value: altValue,
        }),
        h.div.class("flex items-center justify-between gap-2").children(
          h.span
            .class("text-ui-xs text-ink-tertiary")
            .children(model.savedNotice ? tr.t("Media.uploader.altTextSaved") : ""),
          uiButton(h, {
            className: "rounded-full",
            disabled: model.saving || !altDirty,
            onPress: MediaDetailsMsg.ClickedSaveAltText(),
            size: "xs",
            variant: "secondary",
          }).children(
            model.saving ? tr.t("Media.uploader.altTextSaving") : tr.t("Articles.editor.save"),
          ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Media Library Page (/media)
// ---------------------------------------------------------------------------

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
  ToggledDropzone: {},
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

const mediaAcceptList = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "application/pdf",
] as const;

export const MediaPage = Html.component({
  message: MediaMsg,
  model: Schema.Struct({
    confirmDeleteAssetId: Schema.NullOr(Schema.String),
    dropzoneOpen: Schema.Boolean,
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
    dropzoneOpen: false,
    failedAssetId: null,
    failure: null,
    inspectedAssetId: null,
    kind: "",
    layout: "grid",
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
    Failed: ($, { assetId, failure }) =>
      failure._tag === "TimedOut"
        ? $.evolve({ failedAssetId: null, failure: null })
        : $.evolve({ failedAssetId: assetId, failure }),
    InspectedAsset: ($, { assetId }) =>
      $.evolve({ inspectedAssetId: $.model.inspectedAssetId === assetId ? null : assetId }),
    RequestedDelete: ($, { assetId }) => $.evolve({ confirmDeleteAssetId: assetId }),
    ToggledDropzone: ($) => $.evolve({ dropzoneOpen: !$.model.dropzoneOpen }),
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

    const dropzone = uiFileDrop(h, {
      accept: mediaAcceptList,
      className: "hairline rounded-card bg-surface-2/40",
      description: tr.t("Media.uploader.accepted"),
      key: "media-library-drop",
      label: tr.t("Media.uploader.choose"),
      multiple: true,
      onPick: (files) => MediaMsg.ChoseFiles({ files: [...files] }),
    });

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
              { icon: LayoutGrid, label: tr.t("Media.library.title"), value: "grid" },
              { icon: List, label: tr.t("Posts.List.layoutList"), value: "list" },
            ],
            key: "media-layout-toggle",
            onChange: (values) =>
              MediaMsg.ChangedLayout({ layout: values[0] === "list" ? "list" : "grid" }),
            value: [model.layout],
            variant: "pill",
          }),
          h.label
            .class(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3 text-ui-xs font-medium text-white transition-colors duration-150 hover:bg-brand-hover surface-highlight",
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
      model.dropzoneOpen && h.div.class("px-4 pt-3").children(dropzone),
      model.uploads.length > 0 &&
        h.div.class("hairline-b flex flex-col gap-1.5 bg-surface-2/60 px-4 py-2").children(
          ...model.uploads.map((upload) =>
            h.div
              .key(upload.localId)
              .class("flex items-center justify-between gap-2 text-ui-xs")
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
                .class("grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3")
                .children(
                  uiSkeleton(h, "h-44 w-full"),
                  uiSkeleton(h, "h-44 w-full"),
                  uiSkeleton(h, "h-44 w-full"),
                ),
        onSome: (value) => {
          const { items } = value;

          if (items.length === 0) {
            return h.div.class("mx-auto flex w-full max-w-2xl flex-col gap-4 p-6").children(
              hasFilter
                ? uiEmptyState(h, {
                    action: uiButton(h, {
                      className: "rounded-full",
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
              !hasFilter && dropzone,
            );
          }

          const inspected =
            model.inspectedAssetId !== null
              ? (items.find((a) => a.assetId === model.inspectedAssetId) ?? null)
              : null;

          const countLine = h.div
            .class("flex items-center justify-between gap-2 px-3 pt-2")
            .children(
              h.p.class("font-mono text-ui-xs tabular-nums text-ink-tertiary").children(
                tr.t("Media.library.resultsShown", {
                  count: items.length,
                  more: value.more._tag === "Available" ? "true" : "false",
                }),
              ),
              uiButton(h, {
                className: "rounded-full",
                onPress: MediaMsg.ToggledDropzone(),
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Upload, "size-3"), tr.t("Media.uploader.title")),
            );

          return h.div.class("flex min-h-0 flex-1").children(
            h.div.class("flex min-w-0 flex-1 flex-col overflow-y-auto").children(
              countLine,
              model.layout === "grid"
                ? h.div.class("grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3").children(
                    ...items.map((item) => {
                      const kind = assetKindOf(item.contentType);
                      const isActive = model.inspectedAssetId === item.assetId;
                      const subtype = item.contentType.split("/")[1]?.toUpperCase() ?? kind;

                      return h.div
                        .key(item.assetId)
                        .class(
                          isActive
                            ? "hairline-strong rounded-card flex cursor-pointer flex-col gap-2 bg-surface-2 p-2.5 ring-1 ring-brand"
                            : "hairline rounded-card flex cursor-pointer flex-col gap-2 bg-surface-2/45 p-2.5 shadow-card transition-colors duration-150 hover:bg-surface-2/75",
                        )
                        .on("click", () => MediaMsg.InspectedAsset({ assetId: item.assetId }))
                        .children(
                          MediaAssetPreview(h, {
                            key: `preview-card-${item.assetId}`,
                            props: {
                              assetId: item.assetId,
                              contentType: item.contentType,
                              locale: h.props.locale,
                              mode: "card",
                              ready: item.status === "ready",
                            },
                          }),
                          h.div
                            .class("flex items-center justify-between gap-2 px-0.5")
                            .children(
                              h.span
                                .class(
                                  "inline-flex items-center gap-1.5 text-ui-xs font-medium text-foreground",
                                )
                                .children(
                                  uiStatusDot(h, assetStatusTone(item.status)),
                                  `${tr.t("Media.library.kind", { kind })} · ${subtype}`,
                                ),
                              h.span
                                .class("font-mono text-ui-xs tabular-nums text-ink-tertiary")
                                .children(formatBytes(item.byteSize)),
                            ),
                          h.div
                            .class("flex items-center justify-between gap-2 px-0.5")
                            .children(
                              h.span
                                .class("font-mono text-ui-xs tabular-nums text-ink-tertiary")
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
                      const subtype = item.contentType.split("/")[1]?.toUpperCase() ?? kind;

                      return uiDataRow(h, {
                        active: model.inspectedAssetId === item.assetId,
                        identifier: formatBytes(item.byteSize),
                        leading: MediaAssetPreview(h, {
                          key: `preview-row-${item.assetId}`,
                          props: {
                            assetId: item.assetId,
                            contentType: item.contentType,
                            locale: h.props.locale,
                            mode: "row",
                            ready: item.status === "ready",
                          },
                        }),
                        onOpen: MediaMsg.InspectedAsset({ assetId: item.assetId }),
                        rowKey: item.assetId,
                        timestamp: formatDate(item.createdAt),
                        title: `${tr.t("Media.library.kind", { kind })} · ${subtype}`,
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
                    className: "rounded-full",
                    disabled: h.queries.assets.waiting,
                    onPress: MediaMsg.ClickedMore(),
                    size: "xs",
                    variant: "outline",
                  }).children(tr.t("Media.library.loadMore")),
                ),
            ),
            inspected !== null &&
              uiInspectorPane(h, {
                actions: uiButton(h, {
                  className: "rounded-full",
                  onPress: MediaMsg.RequestedDelete({ assetId: inspected.assetId }),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Trash2, "size-3"), tr.t("Media.library.delete")),
                body: MediaInspectorDetails(h, {
                  key: `details-${inspected.assetId}`,
                  props: {
                    assetId: inspected.assetId,
                    byteSize: inspected.byteSize,
                    contentType: inspected.contentType,
                    createdAtLabel: formatDate(inspected.createdAt),
                    initialAiGenerated: inspected.aiGenerated,
                    locale: h.props.locale,
                    status: inspected.status,
                    workspaceId: h.props.workspaceId,
                  },
                }),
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
