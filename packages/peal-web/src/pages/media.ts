import { Array as Arr, DateTime, Duration, Effect, Option, Order, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import {
  ExternalLink,
  FileText,
  Film,
  Image,
  LayoutGrid,
  List,
  Music,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide";
import { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import {
  contentTypeOf,
  Kind as MediaKindSchema,
  kindOf,
  maxByteSize,
} from "peal-domain-media/Asset/Format";
import type { Kind as MediaKind } from "peal-domain-media/Asset/Format";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emptyMediaIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  labelClasses,
  uiAlert,
  buttonClasses,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFileDropArea,
  uiFileInput,
  uiFilterChip,
  uiKeyValueRow,
  uiLinkButton,
  uiSearchField,
  uiSkeleton,
  uiStatusDot,
  uiSwitch,
  uiTextarea,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import { uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import {
  PopoverSelect,
  uiActiveFiltersBar,
  uiDirectionToggle,
  uiDisplayPopover,
  uiDisplayRow,
} from "peal-ui/effect/workspace/list-popovers";
import { uiInspectorPane } from "peal-ui/effect/workspace/split-pane";
import {
  uiViewBar,
  viewBarActionClass,
  viewBarActionLabelClass,
  viewBarSearchClass,
} from "peal-ui/effect/workspace/view-bar";
import { uiSelectableCard } from "peal-ui/effect/workspace/widget-card";
import { MediaUI, UploadMediaAssetCommand } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import { carriedOver, emptyDraft, hasChange, savedAs, saveFailed } from "#media/alt-text-draft.ts";
import type { AltTextDraft } from "#media/alt-text-draft.ts";
import { readableSize } from "#media/byte-size.ts";
import { declaredTypeOf, pickerAccept } from "#media/content-type.ts";
import {
  everything,
  isNarrowed,
  maxMediaQueryLength,
  queryOf,
  searchDelayMs,
} from "#media/library-search.ts";
import type { LibrarySearch } from "#media/library-search.ts";
import { mediaOfRow, readAgainIn, readsAddress, withDetails } from "#media/media.ts";
import { UploadFailureReasonSchema } from "#media/upload-failed.ts";
import type { UploadFailureReason } from "#media/upload-failed.ts";
import { AppRoute, localizedRouteOf } from "#routes.ts";

const MediaLayoutMode = Schema.Literals(["grid", "list"]);

const AltTextSavingSchema = Schema.Literals(["idle", "saving", "saved", "failed"]);

const AltTextDraftSchema = Schema.Struct({
  saved: Schema.String,
  saving: AltTextSavingSchema,
  text: Schema.String,
});

const decodeMediaKind = Schema.decodeUnknownOption(MediaKindSchema);

const mediaAcceptList = pickerAccept.split(",");

const MEBIBYTE = 1024 * 1024;

const isSafePreviewUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" &&
  (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("/"));

const formatBytes = (bytes: number, tr: Translator): string => {
  const { unit, value } = readableSize(bytes);

  return tr.number(value, {
    maximumFractionDigits: unit === "byte" ? 0 : 1,
    style: "unit",
    unit,
    unitDisplay: "short",
  });
};

const formatUploadError = (
  tr: Translator,
  reason: UploadFailureReason,
  limit: number | null,
): string => {
  if (reason === "tooLarge" || reason === "storageFull") {
    return tr.t(`Media.uploader.errors.${reason}`, {
      limit: limit === null ? 0 : Math.round(limit / MEBIBYTE),
    });
  }

  if (reason === "altTextTooLong") {
    return tr.t(`Media.uploader.errors.${reason}`, {
      limit: limit ?? 0,
    });
  }

  return tr.t(`Media.uploader.errors.${reason}`);
};

const canRetryUpload = (reason: UploadFailureReason | null): boolean =>
  reason !== null &&
  reason !== "unsupportedType" &&
  reason !== "tooLarge" &&
  reason !== "rejectedType";

const assetStatusTone = (status: string): StatusTone => {
  if (status === "ready") {
    return "success";
  }

  if (status === "rejected") {
    return "destructive";
  }

  return "brand";
};

const kindIconOf = (kind: MediaKind) => {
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
// Media Asset Preview (signed MediaUI.Download thumbnail / player + refresh)
// ---------------------------------------------------------------------------

const MediaPreviewMsg = UiSchema.TaggedEnum({
  RefreshExpiredUrl: {},
});

const refreshDownloadCmd = Command.make(
  "MediaAssetPreview/RefreshDownload",
  { args: Schema.Struct({ assetId: MediaAssetId }) },
  ({ assetId }) => MediaUI.Download.invalidate({ input: { assetId } }),
);

const MediaAssetPreview = Html.component({
  message: MediaPreviewMsg,
  model: Schema.Struct({}),
  name: "MediaAssetPreview",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    mode: Schema.Literals(["card", "inspector", "row"]),
    row: AssetRow,
  }),
  queries: {
    download: {
      args: ({ props }) => {
        const media = mediaOfRow(props.row);
        const needsDownload =
          props.mode === "inspector" ? media.status === "ready" : readsAddress(media);

        return needsDownload ? { input: { assetId: props.row.assetId } } : undefined;
      },
      query: MediaUI.Download,
    },
  },
}).make({
  init: () => ({}),
  subscriptions: ({ props, queries }) => {
    const expiresAt = Option.map(
      AsyncResult.value(queries.download),
      ({ download }) => download.expiresAt,
    );

    return [
      Option.isSome(expiresAt) &&
        Subscription.make(
          "media-download-refresh",
          [props.row.assetId, DateTime.toEpochMillis(expiresAt.value)],
          () =>
            Stream.fromEffect(
              Effect.gen(function* waitForUrlRefresh() {
                const now = yield* DateTime.now;
                const waitMs = readAgainIn(expiresAt.value, now);

                yield* Effect.sleep(Duration.millis(waitMs));

                return MediaPreviewMsg.RefreshExpiredUrl();
              }),
            ),
        ),
    ];
  },
  update: {
    RefreshExpiredUrl: ($) =>
      $.run(refreshDownloadCmd.make({ assetId: $.props.row.assetId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const media = mediaOfRow(h.props.row);
    const kind = media.kind;
    const KindIcon = kindIconOf(kind);
    const kindLabel = tr.t("Media.library.kind", { kind });
    const needsDownload =
      h.props.mode === "inspector" ? media.status === "ready" : readsAddress(media);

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

    const frame = h.props.mode === "card" ? h.span : h.div;

    if (!needsDownload) {
      return frame.class(containerClass).children(icon(h, KindIcon, fallbackIconSize));
    }

    return Option.match(AsyncResult.value(h.queries.download), {
      onNone: () =>
        frame
          .class(containerClass)
          .children(
            AsyncResult.isFailure(h.queries.download)
              ? icon(h, KindIcon, fallbackIconSize)
              : h.props.mode === "row"
                ? icon(h, KindIcon, fallbackIconSize)
                : h.props.mode === "card"
                  ? h.span
                      .attr("data-slot", "skeleton")
                      .class("bg-shimmer block h-full w-full rounded-md")
                  : uiSkeleton(h, "h-full w-full"),
          ),
      onSome: ({ download }) => {
        const url = download.url;

        if (!isSafePreviewUrl(url)) {
          return frame.class(containerClass).children(icon(h, KindIcon, fallbackIconSize));
        }

        if (kind === "image") {
          return frame.class(containerClass).children(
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
          return frame.class(containerClass).children(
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
              uiLinkButton(h, {
                href: url,
                rel: "noopener noreferrer",
                size: "xs",
                target: "_blank",
                variant: "outline",
              }).children(tr.t("Media.library.openDocument"), icon(h, ExternalLink, "size-3")),
            );
        }

        return frame.class(containerClass).children(icon(h, KindIcon, fallbackIconSize));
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
  SavedAltText: { sent: Schema.String },
  SavedAiFlag: {},
  CommandFailed: { action: InspectorAction, failure: InspectorFailure },
  ToggledAiGenerated: { aiGenerated: Schema.Boolean },
});

const runDescribeAsset = (
  assetId: MediaAssetId,
  workspaceId: string,
  altText: string,
  commandId?: string,
) =>
  MediaUI.DescribeAsset.make({
    commandId,
    input: {
      altText,
      assetId,
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        MediaDetailsMsg.CommandFailed({ action: { _tag: "Describe", altText }, failure }),
      onSuccess: () => MediaDetailsMsg.SavedAltText({ sent: altText }),
    }),
  );

const runMarkAiGenerated = (
  assetId: MediaAssetId,
  workspaceId: string,
  aiGenerated: boolean,
  commandId?: string,
) =>
  MediaUI.MarkAiGenerated.make({
    commandId,
    input: {
      aiGenerated,
      assetId,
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
    altDraft: Schema.NullOr(AltTextDraftSchema),
    failedAction: Schema.NullOr(InspectorAction),
    failure: Schema.NullOr(InspectorFailure),
    savingAi: Schema.Boolean,
  }),
  name: "MediaInspectorDetails",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    row: AssetRow,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) => ({ key: props.row.assetId }),
      query: MediaUI.Details,
    },
  },
}).make({
  init: () => ({
    altDraft: null,
    failedAction: null,
    failure: null,
    savingAi: false,
  }),
  update: {
    ChangedAltText: ($, { value }) => {
      const serverAltText = Option.match(
        Option.flatMap(AsyncResult.value($.queries.details), ({ state }) => state),
        {
          onNone: () => "",
          onSome: (d) => d.altText ?? "",
        },
      );
      const base: AltTextDraft = $.model.altDraft ?? {
        ...emptyDraft,
        saved: serverAltText,
        text: serverAltText,
      };

      return $.evolve({
        altDraft: {
          ...base,
          saving: base.saving === "saving" ? "saving" : "idle",
          text: value,
        },
      });
    },
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.failedAction === null) {
        return $.model;
      }

      const action = $.model.failedAction;

      if (action._tag === "Describe") {
        const base: AltTextDraft = $.model.altDraft ?? {
          ...emptyDraft,
          text: action.altText,
        };

        if (base.saving === "saving") {
          return $.model;
        }

        return $.evolve({
          altDraft: { ...base, saving: "saving" as const },
          failedAction: null,
          failure: null,
        }).run(
          runDescribeAsset($.props.row.assetId, $.props.workspaceId, action.altText, commandId),
        );
      }

      if ($.model.savingAi) {
        return $.model;
      }

      return $.evolve({ failedAction: null, failure: null, savingAi: true }).run(
        runMarkAiGenerated($.props.row.assetId, $.props.workspaceId, action.aiGenerated, commandId),
      );
    },
    ClickedSaveAltText: ($) => {
      const draft = $.model.altDraft;

      if (draft === null || draft.saving === "saving" || !hasChange(draft)) {
        return $.model;
      }

      const sent = draft.text.trim();

      return $.evolve({
        altDraft: { ...draft, saving: "saving" as const },
        failedAction: null,
        failure: null,
      }).run(runDescribeAsset($.props.row.assetId, $.props.workspaceId, sent));
    },
    CommandFailed: ($, { action, failure }) => {
      if (action._tag === "Describe") {
        const base: AltTextDraft = $.model.altDraft ?? {
          ...emptyDraft,
          text: action.altText,
        };

        return $.evolve({
          altDraft: saveFailed(base),
          failedAction: action,
          failure,
        });
      }

      return $.evolve({ failedAction: action, failure, savingAi: false });
    },
    SavedAiFlag: ($) => $.evolve({ failedAction: null, failure: null, savingAi: false }),
    SavedAltText: ($, { sent }) =>
      $.evolve({
        altDraft: savedAs($.model.altDraft ?? emptyDraft, sent),
        failedAction: null,
        failure: null,
      }),
    ToggledAiGenerated: ($, { aiGenerated }) =>
      $.model.savingAi
        ? $.model
        : $.evolve({ failedAction: null, failure: null, savingAi: true }).run(
            runMarkAiGenerated($.props.row.assetId, $.props.workspaceId, aiGenerated),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const baseMedia = mediaOfRow(h.props.row);
    const liveDetails = Option.flatMap(AsyncResult.value(h.queries.details), ({ state }) => state);
    const media = Option.match(liveDetails, {
      onNone: () => baseMedia,
      onSome: (details) => withDetails(baseMedia, details),
    });

    const holdersCount = Option.match(liveDetails, {
      onNone: () => 0,
      onSome: (d) => d.holders.length,
    });

    const probeState = Option.match(liveDetails, {
      onNone: () => null,
      onSome: (d) => d.probe,
    });

    const rejectionReason = Option.match(liveDetails, {
      onNone: () => null,
      onSome: (d) => d.rejection,
    });

    const serverAltText = media.altText ?? "";
    const draft: AltTextDraft = model.altDraft ?? {
      ...emptyDraft,
      saved: serverAltText,
      text: serverAltText,
    };
    const altDirty = hasChange(draft);
    const altSaving = draft.saving === "saving";

    const metadataBadges = [
      media.dimensions !== null &&
        uiBadge(
          h,
          tr.t("Media.library.dimensions", {
            height: media.dimensions.height,
            width: media.dimensions.width,
          }),
          "outline",
        ),
      media.durationMs !== null &&
        uiBadge(
          h,
          tr.t("Media.library.duration", { seconds: Math.round(media.durationMs / 1000) }),
          "outline",
        ),
      media.pageCount !== null &&
        uiBadge(h, tr.t("Media.library.pages", { count: media.pageCount }), "outline"),
    ].filter(Boolean);

    const altStatusNotice =
      draft.saving === "saved"
        ? tr.t("Media.uploader.altTextSaved")
        : draft.saving === "failed"
          ? tr.t("Media.uploader.altTextFailed")
          : "";

    return h.div.class("flex flex-col gap-3").children(
      MediaAssetPreview(h, {
        key: `preview-inspector-${h.props.row.assetId}`,
        props: {
          locale: h.props.locale,
          mode: "inspector",
          row: h.props.row,
        },
      }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => MediaDetailsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      media.fileName !== null &&
        h.p.class("truncate text-ui-xs font-medium text-foreground").children(media.fileName),
      uiKeyValueRow(h, {
        children: h.span.class("font-mono text-mini").children(media.contentType),
        label: tr.t("Media.library.kindFilter"),
      }),
      uiKeyValueRow(h, {
        children: h.span.class("text-mini tabular-nums").children(formatBytes(media.byteSize, tr)),
        label: tr.t("Media.library.title"),
      }),
      uiKeyValueRow(h, {
        children: uiBadge(h, tr.t(`Media.status.${media.status}`), "secondary"),
        label: tr.t("Posts.List.status"),
      }),
      metadataBadges.length > 0 &&
        h.div.class("flex flex-wrap items-center gap-1.5").children(...metadataBadges),
      h.p
        .class("text-mini tabular-nums text-ink-tertiary")
        .children(tr.t("Media.library.added", { date: DateTime.toDateUtc(media.createdAt) })),
      media.status === "uploaded" &&
        probeState !== null &&
        h.p.class("text-ui-xs text-ink-muted").children(tr.t(`Media.probe.${probeState}`)),
      media.status === "rejected" &&
        rejectionReason !== null &&
        h.p
          .class("text-ui-xs text-destructive-text")
          .children(tr.t(`Media.rejected.${rejectionReason}`)),
      holdersCount > 0 &&
        h.p
          .class("text-ui-xs text-ink-muted")
          .children(tr.t("Media.library.inUse", { count: holdersCount })),
      // AI-generated toggle (MediaUI.MarkAiGenerated)
      h.div.class("hairline-t flex items-center justify-between gap-2 pt-3").children(
        h.label
          .attr("for", `media-ai-${h.props.row.assetId}`)
          .class("text-ui-xs font-medium text-foreground")
          .children(tr.t("Media.library.aiGenerated")),
        uiSwitch(h, {
          ariaLabel: tr.t("Media.library.aiGenerated"),
          checked: media.aiGenerated,
          disabled: model.savingAi,
          id: `media-ai-${h.props.row.assetId}`,
          onToggle: (checked) => MediaDetailsMsg.ToggledAiGenerated({ aiGenerated: checked }),
        }),
      ),
      // Alt-text editor (MediaUI.DescribeAsset)
      h.div.class("hairline-t flex flex-col gap-1.5 pt-3").children(
        h.label
          .attr("for", `media-alt-${h.props.row.assetId}`)
          .class(labelClasses)
          .children(tr.t("Media.uploader.altText")),
        uiTextarea(h, {
          id: `media-alt-${h.props.row.assetId}`,
          invalid: draft.saving === "failed",
          onUpdate: (value) => MediaDetailsMsg.ChangedAltText({ value }),
          placeholder: tr.t("Media.uploader.altTextHint"),
          rows: 3,
          value: draft.text,
        }),
        h.div.class("flex items-center justify-between gap-2").children(
          h.span
            .class(
              draft.saving === "failed"
                ? "text-ui-xs text-destructive-text"
                : "text-ui-xs text-ink-tertiary",
            )
            .children(altStatusNotice),
          uiButton(h, {
            className: "rounded-full",
            disabled: altSaving || !altDirty,
            onPress: MediaDetailsMsg.ClickedSaveAltText(),
            size: "xs",
            variant: "secondary",
          }).children(
            altSaving ? tr.t("Media.uploader.altTextSaving") : tr.t("Articles.editor.save"),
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
  altText: AltTextDraftSchema,
  attempts: Schema.Int,
  byteSize: Schema.Int,
  errorLimit: Schema.NullOr(Schema.Int),
  errorReason: Schema.NullOr(UploadFailureReasonSchema),
  file: Schema.NullOr(Schema.instanceOf(File)),
  fileName: Schema.String,
  localId: Schema.String,
  status: Schema.Literals(["done", "failed", "uploading"]),
});

const MediaOrderSchema = Schema.Literals(["newest", "oldest", "largest", "smallest"]);
const decodeMediaOrder = Schema.decodeUnknownOption(MediaOrderSchema);

const sortMediaItems = (
  items: readonly AssetRow[],
  order: typeof MediaOrderSchema.Type,
): readonly AssetRow[] => {
  const byTime = Order.combine(
    Order.mapInput(Order.Number, (item: AssetRow) => DateTime.toEpochMillis(item.createdAt)),
    Order.mapInput(Order.String, (item: AssetRow) => item.assetId),
  );
  const bySize = Order.combine(
    Order.mapInput(Order.Number, (item: AssetRow) => item.byteSize),
    byTime,
  );

  switch (order) {
    case "oldest":
      return Arr.sort(items, byTime);
    case "largest":
      return Arr.sort(items, Order.flip(bySize));
    case "smallest":
      return Arr.sort(items, bySize);
    case "newest":
      return Arr.sort(items, Order.flip(byTime));
  }
};

const MediaMsg = UiSchema.TaggedEnum({
  ChangedKind: { kind: Schema.NullOr(MediaKindSchema) },
  ChangedLayout: { layout: MediaLayoutMode },
  ChangedOrder: { order: MediaOrderSchema },
  ChangedSearch: { value: Schema.String },
  ChoseFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  ClearedSearch: {},
  ClearedSearchFilter: {},
  ClickedConfirmDelete: {},
  ClickedMore: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRetryUpload: { localId: Schema.String },
  ClosedDeleteDialog: {},
  ClosedDisplayPopover: {},
  ClosedInspector: {},
  DismissedDropReject: {},
  DismissedUpload: { localId: Schema.String },
  Done: {},
  Failed: { assetId: Schema.String, failure: MediaUI.DeleteAsset.error },
  FollowedAddress: {
    kind: Schema.NullOr(MediaKindSchema),
    layout: MediaLayoutMode,
    order: MediaOrderSchema,
    search: Schema.String,
  },
  InspectedAsset: { assetId: Schema.String },
  OpenedDisplayPopover: {},
  RejectedDrop: { reason: UploadFailureReasonSchema },
  RequestedDelete: { assetId: Schema.String },
  UploadCompleted: { localId: Schema.String },
  UploadFailed: {
    limit: Schema.NullOr(Schema.Int),
    localId: Schema.String,
    reason: UploadFailureReasonSchema,
  },
});

const retryMediaListCmd = Command.make("MediaPage/RetryList", {}, () => MediaUI.List.invalidate());

const runUploadMedia = (localId: string, file: File, workspaceId: string, altText: string) =>
  UploadMediaAssetCommand.make({
    altText,
    file,
    workspaceId,
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        MediaMsg.UploadFailed({
          limit: failure.limit ?? null,
          localId,
          reason: failure.reason,
        }),
      onSuccess: () => MediaMsg.UploadCompleted({ localId }),
    }),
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

interface MediaAddressProps {
  readonly initialKind?: string | null;
  readonly initialLayout?: string | null;
  readonly initialOrder?: string | null;
  readonly initialQuery?: string | null;
}

const mediaAddressOf = (props: MediaAddressProps) => ({
  kind: Option.getOrNull(decodeMediaKind(props.initialKind ?? "")),
  layout: props.initialLayout === "list" ? ("list" as const) : ("grid" as const),
  order: Option.getOrElse(decodeMediaOrder(props.initialOrder ?? ""), () => "newest" as const),
  search: props.initialQuery ?? everything.text,
});

const replaceMediaUrl = (
  props: { readonly locale: "en" | "fr"; readonly workspaceId: string },
  state: {
    readonly kind: MediaKind | null;
    readonly layout: typeof MediaLayoutMode.Type;
    readonly order: typeof MediaOrderSchema.Type;
    readonly search: string;
  },
) => {
  const search: Record<string, string> = {};

  if (state.kind !== null) {
    search["kind"] = state.kind;
  }

  if (state.layout === "list") {
    search["layout"] = "list";
  }

  if (state.order !== "newest") {
    search["order"] = state.order;
  }

  const trimmed = state.search.trim();

  if (trimmed !== "") {
    search["q"] = trimmed;
  }

  return Router.replace(
    AppRoute,
    localizedRouteOf(
      AppRoute.WorkspaceMedia({
        params: { workspaceId: props.workspaceId },
        search,
      }),
      props.locale,
    ),
  ).pipe(Command.asNoop);
};

export const MediaPage = Html.component({
  message: MediaMsg,
  model: Schema.Struct({
    confirmDeleteAssetId: Schema.NullOr(Schema.String),
    displayPopoverOpen: Schema.Boolean,
    dropRejectReason: Schema.NullOr(UploadFailureReasonSchema),
    failedAssetId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(MediaUI.DeleteAsset.error),
    inspectedAssetId: Schema.NullOr(Schema.String),
    kind: Schema.NullOr(MediaKindSchema),
    layout: MediaLayoutMode,
    nextUploadSeq: Schema.Int,
    order: MediaOrderSchema,
    search: Schema.String,
    uploads: Schema.Array(UploadItemSchema),
  }),
  name: "MediaPage",
  props: Schema.Struct({
    initialKind: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialLayout: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialOrder: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialQuery: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    assets: {
      args: ({ model }) => ({
        input: queryOf({ kind: model.kind, text: model.search }),
      }),
      debounce: Duration.millis(searchDelayMs),
      query: MediaUI.List,
    },
  },
  restore: (model) => ({
    ...model,
    confirmDeleteAssetId: null,
    displayPopoverOpen: false,
    dropRejectReason: null,
    uploads: [],
  }),
}).make({
  init: ($) => {
    const initial = mediaAddressOf($.props);

    return {
      confirmDeleteAssetId: null,
      displayPopoverOpen: false,
      dropRejectReason: null,
      failedAssetId: null,
      failure: null,
      inspectedAssetId: null,
      kind: initial.kind,
      layout: initial.layout,
      nextUploadSeq: 1,
      order: initial.order,
      search: initial.search,
      uploads: [],
    };
  },
  subscriptions: ({ model, props }) => {
    const address = mediaAddressOf(props);
    const followAddress = Subscription.make(
      "media-address",
      `${address.kind ?? ""}|${address.layout}|${address.order}|${address.search}`,
      () => Stream.make(MediaMsg.FollowedAddress(address)),
    );

    if (model.confirmDeleteAssetId !== null || model.inspectedAssetId === null) {
      return [followAddress];
    }

    return [
      followAddress,
      HtmlSubscription.keySequences([{ key: "Escape", message: MediaMsg.ClosedInspector() }], {
        preventDefault: true,
      }),
    ];
  },
  update: {
    ChangedKind: ($, { kind }) => {
      const next = { ...$.model, kind };

      return $.evolve({ kind }).run(replaceMediaUrl($.props, next));
    },
    ChangedLayout: ($, { layout }) => {
      const next = { ...$.model, layout };

      return $.evolve({ layout }).run(replaceMediaUrl($.props, next));
    },
    ChangedOrder: ($, { order }) => {
      const next = { ...$.model, order };

      return $.evolve({ order }).run(replaceMediaUrl($.props, next));
    },
    ChangedSearch: ($, { value }) => {
      const next = { ...$.model, search: value };
      const clearUrl = value.trim() === "" && ($.props.initialQuery ?? "").trim() !== "";
      const evolved = $.evolve({ search: value });

      return clearUrl ? evolved.run(replaceMediaUrl($.props, next)) : evolved;
    },
    ChoseFiles: ($, { files }) => {
      if (files.length === 0) {
        return $.model;
      }

      const baseSeq = $.model.nextUploadSeq;
      const entries = files.map((file, idx) => {
        const localId = `up_${String(baseSeq + idx)}`;
        const acceptedType = contentTypeOf(declaredTypeOf(file.type));

        if (acceptedType === undefined) {
          return {
            item: {
              altText: emptyDraft,
              attempts: 0,
              byteSize: file.size,
              errorLimit: null,
              errorReason: "unsupportedType" as const,
              file: null,
              fileName: file.name,
              localId,
              status: "failed" as const,
            },
            runnable: null,
          };
        }

        const kindLimit = maxByteSize[kindOf(acceptedType)];

        if (file.size > kindLimit) {
          return {
            item: {
              altText: emptyDraft,
              attempts: 0,
              byteSize: file.size,
              errorLimit: kindLimit,
              errorReason: "tooLarge" as const,
              file: null,
              fileName: file.name,
              localId,
              status: "failed" as const,
            },
            runnable: null,
          };
        }

        return {
          item: {
            altText: emptyDraft,
            attempts: 1,
            byteSize: file.size,
            errorLimit: null,
            errorReason: null,
            file,
            fileName: file.name,
            localId,
            status: "uploading" as const,
          },
          runnable: { altText: emptyDraft.text, file, localId },
        };
      });

      const runnable = entries.flatMap((entry) =>
        entry.runnable === null ? [] : [entry.runnable],
      );

      const next = $.evolve({
        dropRejectReason: null,
        nextUploadSeq: baseSeq + files.length,
        uploads: (prev) => [...entries.map((entry) => entry.item), ...prev],
      });

      if (runnable.length === 0) {
        return next;
      }

      return next.run(
        ...runnable.map((entry) =>
          runUploadMedia(entry.localId, entry.file, $.props.workspaceId, entry.altText),
        ),
      );
    },
    ClearedSearch: ($) => {
      const next = { ...$.model, kind: everything.kind, search: everything.text };

      return $.evolve({ kind: everything.kind, search: everything.text }).run(
        replaceMediaUrl($.props, next),
      );
    },
    ClearedSearchFilter: ($) => {
      const next = { ...$.model, search: everything.text };

      return $.evolve({ search: everything.text }).run(replaceMediaUrl($.props, next));
    },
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
    ClickedRetryUpload: ($, { localId }) => {
      const target = $.model.uploads.find((item) => item.localId === localId);

      if (
        target === undefined ||
        target.status !== "failed" ||
        target.file === null ||
        !canRetryUpload(target.errorReason)
      ) {
        return $.model;
      }

      const nextAltText = carriedOver(target.altText);

      return $.evolve({
        uploads: (prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  altText: nextAltText,
                  attempts: item.attempts + 1,
                  errorLimit: null,
                  errorReason: null,
                  status: "uploading" as const,
                }
              : item,
          ),
      }).run(runUploadMedia(localId, target.file, $.props.workspaceId, nextAltText.text));
    },
    ClosedDeleteDialog: ($) => $.evolve({ confirmDeleteAssetId: null }),
    ClosedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: false }),
    ClosedInspector: ($) => $.evolve({ inspectedAssetId: null }),
    DismissedDropReject: ($) => $.evolve({ dropRejectReason: null }),
    DismissedUpload: ($, { localId }) =>
      $.evolve({ uploads: (prev) => prev.filter((item) => item.localId !== localId) }),
    Done: ($) => $.evolve({ failedAssetId: null, failure: null }),
    Failed: ($, { assetId, failure }) =>
      failure._tag === "TimedOut"
        ? $.evolve({ failedAssetId: null, failure: null })
        : $.evolve({ failedAssetId: assetId, failure }),
    FollowedAddress: ($, address) => {
      const searchSame = $.model.search.trim() === address.search.trim();

      return $.model.kind === address.kind &&
        $.model.layout === address.layout &&
        $.model.order === address.order &&
        searchSame
        ? $.model
        : $.evolve({
            kind: address.kind,
            layout: address.layout,
            order: address.order,
            search: searchSame ? $.model.search : address.search,
          });
    },
    InspectedAsset: ($, { assetId }) =>
      $.evolve({ inspectedAssetId: $.model.inspectedAssetId === assetId ? null : assetId }),
    OpenedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: true }),
    RejectedDrop: ($, { reason }) => $.evolve({ dropRejectReason: reason }),
    RequestedDelete: ($, { assetId }) => $.evolve({ confirmDeleteAssetId: assetId }),
    UploadCompleted: ($, { localId }) =>
      $.evolve({
        uploads: (prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  errorLimit: null,
                  errorReason: null,
                  file: null,
                  status: "done" as const,
                }
              : item,
          ),
      }).run(retryMediaListCmd.make().pipe(Command.asNoop)),
    UploadFailed: ($, { limit, localId, reason }) =>
      $.evolve({
        uploads: (prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  errorLimit: limit,
                  errorReason: reason,
                  file: canRetryUpload(reason) ? item.file : null,
                  status: "failed" as const,
                }
              : item,
          ),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const searchState: LibrarySearch = { kind: model.kind, text: model.search };
    const hasFilter = isNarrowed(searchState);

    const formatDate = (at: DateTime.Utc): string =>
      tr.dateTime(DateTime.toDateUtc(at), { dateStyle: "medium" });

    const assetsList = Option.match(AsyncResult.value(h.queries.assets), {
      onNone: () => [],
      onSome: (v) => v.items,
    });

    const deleteTarget =
      model.confirmDeleteAssetId !== null
        ? (assetsList.find((a) => a.assetId === model.confirmDeleteAssetId) ?? null)
        : null;

    const dropOptions = {
      accept: mediaAcceptList,
      label: tr.t("Media.uploader.choose"),
      multiple: true,
      onPick: (files: readonly File[]) => MediaMsg.ChoseFiles({ files: [...files] }),
      onReject: (reason: string) =>
        MediaMsg.RejectedDrop({
          reason: reason === "file-too-large" ? "tooLarge" : "unsupportedType",
        }),
    };
    const assetsValue = AsyncResult.value(h.queries.assets);
    const assetsLoading = Option.isNone(assetsValue) && !AsyncResult.isFailure(h.queries.assets);
    // With no file at all the centered page empty state holds the single
    // upload CTA and drop target, so the view-bar upload CTA hides; also keep
    // it hidden during the initial unfiltered load to avoid a flash before an
    // empty library settles.
    const hideViewBarUpload =
      !hasFilter &&
      (assetsLoading ||
        Option.match(assetsValue, {
          onNone: () => false,
          onSome: (value) => value.items.length === 0,
        }));

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        tabs: uiToggleGroup(h, {
          ariaLabel: tr.t("Media.library.kindFilter"),
          className: "shrink-0",
          items: [
            { label: tr.t("Lists.all"), value: "" },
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
            {
              icon: Music,
              label: tr.t("Media.library.kind", { kind: "audio" }),
              value: "audio",
            },
            {
              icon: FileText,
              label: tr.t("Media.library.kind", { kind: "document" }),
              value: "document",
            },
          ],
          key: "media-kind-filter",
          onChange: (values) =>
            MediaMsg.ChangedKind({ kind: Option.getOrNull(decodeMediaKind(values[0])) }),
          value: [model.kind ?? ""],
          variant: "pill",
        }),
        left: uiSearchField(h, {
          ariaLabel: tr.t("Media.library.search"),
          className: viewBarSearchClass(model.search !== ""),
          clearOnEscape: true,
          maxLength: maxMediaQueryLength,
          name: "media-search",
          onUpdate: (value) => MediaMsg.ChangedSearch({ value }),
          placeholder: tr.t("Media.library.searchPlaceholder"),
          value: model.search,
        }),
        right: [
          IconPopover(h, {
            key: "media-display-popover",
            onEmit: {
              RequestedClose: () => MediaMsg.ClosedDisplayPopover(),
              RequestedOpen: () => MediaMsg.OpenedDisplayPopover(),
            },
            props: {
              align: "end",
              label: tr.t("Lists.display"),
              marked: model.order !== "newest" || model.layout !== "grid",
              markedLabel: tr.t("Lists.customDisplay"),
              open: model.displayPopoverOpen,
            },
            slots: {
              content: (() => {
                const sortField =
                  model.order === "largest" || model.order === "smallest" ? "size" : "date";
                const sortDirection =
                  model.order === "oldest" || model.order === "smallest" ? "asc" : "desc";
                const orderFor = (field: "date" | "size", direction: "asc" | "desc") =>
                  field === "size"
                    ? direction === "asc"
                      ? ("smallest" as const)
                      : ("largest" as const)
                    : direction === "asc"
                      ? ("oldest" as const)
                      : ("newest" as const);

                return uiDisplayPopover(h, [
                  uiToggleGroup(h, {
                    ariaLabel: tr.t("Lists.layout"),
                    items: [
                      { icon: LayoutGrid, label: tr.t("Lists.layoutGrid"), value: "grid" },
                      { icon: List, label: tr.t("Posts.List.layoutList"), value: "list" },
                    ],
                    key: "media-display-layout",
                    onChange: (values) =>
                      MediaMsg.ChangedLayout({ layout: values[0] === "list" ? "list" : "grid" }),
                    size: "toolbar",
                    value: [model.layout],
                  }),
                  uiDisplayRow(h, {
                    control: [
                      PopoverSelect(h, {
                        key: "media-display-order-field",
                        onEmit: {
                          Picked: ({ value }) =>
                            MediaMsg.ChangedOrder({
                              order: orderFor(value === "size" ? "size" : "date", sortDirection),
                            }),
                        },
                        props: {
                          ariaLabel: tr.t("Lists.ordering"),
                          items: [
                            { label: tr.t("Lists.orderDate"), value: "date" },
                            { label: tr.t("Lists.orderSize"), value: "size" },
                          ],
                          value: sortField,
                        },
                      }),
                      uiDirectionToggle(h, {
                        ariaLabel: tr.t("Lists.direction", { direction: sortDirection }),
                        direction: sortDirection,
                        onToggle: MediaMsg.ChangedOrder({
                          order: orderFor(sortField, sortDirection === "desc" ? "asc" : "desc"),
                        }),
                      }),
                    ],
                    label: tr.t("Lists.ordering"),
                  }),
                ]);
              })(),
              icon: icon(h, SlidersHorizontal, "size-3.5"),
            },
          }),
          !hideViewBarUpload &&
            h.label
              .attrs({ "data-size": "xs", "data-slot": "button", "data-variant": "brand" })
              .class(
                buttonClasses(
                  "brand",
                  "xs",
                  `${viewBarActionClass} has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-brand-focus has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-canvas`,
                ),
              )
              .children(
                icon(h, Upload, "size-3.5"),
                h.span.class(viewBarActionLabelClass).children(tr.t("Media.library.upload")),
                uiFileInput(h, {
                  accept: pickerAccept,
                  multiple: true,
                }).on("change", ({ files }) => MediaMsg.ChoseFiles({ files: [...files] })),
              ),
        ],
      }),
      hasFilter &&
        uiActiveFiltersBar(h, {
          chips: [
            model.search.trim() !== "" &&
              uiFilterChip(h, {
                label: tr.t("Lists.filter"),
                onRemove: MediaMsg.ClearedSearchFilter(),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Lists.filter") }),
                tone: "brand",
                value: model.search.trim(),
              }),
            model.kind !== null &&
              uiFilterChip(h, {
                label: tr.t("Media.library.kindFilter"),
                onRemove: MediaMsg.ChangedKind({ kind: null }),
                removeAriaLabel: tr.t("Lists.remove", {
                  property: tr.t("Media.library.kindFilter"),
                }),
                tone: "brand",
                value: tr.t("Media.library.kind", { kind: model.kind }),
              }),
          ],
          clearLabel: tr.t("Lists.clear"),
          onClear: MediaMsg.ClearedSearch(),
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
      model.dropRejectReason !== null &&
        h.div.class("flex items-center justify-between gap-2 px-4 pt-3").children(
          uiAlert(h, {
            description: formatUploadError(tr, model.dropRejectReason, null),
            variant: "destructive",
          }),
          uiButton(h, {
            onPress: MediaMsg.DismissedDropReject(),
            size: "xs",
            variant: "ghost",
          }).children(tr.t("Media.library.previewClose")),
        ),
      model.uploads.length > 0 &&
        h.div.class("flex flex-col gap-1.5 border-b border-hairline bg-card px-4 py-2").children(
          ...model.uploads.map((upload) => {
            const retryable =
              upload.status === "failed" &&
              upload.file !== null &&
              canRetryUpload(upload.errorReason);

            return h.div
              .key(upload.localId)
              .class("flex flex-col gap-1 text-ui-xs")
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.div
                    .class("flex min-w-0 items-center gap-2")
                    .children(
                      h.span
                        .class("truncate font-medium text-foreground")
                        .children(upload.fileName),
                      h.span
                        .class("shrink-0 text-mini tabular-nums text-ink-tertiary")
                        .children(formatBytes(upload.byteSize, tr)),
                    ),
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
                    retryable &&
                      uiButton(h, {
                        ariaLabel: tr.t("Media.uploader.retryLabel", { name: upload.fileName }),
                        onPress: MediaMsg.ClickedRetryUpload({ localId: upload.localId }),
                        size: "xs",
                        variant: "outline",
                      }).children(icon(h, RefreshCw, "size-3"), tr.t("Media.uploader.retry")),
                    upload.status !== "uploading" &&
                      uiButton(h, {
                        ariaLabel: tr.t("Media.uploader.removeLabel", { name: upload.fileName }),
                        onPress: MediaMsg.DismissedUpload({ localId: upload.localId }),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Media.uploader.remove")),
                  ),
                ),
                upload.status === "failed" &&
                  upload.errorReason !== null &&
                  h.p
                    .class("text-ui-xs text-destructive-text")
                    .children(formatUploadError(tr, upload.errorReason, upload.errorLimit)),
              );
          }),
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
                .attr("aria-busy", "true")
                .class("grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3")
                .children(
                  uiSkeleton(h, "h-44 w-full"),
                  uiSkeleton(h, "h-44 w-full"),
                  uiSkeleton(h, "h-44 w-full"),
                ),
        onSome: (value) => {
          const items = sortMediaItems(value.items, model.order);

          if (items.length === 0) {
            if (hasFilter) {
              return h.div
                .class("mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 sm:p-6")
                .children(
                  uiEmptyState(h, {
                    action: uiButton(h, {
                      onPress: MediaMsg.ClearedSearch(),
                      variant: "ghost",
                    }).children(tr.t("Media.library.clearSearch")),
                    description: tr.t("Media.library.noMatchHint"),
                    title: tr.t("Media.library.noMatchTitle"),
                    variant: "list",
                  }),
                );
            }

            // No file at all: the page empty state, the whole area a drop
            // target and its primary action the picker (DESIGN.md, Empty
            // states: Page with a drop target).
            return uiFileDropArea(h, {
              ...dropOptions,
              content: (trigger) =>
                uiEmptyState(h, {
                  action: trigger,
                  description: tr.t("Media.library.empty"),
                  illustration: emptyMediaIllustration(h),
                  note: tr.t("Media.uploader.accepted"),
                  title: tr.t("Media.library.emptyTitle"),
                  variant: "page",
                }),
              icon: Upload,
              key: "media-library-drop-area",
            });
          }

          const inspected =
            model.inspectedAssetId !== null
              ? (items.find((a) => a.assetId === model.inspectedAssetId) ?? null)
              : null;

          const countLine = h.div
            .class("flex items-center justify-between gap-2 px-3 pt-2")
            .children(
              h.p.class("text-mini tabular-nums text-ink-tertiary").children(
                tr.t("Media.library.resultsShown", {
                  count: items.length,
                  more: value.more._tag === "Available" ? "true" : "false",
                }),
              ),
            );

          return h.div.class("flex min-h-0 flex-1 flex-col lg:flex-row").children(
            uiFileDropArea(h, {
              ...dropOptions,
              className: "min-w-0",
              content: () =>
                h.div.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto").children(
                  countLine,
                  model.layout === "grid"
                    ? h.div
                        .class("grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3")
                        .children(
                          ...items.map((item) => {
                            const media = mediaOfRow(item);
                            const isActive = model.inspectedAssetId === item.assetId;
                            const subtype =
                              item.contentType.split("/")[1]?.toUpperCase() ?? media.kind;

                            return uiSelectableCard(
                              h,
                              {
                                key: item.assetId,
                                onPress: MediaMsg.InspectedAsset({ assetId: item.assetId }),
                                selected: isActive,
                                slot: "media-card",
                              },
                              MediaAssetPreview(h, {
                                key: `preview-card-${item.assetId}`,
                                props: {
                                  locale: h.props.locale,
                                  mode: "card",
                                  row: item,
                                },
                              }),
                              h.span
                                .class(
                                  "flex w-full min-w-0 items-center justify-between gap-2 px-0.5",
                                )
                                .children(
                                  h.span
                                    .class(
                                      "inline-flex min-w-0 items-center gap-1.5 text-mini font-medium text-foreground",
                                    )
                                    .children(
                                      uiStatusDot(h, assetStatusTone(item.status)),
                                      h.span
                                        .class("min-w-0 truncate")
                                        .children(
                                          `${tr.t("Media.library.kind", { kind: media.kind })} · ${subtype}`,
                                        ),
                                    ),
                                  h.span
                                    .class("shrink-0 text-mini tabular-nums text-ink-tertiary")
                                    .children(formatBytes(media.byteSize, tr)),
                                ),
                              h.span
                                .class("flex w-full items-center justify-between gap-2 px-0.5")
                                .children(
                                  h.span
                                    .class("text-mini tabular-nums text-ink-tertiary")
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
                          const media = mediaOfRow(item);
                          const subtype =
                            item.contentType.split("/")[1]?.toUpperCase() ?? media.kind;

                          return uiDataRow(h, {
                            active: model.inspectedAssetId === item.assetId,
                            current: model.inspectedAssetId === item.assetId,
                            identifier: formatBytes(media.byteSize, tr),
                            leading: MediaAssetPreview(h, {
                              key: `preview-row-${item.assetId}`,
                              props: {
                                locale: h.props.locale,
                                mode: "row",
                                row: item,
                              },
                            }),
                            onOpen: MediaMsg.InspectedAsset({ assetId: item.assetId }),
                            rowKey: item.assetId,
                            timestamp: formatDate(item.createdAt),
                            title: `${tr.t("Media.library.kind", { kind: media.kind })} · ${subtype}`,
                            tone: assetStatusTone(item.status),
                            trailing: [
                              item.aiGenerated &&
                                uiBadge(h, tr.t("Media.library.aiGenerated"), "outline"),
                              uiBadge(h, tr.t(`Media.status.${item.status}`), "secondary"),
                              uiButton(h, {
                                ariaLabel: tr.t("Media.library.deleteLabel", { kind: media.kind }),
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
              key: "media-library-grid-drop-area",
            }),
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
                    locale: h.props.locale,
                    row: inspected,
                    workspaceId: h.props.workspaceId,
                  },
                }),
                closeLabel: tr.t("Media.library.previewClose"),
                onClose: MediaMsg.ClosedInspector(),
                subtitle: formatBytes(inspected.byteSize, tr),
                title: tr.t("Media.library.kind", { kind: mediaOfRow(inspected).kind }),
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
          kind: deleteTarget !== null ? mediaOfRow(deleteTarget).kind : "image",
        }),
      }),
    );
  },
});
