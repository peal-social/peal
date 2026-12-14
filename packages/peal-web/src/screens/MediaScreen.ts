import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { ExternalLink, FileText, Film, Image, Music, Trash2, Upload, X } from "lucide";
import type { AssetRow, Listed } from "peal-domain-media/Asset/AssetIndex";
import { kindOf, type Kind } from "peal-domain-media/Asset/Format";
import { UploadTarget } from "peal-domain-media/Asset/Target.query";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import {
  CollectionList,
  flattenGroupedRows,
  SelectionBar,
  stepActiveItemId,
  type ContextAction,
} from "#collection/CollectionList";
import { DisplayPopover } from "#collection/DisplayPopover";
import {
  ActiveFilterCard,
  buildFacetViews,
  FilteredFooter,
  FilterMenuPopover,
} from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  parseFilters,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type FilterRule,
  type GroupSpec,
  type SortSpec,
} from "#collection/model";
import {
  collectionShortcuts,
  extendSelectionStep,
  selectAllVisibleIds,
  SelectionActionsBridge,
  selectRangeIds,
  toggleSelectedId,
} from "#collection/selection";
import { SplitInspector } from "#collection/SplitInspector";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import { shortEntityCode, webAddress } from "#lib/platforms";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute } from "#routes";
import { NotificationsPopover } from "#shell/NotificationsPopover";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { MediaUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import {
  registerPendingUploadFile,
  releasePendingUploadFile,
  UploadSignedTargetCommand,
} from "#sync/rest";
import { Alert } from "#ui/alert";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Empty } from "#ui/empty";
import { EmptyMediaIllustration } from "#ui/empty-illustrations";
import { AlertBanner, ToggleSwitchRow } from "#ui/feedback";
import { fileInputClass, Input } from "#ui/input";
import { Separator } from "#ui/separator";
import { Textarea } from "#ui/textarea";

const mediaTabs = [
  { id: "all", label: t("media.tab.all") },
  { id: "image", label: t("media.tab.image") },
  { id: "video", label: t("media.tab.video") },
  { id: "document", label: t("media.tab.document") },
  { id: "audio", label: t("media.tab.audio") },
] as const;

const mediaStatusMeta: Readonly<
  Record<Listed, { readonly label: string; readonly color: string }>
> = {
  ready: { label: t("media.status.ready"), color: "var(--peal-success)" },
  uploaded: { label: t("media.status.uploaded"), color: "var(--peal-accent)" },
  pending: { label: t("media.status.pending"), color: "var(--peal-warning)" },
  rejected: { label: t("media.status.rejected"), color: "var(--peal-danger)" },
};

const mediaKindLabel: Readonly<Record<Kind, string>> = {
  image: t("media.tab.image"),
  video: t("media.tab.video"),
  document: t("media.tab.document"),
  audio: t("media.tab.audio"),
};

const formatByteSize = (bytes: number): string => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const MediaRejectionTagSchema = Schema.Literals([
  "MissingPermission",
  "UnsupportedType",
  "TooLarge",
  "StorageFull",
  "InUse",
]);
type MediaRejectionTag = typeof MediaRejectionTagSchema.Type;

const MediaFailureSchema = Schema.Union([
  Schema.TaggedStruct("Denied", {}),
  Schema.TaggedStruct("Rejected", {
    rejection: Schema.Struct({ _tag: MediaRejectionTagSchema }),
  }),
]);

const decodeMediaFailure = Schema.decodeUnknownOption(MediaFailureSchema);

const mediaRejectionMessages = {
  MissingPermission: t("media.error.permission"),
  UnsupportedType: t("media.upload.unsupportedType"),
  TooLarge: t("media.upload.tooLarge"),
  StorageFull: t("media.upload.storageFull"),
  InUse: t("media.error.inUse"),
} satisfies Record<MediaRejectionTag, string>;

const formatMediaError = <E>(failure: E): string => {
  if (extractDenialTagFromFailure(failure) === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  const decoded = decodeMediaFailure(failure);
  if (Option.isNone(decoded)) {
    return t("media.error.action");
  }
  return Match.valueTags(decoded.value, {
    Denied: () => t("media.error.permission"),
    Rejected: ({ rejection }) => mediaRejectionMessages[rejection._tag],
  });
};

const mediaFacets: ReadonlyArray<FacetSpec<AssetRow> & { readonly icon: CollectionIcon }> = [
  {
    id: "status",
    label: t("media.facet.status"),
    icon: "status",
    options: (["ready", "uploaded", "pending", "rejected"] as const).map((status) => ({
      value: status,
      label: mediaStatusMeta[status].label,
      color: mediaStatusMeta[status].color,
    })),
    extract: (row) => [row.status],
  },
  {
    id: "ai",
    label: t("media.facet.ai"),
    icon: "sparkles",
    options: [
      { value: "yes", label: t("media.ai.yes"), color: "var(--peal-accent)" },
      { value: "no", label: t("media.ai.no"), color: "var(--peal-ink-tertiary)" },
    ],
    extract: (row) => [row.aiGenerated ? "yes" : "no"],
  },
];

const mediaGroups: ReadonlyArray<GroupSpec<AssetRow>> = [
  {
    id: "status",
    label: t("media.facet.status"),
    buckets: (["ready", "uploaded", "pending", "rejected"] as const).map((status) => ({
      id: status,
      label: mediaStatusMeta[status].label,
      color: mediaStatusMeta[status].color,
    })),
    bucketOf: (row) => row.status,
  },
  {
    id: "kind",
    label: t("media.facet.kind"),
    buckets: (["image", "video", "document", "audio"] as const).map((kind) => ({
      id: kind,
      label: mediaKindLabel[kind],
    })),
    bucketOf: (row) => kindOf(row.contentType),
  },
];

const mediaSorts: ReadonlyArray<SortSpec<AssetRow>> = [
  {
    id: "createdAt",
    label: t("media.sort.createdAt"),
    compare: (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
  },
  {
    id: "size",
    label: t("media.sort.size"),
    compare: (a, b) => a.byteSize - b.byteSize,
  },
  {
    id: "type",
    label: t("media.sort.type"),
    compare: (a, b) => a.contentType.localeCompare(b.contentType),
  },
];

const mediaPropertyOptions = [
  { id: "type", label: t("media.prop.type") },
  { id: "size", label: t("media.prop.size") },
  { id: "date", label: t("media.prop.date") },
];

const mediaContextActions: ReadonlyArray<ContextAction> = [
  { value: "inspect", label: t("media.action.inspect") },
  { value: "delete", label: t("media.action.delete"), destructive: true, separatorBefore: true },
];

const normalizeMediaTab = (raw: string | null | undefined): "all" | Kind =>
  raw === "image" || raw === "video" || raw === "document" || raw === "audio" ? raw : "all";

const RegisterFileCommand = Command.make(
  "peal/media/RegisterFile",
  {
    args: {
      previousHandle: Schema.NullOr(Schema.String),
      file: Schema.instanceOf(File),
    },
  },
  ({ previousHandle, file }) =>
    Effect.sync(() => {
      releasePendingUploadFile(previousHandle);
      const handle = SecureRandom.uuidV4Unsafe();
      registerPendingUploadFile(handle, file);
      return {
        handle,
        fileName: file.name,
        contentType: file.type || "application/octet-stream",
        byteSize: file.size,
      };
    }),
);

const InvalidateTargetCommand = Command.make(
  "peal/media/InvalidateTarget",
  { args: { assetId: MediaAssetId } },
  ({ assetId }) => MediaUI.Target.invalidate({ input: { assetId } }),
);

const NewAssetIdCommand = Command.make("peal/media/NewAssetId", {}, () =>
  Effect.sync(() => MediaAssetId.make(SecureRandom.uuidV4Unsafe())),
);

const MAX_PARTS_OPEN_RETRIES = 10;

const MediaTargetFetcherProps = Schema.Struct({
  assetId: MediaAssetId,
});

const MediaTargetFetcherEvents = UiSchema.TaggedEnum({
  Resolved: { target: UploadTarget },
  Failed: { message: Schema.String, denial: Schema.NullOr(DenialTagSchema) },
});

const MediaTargetFetcherMsg = UiSchema.TaggedEnum({
  TargetUpdated: {
    target: Schema.NullOr(UploadTarget),
    partsNotOpen: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  RetryPartsTick: {},
});

const MediaTargetFetcher = Html.component({
  name: "MediaTargetFetcher",
  restore: false,
  props: MediaTargetFetcherProps,
  model: Schema.Struct({
    emitted: Schema.Boolean,
    retryingParts: Schema.Boolean,
    partsRetries: Schema.Int,
  }),
  message: MediaTargetFetcherMsg,
  events: MediaTargetFetcherEvents,
  queries: {
    target: {
      query: MediaUI.Target,
      args: ({ props }) => ({ input: { assetId: props.assetId } }),
      restore: false,
      onChange: (result) => {
        if (result.waiting) {
          return undefined;
        }
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          if (denial !== null) {
            return MediaTargetFetcherMsg.TargetUpdated({
              target: null,
              partsNotOpen: false,
              error:
                denial === "SecondStepRequired"
                  ? t("common.secondStepRequired")
                  : t("media.upload.failed"),
              denial,
            });
          }
          if (isRejectionQueryCause(result.cause, "PartsNotOpen")) {
            return MediaTargetFetcherMsg.TargetUpdated({
              target: null,
              partsNotOpen: true,
              error: null,
              denial: null,
            });
          }
          const message = isRejectionQueryCause(result.cause, "MissingPermission")
            ? t("media.error.permission")
            : t("media.upload.failed");
          return MediaTargetFetcherMsg.TargetUpdated({
            target: null,
            partsNotOpen: false,
            error: message,
            denial: null,
          });
        }
        const value = Option.getOrUndefined(AsyncResult.value(result));
        return value === undefined
          ? undefined
          : MediaTargetFetcherMsg.TargetUpdated({
              target: value,
              partsNotOpen: false,
              error: null,
              denial: null,
            });
      },
    },
  },
}).make({
  init: () => ({ emitted: false, retryingParts: false, partsRetries: 0 }),
  subscriptions: ({ model, props }) =>
    model.retryingParts && !model.emitted
      ? [
          Subscription.make(
            "media-target-parts-retry",
            `${props.assetId}:${model.partsRetries}`,
            () =>
              Stream.fromEffect(
                Effect.sleep("500 millis").pipe(Effect.as(MediaTargetFetcherMsg.RetryPartsTick())),
              ),
          ),
        ]
      : [],
  update: {
    TargetUpdated: ($, { target, partsNotOpen, error, denial }) => {
      if ($.model.emitted) {
        return $.model;
      }
      if (target !== null) {
        return $.evolve({ emitted: true, retryingParts: false }).emit(
          MediaTargetFetcherEvents.Resolved({ target }),
        );
      }
      if (partsNotOpen) {
        if ($.model.partsRetries >= MAX_PARTS_OPEN_RETRIES) {
          return $.evolve({ emitted: true, retryingParts: false }).emit(
            MediaTargetFetcherEvents.Failed({ message: t("media.upload.failed"), denial: null }),
          );
        }
        return $.evolve({ retryingParts: true });
      }
      if (error !== null) {
        return $.evolve({ emitted: true, retryingParts: false }).emit(
          MediaTargetFetcherEvents.Failed({ message: error, denial }),
        );
      }
      return $.model;
    },

    RetryPartsTick: ($) => {
      if ($.model.emitted || !$.model.retryingParts) {
        return $.model;
      }
      return $.evolve({
        retryingParts: false,
        partsRetries: (n) => n + 1,
      }).run(InvalidateTargetCommand.make({ assetId: $.props.assetId }).pipe(Command.asNoop));
    },
  },
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const UploadDialogProps = Schema.Struct({
  open: Schema.Boolean,
  openSeq: Schema.Finite,
  workspaceId: WorkspaceId,
});

const UploadDialogModel = Schema.Struct({
  uploadHandle: Schema.NullOr(Schema.String),
  fileName: Schema.NullOr(Schema.String),
  contentType: Schema.NullOr(Schema.String),
  byteSize: Schema.Int,
  altText: Schema.String,
  aiGenerated: Schema.Boolean,
  stage: Schema.Literals(["idle", "declaring", "signing", "uploading", "completing"]),
  assetId: Schema.NullOr(MediaAssetId),
  bytesUploaded: Schema.Boolean,
  targetSeq: Schema.Int,
  error: Schema.NullOr(Schema.String),
});

const UploadDialogMsg = UiSchema.TaggedEnum({
  Closed: {},
  PickedFile: { file: Schema.instanceOf(File) },
  FileRegistered: {
    handle: Schema.String,
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
  },
  AltTextChanged: { value: Schema.String },
  ToggledAi: {},
  Submitted: {},
  PreparedAssetId: { assetId: MediaAssetId },
  Declared: { assetId: MediaAssetId },
  TargetResolved: { target: UploadTarget },
  BytesUploaded: {},
  Completed: { assetId: MediaAssetId },
  Failed: { message: Schema.String, denial: Schema.NullOr(DenialTagSchema) },
});

const UploadDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  UploadedAsset: { assetId: MediaAssetId },
  DomainDenied: { tag: DenialTagSchema },
});

const emptyUploadState = {
  uploadHandle: null,
  fileName: null,
  contentType: null,
  byteSize: 0,
  altText: "",
  aiGenerated: false,
  stage: "idle" as const,
  assetId: null,
  bytesUploaded: false,
  targetSeq: 0,
  error: null,
};

const UploadMediaDialog = Html.component({
  name: "UploadMediaDialog",
  restore: false,
  props: UploadDialogProps,
  model: UploadDialogModel,
  message: UploadDialogMsg,
  events: UploadDialogEvents,
}).make({
  init: () => emptyUploadState,
  subscriptions: ({ model }) => {
    const handle = model.uploadHandle;
    return handle === null
      ? []
      : [
          Subscription.make("media-pending-file", handle, () =>
            Stream.never.pipe(Stream.ensuring(Effect.sync(() => releasePendingUploadFile(handle)))),
          ),
        ];
  },
  update: {
    Closed: ($) => $.set(emptyUploadState).emit(UploadDialogEvents.RequestedClose()),

    PickedFile: ($, { file }) =>
      $.evolve({ error: null }).run(
        RegisterFileCommand.make({
          previousHandle: $.model.uploadHandle,
          file,
        }).pipe(Command.map((registered) => UploadDialogMsg.FileRegistered(registered))),
      ),

    FileRegistered: ($, { handle, fileName, contentType, byteSize }) =>
      $.evolve({
        uploadHandle: handle,
        fileName,
        contentType,
        byteSize,
        assetId: null,
        bytesUploaded: false,
        error: null,
      }),

    AltTextChanged: ($, { value }) => $.evolve({ altText: value, error: null }),

    ToggledAi: ($) => $.evolve({ aiGenerated: (v) => !v }),

    Submitted: ($) => {
      if ($.model.stage !== "idle") {
        return $.model;
      }
      if ($.model.uploadHandle === null || $.model.contentType === null || $.model.byteSize <= 0) {
        return $.evolve({ error: t("media.upload.missingFile") });
      }
      if ($.model.assetId !== null && $.model.bytesUploaded) {
        const assetId = $.model.assetId;
        return $.evolve({ stage: "completing", error: null }).run(
          MediaUI.CompleteUpload.make({
            input: { assetId, workspaceId: $.props.workspaceId },
          }).pipe(
            Command.match({
              onSuccess: () => UploadDialogMsg.Completed({ assetId }),
              onFailure: (failure) =>
                UploadDialogMsg.Failed({
                  message: formatMediaError(failure),
                  denial: extractDenialTagFromFailure(failure),
                }),
            }),
          ),
        );
      }
      if ($.model.assetId !== null) {
        return $.evolve({
          stage: "signing",
          targetSeq: (n) => n + 1,
          error: null,
        });
      }
      return $.evolve({ stage: "declaring", error: null }).run(
        NewAssetIdCommand.make({}).pipe(
          Command.map((assetId) => UploadDialogMsg.PreparedAssetId({ assetId })),
        ),
      );
    },

    PreparedAssetId: ($, { assetId }) =>
      $.run(
        MediaUI.CreateUpload.make({
          input: {
            assetId,
            workspaceId: $.props.workspaceId,
            contentType: $.model.contentType ?? "application/octet-stream",
            byteSize: $.model.byteSize,
            ...(($.model.fileName ?? "") !== "" ? { fileName: $.model.fileName! } : {}),
            ...($.model.altText.trim() !== "" ? { altText: $.model.altText.trim() } : {}),
            aiGenerated: $.model.aiGenerated,
          },
        }).pipe(
          Command.match({
            onSuccess: () => UploadDialogMsg.Declared({ assetId }),
            onFailure: (failure) =>
              UploadDialogMsg.Failed({
                message: formatMediaError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      ),

    Declared: ($, { assetId }) => $.evolve({ stage: "signing", assetId, targetSeq: (n) => n + 1 }),

    TargetResolved: ($, { target }) => {
      if ($.model.uploadHandle === null) {
        return $.evolve({ stage: "idle", error: t("media.upload.missingFile") });
      }
      return $.evolve({ stage: "uploading" }).run(
        UploadSignedTargetCommand.make({
          uploadHandle: $.model.uploadHandle,
          target,
        }).pipe(
          Command.map((res) =>
            res._tag === "Uploaded"
              ? UploadDialogMsg.BytesUploaded()
              : UploadDialogMsg.Failed({ message: res.message, denial: null }),
          ),
        ),
      );
    },

    BytesUploaded: ($) => {
      if ($.model.assetId === null) {
        return $.evolve({ stage: "idle", error: t("media.upload.failed") });
      }
      const assetId = $.model.assetId;
      return $.evolve({ stage: "completing", bytesUploaded: true }).run(
        MediaUI.CompleteUpload.make({
          input: { assetId, workspaceId: $.props.workspaceId },
        }).pipe(
          Command.match({
            onSuccess: () => UploadDialogMsg.Completed({ assetId }),
            onFailure: (failure) =>
              UploadDialogMsg.Failed({
                message: formatMediaError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    Completed: ($, { assetId }) =>
      $.set(emptyUploadState)
        .emit(UploadDialogEvents.UploadedAsset({ assetId }))
        .emit(UploadDialogEvents.RequestedClose()),

    Failed: ($, { message, denial }) => {
      const next = $.evolve({
        stage: "idle",
        error: denial === "SecondStepRequired" ? t("common.secondStepRequired") : message,
      });
      return denial === null || denial === "SecondStepRequired"
        ? next
        : next.emit(UploadDialogEvents.DomainDenied({ tag: denial }));
    },
  },
  view: (h, model) => {
    const busy = model.stage !== "idle";
    return h.div.children(
      model.stage === "signing" &&
        model.assetId !== null &&
        MediaTargetFetcher(h, {
          key: `target-fetcher-${model.assetId}-${model.targetSeq}`,
          props: { assetId: model.assetId },
          onEmit: {
            Resolved: ({ target }) => UploadDialogMsg.TargetResolved({ target }),
            Failed: ({ message, denial }) => UploadDialogMsg.Failed({ message, denial }),
          },
        }),
      Dialog(h, {
        key: `upload-media-dialog-${h.props.openSeq}`,
        props: { open: h.props.open },
        onEmit: {
          RequestedOpen: () => undefined,
          RequestedClose: () => (busy ? undefined : UploadDialogMsg.Closed()),
          Settled: () => undefined,
        },
        view: (dialog) =>
          DialogPortal(h, dialog)?.children(
            DialogBackdrop(h, dialog),
            DialogViewport(h, dialog).children(
              DialogPopup(h, dialog).children(
                h.div.class("flex items-start justify-between gap-2").children(
                  h.div.children(
                    DialogTitle(h, dialog).children(t("media.upload.title")),
                    DialogDescription(h, dialog).children(t("media.upload.description")),
                  ),
                  Button(h, {
                    variant: "pill-ghost",
                    size: "icon-xs",
                    props: { disabled: busy },
                    onPress: UploadDialogMsg.Closed(),
                  })
                    .attr("aria-label", t("common.close"))
                    .children(icon(h, X, { class: "size-3.5" })),
                ),
                h.form
                  .attrs({ novalidate: "" })
                  .class("mt-4 flex flex-col gap-3.5")
                  .on("submit", UploadDialogMsg.Submitted(), { preventDefault: true })
                  .children(
                    h.div.class("flex flex-col gap-1.5").children(
                      h.label
                        .attrs({ for: "media-upload-file" })
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("media.upload.fileLabel")),
                      dialog.initialFocus(
                        h.input
                          .attrs({
                            id: "media-upload-file",
                            type: "file",
                            accept:
                              "image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,application/pdf,audio/mpeg,audio/mp4,audio/wav",
                            disabled: busy ? "" : undefined,
                          })
                          .value("")
                          .class(fileInputClass)
                          .on("change", ({ files }) => {
                            const picked = files[0];
                            return picked === undefined
                              ? undefined
                              : UploadDialogMsg.PickedFile({ file: picked });
                          }),
                      ),
                      model.fileName !== null &&
                        h.p
                          .class("m-0 text-xs text-ink-tertiary")
                          .children(`${model.fileName} · ${formatByteSize(model.byteSize)}`),
                    ),
                    h.div.class("flex flex-col gap-1.5").children(
                      h.label
                        .attrs({ for: "media-upload-alt" })
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("media.upload.altLabel")),
                      Input(h, {
                        element: h.input.attrs({
                          id: "media-upload-alt",
                          type: "text",
                          placeholder: t("media.inspector.altTextPlaceholder"),
                        }),
                        props: { value: model.altText, disabled: busy },
                        onUpdate: ({ value }) => UploadDialogMsg.AltTextChanged({ value }),
                        class: "text-xs",
                      }),
                    ),
                    ToggleSwitchRow(h, {
                      id: "media-upload-ai",
                      label: t("media.upload.aiLabel"),
                      checked: model.aiGenerated,
                      disabled: busy,
                      onToggle: UploadDialogMsg.ToggledAi(),
                    }),
                    model.error !== null &&
                      Alert(h, {
                        variant: "danger",
                        role: "alert",
                        class: "rounded-control border-0 px-3 py-2 text-xs",
                      })
                        .key("media-upload-error")
                        .children(model.error),
                    DialogFooter(h).children(
                      Button(h, {
                        variant: "ghost",
                        size: "sm",
                        props: { disabled: busy },
                        onPress: UploadDialogMsg.Closed(),
                      }).children(t("common.cancel")),
                      Button(h, {
                        variant: "default",
                        size: "sm",
                        loading: busy,
                        props: { type: "submit" },
                      }).children(busy ? t("media.upload.uploading") : t("media.upload.submit")),
                    ),
                  ),
              ),
            ),
          ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
      }),
    );
  },
});

const MediaDownloadPreviewMsg = UiSchema.TaggedEnum({
  DetectedDenial: { tag: DenialTagSchema },
});

const MediaDownloadPreviewEvents = UiSchema.TaggedEnum({
  DomainDenied: { tag: DenialTagSchema },
});

const MediaDownloadPreview = Html.component({
  name: "MediaDownloadPreview",
  restore: false,
  props: Schema.Struct({
    assetId: MediaAssetId,
    kind: Schema.Literals(["image", "video", "document", "audio"]),
    altText: Schema.String,
  }),
  model: Schema.Null,
  message: MediaDownloadPreviewMsg,
  events: MediaDownloadPreviewEvents,
  queries: {
    download: {
      query: MediaUI.Download,
      args: ({ props }) => ({ input: { assetId: props.assetId } }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null
          ? undefined
          : MediaDownloadPreviewMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: () => null,
  update: {
    DetectedDenial: ($, { tag }) => $.emit(MediaDownloadPreviewEvents.DomainDenied({ tag })),
  },
  view: (h) => {
    const res = h.queries.download;
    const val = Option.getOrUndefined(AsyncResult.value(res));
    const safeUrl = val === undefined ? null : webAddress(val.download.url);
    const failed = AsyncResult.isFailure(res) || (val !== undefined && safeUrl === null);
    if (failed) {
      return h.div
        .class(
          "flex h-24 items-center justify-center rounded-control border-[0.5px] border-hairline bg-surface-subtle px-3 text-center text-xs text-ink-tertiary",
        )
        .children(t("media.inspector.previewUnavailable"));
    }
    if (safeUrl === null) {
      return h.div
        .class(
          "flex h-36 items-center justify-center rounded-control border-[0.5px] border-hairline bg-surface-subtle text-xs text-ink-tertiary",
        )
        .children(t("common.loading"));
    }
    if (h.props.kind === "image") {
      return h.img
        .attrs({
          src: safeUrl,
          alt: h.props.altText,
        })
        .class(
          "max-h-48 w-full rounded-control border-[0.5px] border-hairline bg-surface-subtle object-contain",
        );
    }
    return h.a
      .attrs({ href: safeUrl, target: "_blank", rel: "noopener noreferrer" })
      .class(
        "inline-flex h-8 items-center gap-1.5 rounded-control border-[0.5px] border-control bg-surface-subtle px-3 text-xs font-medium text-ink-primary no-underline hover:bg-surface-active",
      )
      .children(icon(h, ExternalLink, { class: "size-3.5" }), t("media.inspector.openDownload"));
  },
});

const MediaInspectorProps = Schema.Struct({
  workspaceId: WorkspaceId,
  assetId: MediaAssetId,
  initialConfirmDelete: Schema.optionalKey(Schema.Boolean),
  fallbackKind: Schema.Literals(["image", "video", "document", "audio"]),
  fallbackContentType: Schema.String,
  fallbackByteSize: Schema.Int,
  fallbackStatus: Schema.Literals(["pending", "uploaded", "ready", "rejected"]),
  fallbackAiGenerated: Schema.Boolean,
  fallbackCreatedAtMs: Schema.Finite,
});

const MediaInspectorModel = Schema.Struct({
  altDraft: Schema.String,
  altDirty: Schema.Boolean,
  savingAlt: Schema.Boolean,
  togglingAi: Schema.Boolean,
  confirmDelete: Schema.Boolean,
  deleting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});

const MediaInspectorMsg = UiSchema.TaggedEnum({
  AltChanged: { value: Schema.String },
  SavedAlt: {},
  ToggledAi: { nextValue: Schema.Boolean },
  RequestedDelete: {},
  CancelledDelete: {},
  ConfirmedDelete: {},
  ActionSettled: {
    action: Schema.Literals(["alt", "ai", "delete"]),
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DetailsDenial: { tag: DenialTagSchema },
});

const MediaInspectorEvents = UiSchema.TaggedEnum({
  DeletedAsset: { assetId: MediaAssetId },
  CancelledDelete: {},
  DomainDenied: { tag: DenialTagSchema },
});

const MediaInspectorPanel = Html.component({
  name: "MediaInspectorPanel",
  restore: false,
  props: MediaInspectorProps,
  model: MediaInspectorModel,
  message: MediaInspectorMsg,
  events: MediaInspectorEvents,
  queries: {
    details: {
      query: MediaUI.Details,
      args: ({ props }) => ({ key: props.assetId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : MediaInspectorMsg.DetailsDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({
    altDraft: "",
    altDirty: false,
    savingAlt: false,
    togglingAi: false,
    confirmDelete: props.initialConfirmDelete === true,
    deleting: false,
    error: null,
  }),
  update: {
    AltChanged: ($, { value }) => $.evolve({ altDraft: value, altDirty: true, error: null }),

    SavedAlt: ($) => {
      if ($.model.savingAlt) {
        return $.model;
      }
      return $.evolve({ savingAlt: true, error: null }).run(
        MediaUI.DescribeAsset.make({
          input: {
            assetId: $.props.assetId,
            workspaceId: $.props.workspaceId,
            altText: $.model.altDraft,
          },
        }).pipe(
          Command.match({
            onSuccess: () =>
              MediaInspectorMsg.ActionSettled({
                action: "alt",
                ok: true,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              MediaInspectorMsg.ActionSettled({
                action: "alt",
                ok: false,
                error: formatMediaError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    ToggledAi: ($, { nextValue }) => {
      if ($.model.togglingAi) {
        return $.model;
      }
      return $.evolve({ togglingAi: true, error: null }).run(
        MediaUI.MarkAiGenerated.make({
          input: {
            assetId: $.props.assetId,
            workspaceId: $.props.workspaceId,
            aiGenerated: nextValue,
          },
        }).pipe(
          Command.match({
            onSuccess: () =>
              MediaInspectorMsg.ActionSettled({
                action: "ai",
                ok: true,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              MediaInspectorMsg.ActionSettled({
                action: "ai",
                ok: false,
                error: formatMediaError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    RequestedDelete: ($) => $.evolve({ confirmDelete: true, error: null }),

    CancelledDelete: ($) =>
      $.evolve({ confirmDelete: false }).emit(MediaInspectorEvents.CancelledDelete()),

    ConfirmedDelete: ($) => {
      if ($.model.deleting) {
        return $.model;
      }
      return $.evolve({ deleting: true, confirmDelete: false, error: null }).run(
        MediaUI.DeleteAsset.make({
          input: { assetId: $.props.assetId, workspaceId: $.props.workspaceId },
        }).pipe(
          Command.match({
            onSuccess: () =>
              MediaInspectorMsg.ActionSettled({
                action: "delete",
                ok: true,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              MediaInspectorMsg.ActionSettled({
                action: "delete",
                ok: false,
                error: formatMediaError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    ActionSettled: ($, { action, ok, error, denial }) => {
      const next = $.evolve({
        savingAlt: action === "alt" ? false : $.model.savingAlt,
        togglingAi: action === "ai" ? false : $.model.togglingAi,
        deleting: action === "delete" ? false : $.model.deleting,
        altDirty: action === "alt" && ok ? false : $.model.altDirty,
        error: ok || denial === "SecondStepRequired" ? null : error,
      });
      if (ok && action === "delete") {
        return next.emit(MediaInspectorEvents.DeletedAsset({ assetId: $.props.assetId }));
      }
      return denial === null ? next : next.emit(MediaInspectorEvents.DomainDenied({ tag: denial }));
    },

    DetailsDenial: ($, { tag }) => $.emit(MediaInspectorEvents.DomainDenied({ tag })),
  },
  view: (h, model) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.details));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    if (state !== undefined && state.status === null) {
      return h.p.class("m-0 text-xs text-ink-tertiary").children(t("media.inspector.deleted"));
    }

    const status = state?.status ?? h.props.fallbackStatus;
    const kind = state?.kind ?? h.props.fallbackKind;
    const contentType = state?.contentType ?? h.props.fallbackContentType;
    const byteSize = state?.byteSize ?? h.props.fallbackByteSize;
    const aiGenerated = state?.aiGenerated ?? h.props.fallbackAiGenerated;
    const fileName = state?.fileName ?? shortEntityCode(h.props.assetId);
    const createdAtMs =
      state?.createdAt !== undefined && state.createdAt !== null
        ? DateTime.toEpochMillis(state.createdAt)
        : h.props.fallbackCreatedAtMs;
    const altValue = model.altDirty ? model.altDraft : (state?.altText ?? "");
    const holders = state?.holders ?? [];

    const metaRow = (label: string, value: string) =>
      h.div
        .class("flex items-center justify-between gap-2 text-xs")
        .children(
          h.span.class("text-ink-tertiary").children(label),
          h.span
            .class("min-w-0 truncate font-medium text-ink-primary tabular-nums")
            .children(value),
        );

    return h.div.class("flex flex-col gap-3").children(
      h.div
        .class("flex items-center justify-between gap-2")
        .children(
          h.h2
            .class("m-0 min-w-0 truncate text-[13px] font-medium text-ink-primary")
            .children(fileName),
          Badge(h).children(
            status === "checking" ? t("media.status.checking") : mediaStatusMeta[status].label,
          ),
        ),
      status === "ready"
        ? MediaDownloadPreview(h, {
            key: `media-dl-${h.props.assetId}`,
            props: { assetId: h.props.assetId, kind, altText: altValue || fileName },
            onEmit: {
              DomainDenied: ({ tag }) => MediaInspectorMsg.DetailsDenial({ tag }),
            },
          })
        : h.div
            .class(
              "flex h-24 items-center justify-center rounded-control border-[0.5px] border-hairline bg-surface-subtle px-3 text-center text-xs text-ink-tertiary",
            )
            .children(t("media.inspector.noPreview")),
      h.div
        .class("flex flex-col gap-1.5")
        .children(
          metaRow(t("media.inspector.type"), contentType),
          metaRow(t("media.inspector.size"), formatByteSize(byteSize)),
          metaRow(t("media.inspector.uploaded"), formatDateTime(createdAtMs)),
        ),
      Separator(h),
      h.form
        .attrs({ novalidate: "" })
        .class("flex flex-col gap-1.5")
        .on("submit", MediaInspectorMsg.SavedAlt(), { preventDefault: true })
        .children(
          h.label
            .attrs({ for: `media-alt-${h.props.assetId}` })
            .class("text-xs font-medium text-ink-secondary")
            .children(t("media.inspector.altTextLabel")),
          Textarea(h, {
            value: altValue,
            rows: 2,
            placeholder: t("media.inspector.altTextPlaceholder"),
            disabled: model.savingAlt,
            onUpdate: ({ value }) => MediaInspectorMsg.AltChanged({ value }),
            class: "min-h-0 py-1.5 text-xs",
          }).attrs({ id: `media-alt-${h.props.assetId}` }),
          Button(h, {
            variant: "pill",
            size: "pill",
            class: "self-start",
            loading: model.savingAlt,
            props: { type: "submit" },
          }).children(t("media.inspector.saveAltText")),
        ),
      ToggleSwitchRow(h, {
        id: `media-inspector-ai-${h.props.assetId}`,
        label: t("media.inspector.aiLabel"),
        hint: t("media.inspector.aiHint"),
        checked: aiGenerated,
        disabled: model.togglingAi,
        onToggle: MediaInspectorMsg.ToggledAi({ nextValue: !aiGenerated }),
      }),
      holders.length !== 0 &&
        h.div.class("flex flex-col gap-1 rounded-control bg-surface-subtle p-2.5 text-xs").children(
          h.span.class("font-medium text-ink-secondary").children(t("media.inspector.holders")),
          h.span.class("text-[11px] text-ink-tertiary").children(t("media.inspector.inUseHint")),
          h.div.class("mt-1 flex flex-wrap gap-1").children(
            ...holders.map((holder) =>
              Badge(h)
                .key(`${holder.type}-${holder.id}`)
                .children(`${holder.type} ${shortEntityCode(holder.id)}`),
            ),
          ),
        ),
      model.error !== null &&
        Alert(h, {
          variant: "danger",
          role: "alert",
          class: "rounded-control border-0 px-3 py-2 text-xs",
        })
          .key("media-inspector-error")
          .children(model.error),
      Separator(h),
      model.confirmDelete && holders.length === 0
        ? h.div.class("flex items-center gap-1.5").children(
            Button(h, {
              variant: "destructive",
              size: "sm",
              loading: model.deleting,
              onPress: MediaInspectorMsg.ConfirmedDelete(),
            }).children(t("media.action.confirmDelete")),
            Button(h, {
              variant: "ghost",
              size: "sm",
              onPress: MediaInspectorMsg.CancelledDelete(),
            }).children(t("common.cancel")),
          )
        : Button(h, {
            variant: "ghost",
            size: "sm",
            class: "self-start text-danger-text hover:bg-danger-soft",
            props: { disabled: holders.length > 0 },
            onPress: MediaInspectorMsg.RequestedDelete(),
          }).children(icon(h, Trash2, { class: "size-3.5" }), t("media.action.delete")),
    );
  },
});

const MediaScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const MediaScreenModel = Schema.Struct({
  favorite: Schema.Boolean,
  activeTab: Schema.Literals(["all", "image", "video", "document", "audio"]),
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  inspectorOpen: Schema.Boolean,
  confirmDeleteAssetId: Schema.NullOr(Schema.String),
  uploadOpen: Schema.Boolean,
  uploadSeq: Schema.Finite,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  scrollSeq: Schema.Finite,
  selectedIds: Schema.Array(Schema.String),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const MediaScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  ToggledFavorite: {},
  SelectedTab: { id: Schema.String },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledInspector: {},
  ClosedInspector: {},
  OpenedUpload: {},
  ClosedUpload: {},
  UploadedAsset: { assetId: MediaAssetId },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
  ToggledGroup: { groupId: Schema.String },
  ActivatedRow: { id: Schema.String },
  ToggledSelectRow: { id: Schema.String },
  SelectedRowRange: { id: Schema.String },
  SelectedAllVisible: {},
  ExtendedRowSelection: { delta: Schema.Literals([1, -1]) },
  ClearedSelection: {},
  SteppedRow: { delta: Schema.Literals([1, -1]) },
  ToggledActiveRowSelection: {},
  OpenedActiveRowInspector: {},
  PickedContextAction: { id: Schema.String, action: Schema.String },
  DeletedSelected: {},
  BulkDeleteSettled: {
    assetId: MediaAssetId,
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  LoadedMore: {},
  DeletedAsset: { assetId: MediaAssetId },
  CancelledInspectorDelete: {},
  PressedEscape: {},
  DetectedDenial: { tag: DenialTagSchema },
  ListRecovered: {},
  DismissedError: {},
  OpenedPalette: {},
});

const MediaScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const syncMediaUrl = (workspace: string, tab: string, rules: ReadonlyArray<FilterRule>) => {
  const filter = serializeFilters(rules);
  return Router.replace(
    AppRoute,
    AppRoute.WorkspaceMedia({
      params: { workspace },
      search: {
        ...(tab === "all" ? {} : { view: tab }),
        ...(filter === undefined ? {} : { filter }),
      },
    }),
  ).pipe(Command.asNoop);
};

const kindIcons: Record<Kind, typeof Image> = {
  image: Image,
  video: Film,
  audio: Music,
  document: FileText,
};

const kindIconOf = (kind: Kind) => kindIcons[kind];

/**
 * Live Media Library backed by `MediaUI.List`, `MediaUI.Usage`, `MediaUI.Details`,
 * `MediaUI.Download`, and signed direct-to-bucket uploads.
 * Strictly non-persisted (`restore: false`, zero IndexedDB persistence).
 */
export const MediaScreen = Html.component({
  name: "MediaScreen",
  restore: false,
  props: MediaScreenProps,
  model: MediaScreenModel,
  message: MediaScreenMsg,
  events: MediaScreenEvents,
  queries: {
    list: {
      query: MediaUI.List,
      args: ({ model }) => ({
        input: model.activeTab === "all" ? {} : { kind: model.activeTab },
      }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return MediaScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success" && result.value.more._tag !== "Failed") {
          return MediaScreenMsg.ListRecovered();
        }
        return undefined;
      },
    },
    usage: {
      query: MediaUI.Usage,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : MediaScreenMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({
    favorite: false,
    activeTab: normalizeMediaTab(props.initialView),
    filterOpen: false,
    displayOpen: false,
    inspectorOpen: false,
    confirmDeleteAssetId: null,
    uploadOpen: false,
    uploadSeq: 0,
    rules: [...parseFilters(props.initialFilter ?? "", mediaFacets)],
    display: {
      layout: "list",
      groupBy: "none",
      orderBy: "createdAt",
      orderDirection: "desc",
      showEmptyGroups: false,
      properties: ["type", "size", "date"],
    },
    collapsedGroups: [],
    activeId: null,
    scrollSeq: 0,
    selectedIds: [],
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    SyncedExternalSearch: ($, { view, filter }) => {
      const nextTab = normalizeMediaTab(view);
      const nextRules = [...parseFilters(filter ?? "", mediaFacets)];
      const sameTab = $.model.activeTab === nextTab;
      const sameFilter =
        (serializeFilters($.model.rules) ?? "") === (serializeFilters(nextRules) ?? "");
      return sameTab && sameFilter ? $.model : $.evolve({ activeTab: nextTab, rules: nextRules });
    },

    ToggledFavorite: ($) => $.evolve({ favorite: (v) => !v }),

    SelectedTab: ($, { id }) => {
      const nextTab = normalizeMediaTab(id);
      return $.evolve({ activeTab: nextTab, selectedIds: [] }).run(
        syncMediaUrl($.props.workspace, nextTab, $.model.rules),
      );
    },

    SetFilterOpen: ($, { open }) =>
      $.evolve({ filterOpen: open, displayOpen: open ? false : $.model.displayOpen }),

    SetDisplayOpen: ($, { open }) =>
      $.evolve({ displayOpen: open, filterOpen: open ? false : $.model.filterOpen }),

    ToggledInspector: ($) => $.evolve({ inspectorOpen: (v) => !v }),

    ClosedInspector: ($) => $.evolve({ inspectorOpen: false, confirmDeleteAssetId: null }),

    OpenedUpload: ($) =>
      $.evolve({
        uploadOpen: true,
        uploadSeq: (seq) => seq + 1,
        filterOpen: false,
        displayOpen: false,
      }),

    ClosedUpload: ($) => $.evolve({ uploadOpen: false }),

    UploadedAsset: ($, { assetId }) =>
      $.evolve({ activeId: assetId, inspectorOpen: true, errorBanner: null }),

    ToggledFilterValue: ($, { facet, value }) => {
      const rules = [...toggleFilterValue($.model.rules, facet, value)];
      return $.evolve({ rules }).run(syncMediaUrl($.props.workspace, $.model.activeTab, rules));
    },

    ToggledFilterOperator: ($, { facet }) => {
      const rules = [...toggleFilterOperator($.model.rules, facet)];
      return $.evolve({ rules }).run(syncMediaUrl($.props.workspace, $.model.activeTab, rules));
    },

    RemovedFilterFacet: ($, { facet }) => {
      const rules = [...removeFilterFacet($.model.rules, facet)];
      return $.evolve({ rules }).run(syncMediaUrl($.props.workspace, $.model.activeTab, rules));
    },

    ClearedFilters: ($) =>
      $.evolve({ rules: [] }).run(syncMediaUrl($.props.workspace, $.model.activeTab, [])),

    ChangedGroupBy: ($, { groupBy }) =>
      $.evolve({ display: (d) => ({ ...d, groupBy }), collapsedGroups: [] }),

    ChangedOrderBy: ($, { orderBy }) => $.evolve({ display: (d) => ({ ...d, orderBy }) }),

    ToggledOrderDirection: ($) =>
      $.evolve({
        display: (d) => ({ ...d, orderDirection: d.orderDirection === "asc" ? "desc" : "asc" }),
      }),

    SetShowEmptyGroups: ($, { show }) =>
      $.evolve({ display: (d) => ({ ...d, showEmptyGroups: show }) }),

    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: (d) => ({ ...d, properties: [...toggleArrayValue(d.properties, property)] }),
      }),

    ToggledGroup: ($, { groupId }) =>
      $.evolve({ collapsedGroups: (cur) => [...toggleArrayValue(cur, groupId)] }),

    ActivatedRow: ($, { id }) =>
      $.evolve({ activeId: id, inspectorOpen: true, confirmDeleteAssetId: null }),

    ToggledSelectRow: ($, { id }) =>
      $.evolve({
        activeId: id,
        selectedIds: (selected) => toggleSelectedId(selected, id),
      }),

    SelectedRowRange: ($, { id }) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      return $.evolve({
        activeId: id,
        selectedIds: (selected) =>
          selectRangeIds(flattened.visibleItemIds, selected, $.model.activeId, id),
      });
    },

    SelectedAllVisible: ($) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      if (flattened.visibleItemIds.length === 0) {
        return $.model;
      }
      return $.evolve({
        selectedIds: selectAllVisibleIds(flattened.visibleItemIds),
      });
    },

    ExtendedRowSelection: ($, { delta }) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      const extended = extendSelectionStep(
        flattened.visibleItemIds,
        $.model.selectedIds,
        $.model.activeId,
        delta,
      );
      if (extended.activeId === null) {
        return $.model;
      }
      return $.evolve({
        activeId: extended.activeId,
        selectedIds: extended.selectedIds,
        scrollSeq: (seq) => seq + 1,
        confirmDeleteAssetId: null,
      });
    },

    ClearedSelection: ($) => $.evolve({ selectedIds: [] }),

    SteppedRow: ($, { delta }) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      const next = stepActiveItemId(flattened.visibleItemIds, $.model.activeId, delta);
      if (next === null || next === $.model.activeId) {
        return $.model;
      }
      return $.evolve({
        activeId: next,
        scrollSeq: (seq) => seq + 1,
        confirmDeleteAssetId: null,
      });
    },

    ToggledActiveRowSelection: ($) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.model;
      }
      return $.evolve({
        activeId: target,
        selectedIds: (selected) => toggleSelectedId(selected, target),
      });
    },

    OpenedActiveRowInspector: ($) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      return $.evolve({
        activeId: target,
        inspectorOpen: true,
        confirmDeleteAssetId: null,
      });
    },

    PickedContextAction: ($, { id, action }) => {
      if (action === "inspect") {
        return $.evolve({ activeId: id, inspectorOpen: true, confirmDeleteAssetId: null });
      }
      if (action === "delete") {
        return $.evolve({ activeId: id, inspectorOpen: true, confirmDeleteAssetId: id });
      }
      return $.model;
    },

    DeletedSelected: ($) => {
      const listVal = Option.getOrUndefined(AsyncResult.value($.queries.list));
      const rows = listVal?.items ?? [];
      const filteredRows = applyFilters(rows, $.model.rules, mediaFacets);
      const groups = groupAndSortItems(filteredRows, {
        display: $.model.display,
        groups: mediaGroups,
        sorts: mediaSorts,
      });
      const flattened = flattenGroupedRows(groups, $.model.collapsedGroups, (row) => row.assetId);
      const visibleSet = new Set(flattened.visibleItemIds);
      const ids = $.model.selectedIds.filter((id) => visibleSet.has(id));
      if (ids.length === 0) {
        return $.evolve({ selectedIds: [] });
      }
      const next = $.evolve({ selectedIds: [], errorBanner: null });
      const commands = ids.map((id) => {
        const assetId = MediaAssetId.make(id);
        return MediaUI.DeleteAsset.make({
          input: { assetId, workspaceId: $.props.workspaceId },
        }).pipe(
          Command.match({
            onSuccess: () =>
              MediaScreenMsg.BulkDeleteSettled({
                assetId,
                ok: true,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              MediaScreenMsg.BulkDeleteSettled({
                assetId,
                ok: false,
                error: formatMediaError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        );
      });
      return next.run(...commands);
    },

    BulkDeleteSettled: ($, { assetId, ok, error, denial }) => {
      if (denial !== null) {
        if (denial === "SecondStepRequired") {
          return $.evolve({ errorBanner: t("common.secondStepRequired") });
        }
        if ($.model.handledDenial === denial) {
          return $.model;
        }
        const next = $.evolve({ handledDenial: denial });
        return denial === "Unauthorized"
          ? next.send(AuthProvider, AuthMessage.SignOutRequested())
          : next.emit(MediaScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      if (!ok) {
        return $.evolve({ errorBanner: error });
      }
      return $.evolve({
        activeId: $.model.activeId === assetId ? null : $.model.activeId,
        inspectorOpen: $.model.activeId === assetId ? false : $.model.inspectorOpen,
        confirmDeleteAssetId:
          $.model.confirmDeleteAssetId === assetId ? null : $.model.confirmDeleteAssetId,
        selectedIds: (cur) => cur.filter((id) => id !== assetId),
      });
    },

    LoadedMore: ($) => $.loadMore("list"),

    DeletedAsset: ($, { assetId }) =>
      $.evolve({
        activeId: $.model.activeId === assetId ? null : $.model.activeId,
        inspectorOpen: $.model.activeId === assetId ? false : $.model.inspectorOpen,
        confirmDeleteAssetId:
          $.model.confirmDeleteAssetId === assetId ? null : $.model.confirmDeleteAssetId,
        selectedIds: (cur) => cur.filter((id) => id !== assetId),
      }),

    CancelledInspectorDelete: ($) => $.evolve({ confirmDeleteAssetId: null }),

    PressedEscape: ($) => {
      if ($.model.selectedIds.length > 0) {
        return $.evolve({ selectedIds: [] });
      }
      if ($.model.inspectorOpen) {
        return $.evolve({ inspectorOpen: false, confirmDeleteAssetId: null });
      }
      return $.model;
    },

    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.evolve({ errorBanner: t("common.secondStepRequired") });
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      return tag === "Unauthorized"
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next.emit(MediaScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },

    ListRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),

    DismissedError: ($) => $.evolve({ errorBanner: null }),

    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  subscriptions: ({ model }) => {
    if (model.uploadOpen) {
      return [];
    }
    const anyOverlayOpen = model.filterOpen || model.displayOpen;
    return [
      HtmlSubscription.shortcuts(
        collectionShortcuts<typeof MediaScreenMsg.Type>({
          onStep: (delta) => MediaScreenMsg.SteppedRow({ delta }),
          onExtendSelection: (delta) => MediaScreenMsg.ExtendedRowSelection({ delta }),
          onSelectAll: MediaScreenMsg.SelectedAllVisible(),
          onToggleSelect: MediaScreenMsg.ToggledActiveRowSelection(),
          onOpenDetails: MediaScreenMsg.OpenedActiveRowInspector(),
          onFilter: MediaScreenMsg.SetFilterOpen({ open: true }),
          onCreate: MediaScreenMsg.OpenedUpload(),
          onToggleInspector: MediaScreenMsg.ToggledInspector(),
          inspectorWhileModal: model.inspectorOpen && !anyOverlayOpen,
          ...((model.selectedIds.length > 0 || model.inspectorOpen) && !anyOverlayOpen
            ? { onEscape: MediaScreenMsg.PressedEscape() }
            : {}),
        }),
        { preventDefault: true },
      ),
    ];
  },
  view: (h, model) => {
    const listRes = h.queries.list;
    const listVal = Option.getOrUndefined(AsyncResult.value(listRes));
    const rows = listVal?.items ?? [];
    const usageSnap = Option.getOrUndefined(AsyncResult.value(h.queries.usage));
    const usedBytes =
      usageSnap === undefined
        ? null
        : Option.getOrElse(usageSnap.state, () => ({ bytes: 0 })).bytes;

    const filteredRows = applyFilters(rows, model.rules, mediaFacets);
    const hiddenByFilters = rows.length - filteredRows.length;
    const groups = groupAndSortItems(filteredRows, {
      display: model.display,
      groups: mediaGroups,
      sorts: mediaSorts,
    });
    const flattened = flattenGroupedRows(groups, model.collapsedGroups, (row) => row.assetId);
    const visibleIdSet = new Set(flattened.visibleItemIds);
    const visibleSelected = model.selectedIds.filter((id) => visibleIdSet.has(id));
    const facetViews = buildFacetViews(rows, model.rules, mediaFacets);
    const visibleProps = new Set(model.display.properties);
    const activeId =
      model.activeId !== null && flattened.visibleItemIds.includes(model.activeId)
        ? model.activeId
        : (flattened.visibleItemIds[0] ?? null);
    const inspected =
      activeId !== null ? filteredRows.find((row) => row.assetId === activeId) : undefined;

    const listFailed = AsyncResult.isFailure(listRes) && listVal === undefined;
    const listLoading = listRes._tag === "Initial" && listRes.waiting;
    const loadMoreState = listVal?.more;
    const loadMoreFailed = loadMoreState !== undefined && loadMoreState._tag === "Failed";
    let listAlert: string | null = null;
    if (listFailed) {
      listAlert = t("media.error.load");
    } else if (loadMoreFailed) {
      listAlert = t("media.error.loadMore");
    }
    const alertText = model.errorBanner ?? listAlert;

    const renderFooter = () =>
      h.div.class("flex flex-col").children(
        loadMoreState !== undefined &&
          loadMoreState._tag !== "End" &&
          h.div.class("flex justify-center py-3").children(
            Button(h, {
              variant: "pill",
              size: "pill",
              loading: loadMoreState._tag === "Loading",
              onPress: MediaScreenMsg.LoadedMore(),
            }).children(t("media.loadMore")),
          ),
        FilteredFooter(h, {
          hiddenCount: hiddenByFilters,
          onClear: MediaScreenMsg.ClearedFilters(),
        }),
      );

    const renderListContent = () => {
      if (listLoading) {
        return h.div
          .attrs({ role: "status", "aria-live": "polite" })
          .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
          .children(t("media.loading"));
      }
      if (flattened.rows.length === 0) {
        return h.div
          .class(
            "flex flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
          )
          .children(
            Empty(h, {
              illustration: EmptyMediaIllustration(h),
              title: hiddenByFilters > 0 ? t("media.filteredEmptyTitle") : t("media.emptyTitle"),
              description:
                hiddenByFilters > 0
                  ? t("media.filteredEmptyDescription")
                  : t("media.emptyDescription"),
              action:
                hiddenByFilters > 0
                  ? undefined
                  : Button(h, {
                      variant: "pill",
                      size: "pill",
                      onPress: MediaScreenMsg.OpenedUpload(),
                    }).children(icon(h, Upload, { class: "size-3.5" }), t("media.upload")),
            }),
            renderFooter(),
          );
      }
      return CollectionList(h, {
        key: "media-list",
        flattened,
        activeId,
        selectedIds: visibleSelected,
        scrollSeq: model.scrollSeq,
        listLabel: t("media.title"),
        getRowLabel: (row) => `${shortEntityCode(row.assetId)} ${row.contentType}`,
        onToggleGroup: (groupId) => MediaScreenMsg.ToggledGroup({ groupId }),
        onActivateRow: (id) => MediaScreenMsg.ActivatedRow({ id }),
        onToggleSelectRow: (id) => MediaScreenMsg.ToggledSelectRow({ id }),
        onSelectRowRange: (id) => MediaScreenMsg.SelectedRowRange({ id }),
        contextActions: mediaContextActions,
        onContextAction: (id, action) => MediaScreenMsg.PickedContextAction({ id, action }),
        footer: renderFooter(),
        renderRow: (rowH, row) => {
          const kind = kindOf(row.contentType);
          const status = mediaStatusMeta[row.status];
          return rowH.div.class("flex min-w-0 flex-1 items-center justify-between gap-3").children(
            rowH.div.class("flex min-w-0 flex-1 items-center gap-2.5").children(
              icon(rowH, kindIconOf(kind), {
                class: "size-3.5 shrink-0 text-ink-tertiary",
              }),
              rowH.span
                .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                .children(`${mediaKindLabel[kind]} · ${shortEntityCode(row.assetId)}`),
              row.aiGenerated && Badge(rowH).children(t("media.ai.yes")),
            ),
            rowH.div
              .class("flex shrink-0 items-center gap-2")
              .children(
                Badge(rowH).children(BadgeDot(rowH, status.color), status.label),
                visibleProps.has("type") &&
                  rowH.span
                    .class("hidden text-xs text-ink-tertiary tablet:inline")
                    .children(row.contentType),
                visibleProps.has("size") &&
                  rowH.span
                    .class("text-xs text-ink-tertiary tabular-nums")
                    .children(formatByteSize(row.byteSize)),
                visibleProps.has("date") &&
                  rowH.span
                    .class("hidden text-xs text-ink-tertiary tabular-nums desktop:inline")
                    .children(formatShortDate(DateTime.toEpochMillis(row.createdAt))),
              ),
          );
        },
      });
    };

    const urlSearchKey = `${h.props.initialView ?? ""}|${h.props.initialFilter ?? ""}`;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      UrlSearchSync(h, {
        key: `media-url-sync-${urlSearchKey}`,
        props: {
          view: h.props.initialView ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, filter }) => MediaScreenMsg.SyncedExternalSearch({ view, filter }),
        },
      }),
      CollectionHeader(h, {
        title: t("media.title"),
        count: filteredRows.length,
        favorite: model.favorite,
        onToggleFavorite: MediaScreenMsg.ToggledFavorite(),
        notificationsControl: NotificationsPopover(h, {
          key: "media-notifications",
          props: { workspace: h.props.workspace },
        }),
        primaryAction: {
          label: t("media.upload"),
          onPress: MediaScreenMsg.OpenedUpload(),
        },
        tabs: [...mediaTabs],
        activeTab: model.activeTab,
        onSelectTab: (id) => MediaScreenMsg.SelectedTab({ id }),
        filterControl: FilterMenuPopover(h, {
          key: "media-filter-menu",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => MediaScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => MediaScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) => MediaScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        displayControl: DisplayPopover(h, {
          key: "media-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: [],
            groupOptions: mediaGroups.map((g) => ({ id: g.id, label: g.label })),
            sortOptions: mediaSorts.map((s) => ({ id: s.id, label: s.label })),
            propertyOptions: mediaPropertyOptions,
          },
          onEmit: {
            RequestedOpen: () => MediaScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => MediaScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: () => undefined,
            ChangedGroupBy: ({ groupBy }) => MediaScreenMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => MediaScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => MediaScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => MediaScreenMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => MediaScreenMsg.ToggledProperty({ property }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: MediaScreenMsg.ToggledInspector(),
      }),
      usedBytes !== null &&
        h.div
          .class(
            "mb-1.5 flex items-center justify-between border-b-[0.5px] border-hairline px-3.5 py-1.5 text-[11px] text-ink-tertiary",
          )
          .children(
            h.span
              .class("tabular-nums")
              .children(t("media.storageUsed", { size: formatByteSize(usedBytes) })),
          ),
      AlertBanner(h, {
        message: alertText,
        onDismiss: model.errorBanner === null ? undefined : MediaScreenMsg.DismissedError(),
        class: "mx-2 mt-1.5",
      }),
      ActiveFilterCard(h, {
        key: "media-active-filters",
        props: {
          facets: [...facetViews],
          rules: [...model.rules],
        },
        onEmit: {
          ToggledOperator: ({ facet }) => MediaScreenMsg.ToggledFilterOperator({ facet }),
          ToggledValue: ({ facet, value }) => MediaScreenMsg.ToggledFilterValue({ facet, value }),
          RemovedFacet: ({ facet }) => MediaScreenMsg.RemovedFilterFacet({ facet }),
          ClearedAll: () => MediaScreenMsg.ClearedFilters(),
        },
      }),
      h.div.class("relative flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("relative flex min-h-0 min-w-0 flex-1 flex-col").children(
          renderListContent(),
          SelectionActionsBridge(h, {
            key: "media-selection-actions-bridge",
            props: {
              context:
                visibleSelected.length === 0
                  ? null
                  : {
                      section: "media",
                      count: visibleSelected.length,
                      groupLabel: t("collection.selection.mediaGroup", {
                        count: visibleSelected.length,
                      }),
                      actions: [
                        ...(visibleSelected.length === 1
                          ? [{ id: "inspect", label: t("media.action.inspect") }]
                          : []),
                        {
                          id: "delete",
                          label: t("media.action.delete"),
                          destructive: true,
                        },
                        {
                          id: "clear",
                          label: t("collection.selection.clear"),
                          shortcut: ["Esc"],
                        },
                      ],
                    },
            },
            onEmit: {
              Triggered: ({ actionId }) => {
                if (actionId === "inspect" && visibleSelected.length === 1) {
                  return MediaScreenMsg.ActivatedRow({ id: visibleSelected[0]! });
                }
                if (actionId === "delete") {
                  return MediaScreenMsg.DeletedSelected();
                }
                if (actionId === "clear") {
                  return MediaScreenMsg.ClearedSelection();
                }
                return undefined;
              },
            },
          }),
          SelectionBar(h, {
            count: visibleSelected.length,
            onOpenActions: MediaScreenMsg.OpenedPalette(),
            onClear: MediaScreenMsg.ClearedSelection(),
          }),
        ),
        SplitInspector(h, {
          key: "media-inspector",
          props: {
            open: model.inspectorOpen,
            title:
              inspected === undefined
                ? t("collection.inspector.title")
                : shortEntityCode(inspected.assetId),
          },
          onEmit: {
            RequestedClose: () => MediaScreenMsg.ClosedInspector(),
            SelectedTab: () => undefined,
          },
          slots: {
            body:
              inspected === undefined
                ? h.p
                    .class("m-0 text-xs text-ink-tertiary")
                    .children(t("collection.inspector.empty"))
                : MediaInspectorPanel(h, {
                    key: `media-inspector-${inspected.assetId}-${model.confirmDeleteAssetId === inspected.assetId ? "confirm" : "view"}`,
                    props: {
                      workspaceId: h.props.workspaceId,
                      assetId: inspected.assetId,
                      initialConfirmDelete: model.confirmDeleteAssetId === inspected.assetId,
                      fallbackKind: kindOf(inspected.contentType),
                      fallbackContentType: inspected.contentType,
                      fallbackByteSize: inspected.byteSize,
                      fallbackStatus: inspected.status,
                      fallbackAiGenerated: inspected.aiGenerated,
                      fallbackCreatedAtMs: DateTime.toEpochMillis(inspected.createdAt),
                    },
                    onEmit: {
                      DeletedAsset: ({ assetId }) => MediaScreenMsg.DeletedAsset({ assetId }),
                      CancelledDelete: () => MediaScreenMsg.CancelledInspectorDelete(),
                      DomainDenied: ({ tag }) => MediaScreenMsg.DetectedDenial({ tag }),
                    },
                  }),
          },
        }),
      ),
      UploadMediaDialog(h, {
        key: "media-upload-dialog",
        props: {
          open: model.uploadOpen,
          openSeq: model.uploadSeq,
          workspaceId: h.props.workspaceId,
        },
        onEmit: {
          RequestedClose: () => MediaScreenMsg.ClosedUpload(),
          UploadedAsset: ({ assetId }) => MediaScreenMsg.UploadedAsset({ assetId }),
          DomainDenied: ({ tag }) => MediaScreenMsg.DetectedDenial({ tag }),
        },
      }),
    );
  },
});
