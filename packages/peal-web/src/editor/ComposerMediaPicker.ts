import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, Film, Image as ImageIcon, LoaderCircle, Paperclip, Upload, X } from "lucide";
import { kindOf } from "peal-domain-media/Asset/Format";
import { UploadTarget } from "peal-domain-media/Asset/Target.query";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { shortEntityCode, webAddress } from "#lib/platforms";
import { MediaUI } from "#sync/domain";
import { isRejectionQueryCause } from "#sync/refusals";
import {
  registerPendingUploadFile,
  releasePendingUploadFile,
  UploadSignedTargetCommand,
} from "#sync/rest";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";

const MAX_TARGET_RETRIES = 10;

const RegisterComposerFileCommand = Command.make(
  "peal/composer-media/RegisterFile",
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

const NewComposerAssetIdCommand = Command.make("peal/composer-media/NewAssetId", {}, () =>
  Effect.sync(() => MediaAssetId.make(SecureRandom.uuidV4Unsafe())),
);

const InvalidateComposerTargetCommand = Command.make(
  "peal/composer-media/InvalidateTarget",
  { args: { assetId: MediaAssetId } },
  ({ assetId }) => MediaUI.Target.invalidate({ input: { assetId } }),
);

const InvalidateComposerMediaListCommand = Command.make(
  "peal/composer-media/InvalidateList",
  { args: { singleImage: Schema.Boolean } },
  ({ singleImage }) => MediaUI.List.invalidate({ input: singleImage ? { kind: "image" } : {} }),
);

const ComposerMediaThumbProps = Schema.Struct({
  assetId: MediaAssetId,
  isVideo: Schema.optionalKey(Schema.Boolean),
  alt: Schema.String,
});

/**
 * Compact square media thumbnail backed by `MediaUI.Download` with graceful
 * loading and video fallbacks.
 */
export const ComposerMediaThumb = Html.component({
  name: "ComposerMediaThumb",
  restore: false,
  props: ComposerMediaThumbProps,
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    download: {
      query: MediaUI.Download,
      args: ({ props }) => ({ input: { assetId: props.assetId } }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const val = Option.getOrUndefined(AsyncResult.value(h.queries.download));
    const safeUrl = val === undefined ? null : webAddress(val.download.url);
    if (h.props.isVideo === true) {
      return h.div
        .class("flex size-full items-center justify-center bg-surface-subtle text-ink-tertiary")
        .children(icon(h, Film, { class: "size-4" }));
    }
    if (safeUrl === null) {
      return h.div
        .class("flex size-full items-center justify-center bg-surface-subtle text-ink-tertiary")
        .children(icon(h, ImageIcon, { class: "size-3.5 opacity-60" }));
    }
    return h.img
      .attrs({
        src: safeUrl,
        alt: h.props.alt,
        loading: "lazy",
      })
      .class("size-full object-cover");
  },
});

const ComposerTargetFetcherMsg = UiSchema.TaggedEnum({
  TargetUpdated: {
    target: Schema.NullOr(UploadTarget),
    partsNotOpen: Schema.Boolean,
    failed: Schema.Boolean,
  },
  RetryTick: {},
});

const ComposerTargetFetcherEvents = UiSchema.TaggedEnum({
  Resolved: { target: UploadTarget },
  Failed: { message: Schema.String },
});

const ComposerTargetFetcher = Html.component({
  name: "ComposerTargetFetcher",
  restore: false,
  props: Schema.Struct({ assetId: MediaAssetId }),
  model: Schema.Struct({
    emitted: Schema.Boolean,
    retrying: Schema.Boolean,
    retries: Schema.Int,
  }),
  message: ComposerTargetFetcherMsg,
  events: ComposerTargetFetcherEvents,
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
          if (isRejectionQueryCause(result.cause, "PartsNotOpen")) {
            return ComposerTargetFetcherMsg.TargetUpdated({
              target: null,
              partsNotOpen: true,
              failed: false,
            });
          }
          return ComposerTargetFetcherMsg.TargetUpdated({
            target: null,
            partsNotOpen: false,
            failed: true,
          });
        }
        const value = Option.getOrUndefined(AsyncResult.value(result));
        return value === undefined
          ? undefined
          : ComposerTargetFetcherMsg.TargetUpdated({
              target: value,
              partsNotOpen: false,
              failed: false,
            });
      },
    },
  },
}).make({
  init: () => ({ emitted: false, retrying: false, retries: 0 }),
  subscriptions: ({ model, props }) =>
    model.retrying && !model.emitted
      ? [
          Subscription.make(
            "composer-media-target-retry",
            `${props.assetId}:${model.retries}`,
            () =>
              Stream.fromEffect(
                Effect.sleep("500 millis").pipe(Effect.as(ComposerTargetFetcherMsg.RetryTick())),
              ),
          ),
        ]
      : [],
  update: {
    TargetUpdated: ($, { target, partsNotOpen, failed }) => {
      if ($.model.emitted) {
        return $.model;
      }
      if (target !== null) {
        return $.evolve({ emitted: true, retrying: false }).emit(
          ComposerTargetFetcherEvents.Resolved({ target }),
        );
      }
      if (partsNotOpen) {
        if ($.model.retries >= MAX_TARGET_RETRIES) {
          return $.evolve({ emitted: true, retrying: false }).emit(
            ComposerTargetFetcherEvents.Failed({ message: t("media.upload.failed") }),
          );
        }
        return $.evolve({ retrying: true });
      }
      if (failed) {
        return $.evolve({ emitted: true, retrying: false }).emit(
          ComposerTargetFetcherEvents.Failed({ message: t("media.upload.failed") }),
        );
      }
      return $.model;
    },

    RetryTick: ($) => {
      if ($.model.emitted || !$.model.retrying) {
        return $.model;
      }
      return $.evolve({
        retrying: false,
        retries: (n) => n + 1,
      }).run(
        InvalidateComposerTargetCommand.make({ assetId: $.props.assetId }).pipe(Command.asNoop),
      );
    },
  },
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const ComposerMediaPickerProps = Schema.Struct({
  open: Schema.Boolean,
  workspaceId: WorkspaceId,
  mode: Schema.Literals(["multi", "single"]),
  triggerVariant: Schema.optionalKey(Schema.Literals(["pill", "icon"])),
  selectedIds: Schema.Array(MediaAssetId),
  disabled: Schema.optionalKey(Schema.Boolean),
});

const ComposerMediaPickerModel = Schema.Struct({
  uploadHandle: Schema.NullOr(Schema.String),
  fileName: Schema.NullOr(Schema.String),
  contentType: Schema.NullOr(Schema.String),
  byteSize: Schema.Int,
  uploadingAssetId: Schema.NullOr(MediaAssetId),
  stage: Schema.Literals(["idle", "declaring", "signing", "uploading", "completing"]),
  targetSeq: Schema.Int,
  uploadError: Schema.NullOr(Schema.String),
});

const ComposerMediaPickerMsg = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ToggledAsset: { assetId: MediaAssetId },
  ClearedCover: {},
  PickedLocalFile: { file: Schema.instanceOf(File) },
  FileRegistered: {
    handle: Schema.String,
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
  },
  PreparedAssetId: { assetId: MediaAssetId },
  DeclaredUpload: { assetId: MediaAssetId },
  TargetResolved: { target: UploadTarget },
  BytesUploaded: {},
  UploadCompleted: { assetId: MediaAssetId },
  UploadFailed: { message: Schema.String },
});

const ComposerMediaPickerEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Toggled: { assetId: MediaAssetId },
  Picked: { assetId: MediaAssetId },
  Cleared: {},
});

const idleUploadFields = {
  uploadHandle: null,
  fileName: null,
  contentType: null,
  byteSize: 0,
  uploadingAssetId: null,
  stage: "idle" as const,
  targetSeq: 0,
  uploadError: null,
};

/**
 * Reusable `24px` composer media picker pill allowing authors to attach assets
 * either from their **Workspace Media Library** (`MediaUI.List`) or directly
 * from their **computer** via Peal's signed upload pipeline.
 *
 * Powers multi-asset attachment in `+ New post` and single cover-image
 * selection in `+ New article`.
 */
export const ComposerMediaPicker = Html.component({
  name: "ComposerMediaPicker",
  restore: false,
  props: ComposerMediaPickerProps,
  model: ComposerMediaPickerModel,
  message: ComposerMediaPickerMsg,
  events: ComposerMediaPickerEvents,
  queries: {
    list: {
      query: MediaUI.List,
      args: ({ props }) => ({
        input: props.mode === "single" ? { kind: "image" as const } : {},
      }),
      restore: false,
    },
  },
}).make({
  init: () => idleUploadFields,
  subscriptions: ({ model }) => {
    const handle = model.uploadHandle;
    return handle === null
      ? []
      : [
          Subscription.make("composer-pending-upload", handle, () =>
            Stream.never.pipe(Stream.ensuring(Effect.sync(() => releasePendingUploadFile(handle)))),
          ),
        ];
  },
  update: {
    RequestedOpen: ($) =>
      $.props.disabled === true
        ? $.model
        : $.evolve({ uploadError: null }).emit(ComposerMediaPickerEvents.RequestedOpen()),

    RequestedClose: ($) => $.emit(ComposerMediaPickerEvents.RequestedClose()),

    ToggledAsset: ($, { assetId }) => {
      if ($.props.mode === "single") {
        return $.emit(ComposerMediaPickerEvents.Picked({ assetId })).emit(
          ComposerMediaPickerEvents.RequestedClose(),
        );
      }
      return $.emit(ComposerMediaPickerEvents.Toggled({ assetId }));
    },

    ClearedCover: ($) =>
      $.emit(ComposerMediaPickerEvents.Cleared()).emit(ComposerMediaPickerEvents.RequestedClose()),

    PickedLocalFile: ($, { file }) => {
      if ($.model.stage !== "idle") {
        return $.model;
      }
      return $.evolve({ uploadError: null }).run(
        RegisterComposerFileCommand.make({
          previousHandle: $.model.uploadHandle,
          file,
        }).pipe(Command.map((registered) => ComposerMediaPickerMsg.FileRegistered(registered))),
      );
    },

    FileRegistered: ($, { handle, fileName, contentType, byteSize }) =>
      $.evolve({
        uploadHandle: handle,
        fileName,
        contentType,
        byteSize,
        stage: "declaring",
        uploadError: null,
      }).run(
        NewComposerAssetIdCommand.make({}).pipe(
          Command.map((assetId) => ComposerMediaPickerMsg.PreparedAssetId({ assetId })),
        ),
      ),

    PreparedAssetId: ($, { assetId }) =>
      $.run(
        MediaUI.CreateUpload.make({
          input: {
            assetId,
            workspaceId: $.props.workspaceId,
            contentType: $.model.contentType ?? "application/octet-stream",
            byteSize: $.model.byteSize,
            ...(($.model.fileName ?? "") !== "" ? { fileName: $.model.fileName! } : {}),
            aiGenerated: false,
          },
        }).pipe(
          Command.match({
            onSuccess: () => ComposerMediaPickerMsg.DeclaredUpload({ assetId }),
            onFailure: () =>
              ComposerMediaPickerMsg.UploadFailed({ message: t("media.upload.failed") }),
          }),
        ),
      ),

    DeclaredUpload: ($, { assetId }) =>
      $.evolve({
        stage: "signing",
        uploadingAssetId: assetId,
        targetSeq: (n) => n + 1,
      }),

    TargetResolved: ($, { target }) => {
      if ($.model.uploadHandle === null) {
        return $.evolve({ stage: "idle", uploadError: t("media.upload.missingFile") });
      }
      return $.evolve({ stage: "uploading" }).run(
        UploadSignedTargetCommand.make({
          uploadHandle: $.model.uploadHandle,
          target,
        }).pipe(
          Command.map((res) =>
            res._tag === "Uploaded"
              ? ComposerMediaPickerMsg.BytesUploaded()
              : ComposerMediaPickerMsg.UploadFailed({ message: res.message }),
          ),
        ),
      );
    },

    BytesUploaded: ($) => {
      if ($.model.uploadingAssetId === null) {
        return $.evolve({ stage: "idle", uploadError: t("media.upload.failed") });
      }
      const assetId = $.model.uploadingAssetId;
      return $.evolve({ stage: "completing" }).run(
        MediaUI.CompleteUpload.make({
          input: { assetId, workspaceId: $.props.workspaceId },
        }).pipe(
          Command.match({
            onSuccess: () => ComposerMediaPickerMsg.UploadCompleted({ assetId }),
            onFailure: () =>
              ComposerMediaPickerMsg.UploadFailed({ message: t("media.upload.failed") }),
          }),
        ),
      );
    },

    UploadCompleted: ($, { assetId }) => {
      const next = $.set(idleUploadFields).run(
        InvalidateComposerMediaListCommand.make({
          singleImage: $.props.mode === "single",
        }).pipe(Command.asNoop),
      );
      if ($.props.mode === "single") {
        return next
          .emit(ComposerMediaPickerEvents.Picked({ assetId }))
          .emit(ComposerMediaPickerEvents.RequestedClose());
      }
      return next.emit(ComposerMediaPickerEvents.Toggled({ assetId }));
    },

    UploadFailed: ($, { message }) =>
      $.set({
        ...idleUploadFields,
        uploadError: message,
      }),
  },
  view: (h, model) => {
    const selectedSet = new Set(h.props.selectedIds);
    const hasSelection = h.props.selectedIds.length > 0;
    const uploading = model.stage !== "idle";

    const listVal = Option.getOrUndefined(AsyncResult.value(h.queries.list));
    const allItems = listVal?.items ?? [];
    const usableItems = allItems
      .filter((row) => {
        if (row.status !== "ready") {
          return false;
        }
        const kind = kindOf(row.contentType);
        if (h.props.mode === "single") {
          return kind === "image";
        }
        return kind === "image" || kind === "video";
      })
      .slice(0, 24);

    let triggerLabel: string;
    if (h.props.mode === "single") {
      triggerLabel = hasSelection ? t("composer.media.coverSet") : t("composer.media.coverPill");
    } else if (h.props.selectedIds.length === 1) {
      triggerLabel = t("composer.media.oneFile");
    } else if (h.props.selectedIds.length > 1) {
      triggerLabel = t("composer.media.count", { count: h.props.selectedIds.length });
    } else {
      triggerLabel = t("composer.media.pill");
    }

    const acceptAttr =
      h.props.mode === "single"
        ? "image/jpeg,image/png,image/gif,image/webp"
        : "image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime";

    const isIconTrigger = h.props.triggerVariant === "icon";
    const ariaLabel =
      h.props.mode === "single" ? t("composer.media.coverLabel") : t("composer.media.label");
    let triggerGlyph = isIconTrigger && h.props.mode === "multi" ? Paperclip : ImageIcon;
    if (uploading) {
      triggerGlyph = LoaderCircle;
    }

    return Popover(h, {
      key: `composer-media-picker-${h.props.mode}`,
      props: {
        open: h.props.open,
        side: "bottom",
        align: isIconTrigger ? "end" : "start",
        sideOffset: 6,
      },
      onEmit: {
        RequestedOpen: () => ComposerMediaPickerMsg.RequestedOpen(),
        RequestedClose: () => ComposerMediaPickerMsg.RequestedClose(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          model.stage === "signing" &&
            model.uploadingAssetId !== null &&
            ComposerTargetFetcher(h, {
              key: `composer-target-${model.uploadingAssetId}-${model.targetSeq}`,
              props: { assetId: model.uploadingAssetId },
              onEmit: {
                Resolved: ({ target }) => ComposerMediaPickerMsg.TargetResolved({ target }),
                Failed: ({ message }) => ComposerMediaPickerMsg.UploadFailed({ message }),
              },
            }),

          isIconTrigger
            ? popover
                .trigger({
                  element: h.button
                    .attrs({
                      type: "button",
                      "aria-label": ariaLabel,
                      title: ariaLabel,
                      disabled: h.props.disabled === true ? "" : undefined,
                    })
                    .class(
                      cn(
                        "relative inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-full " +
                          "border-[0.5px] border-transparent text-[11px] font-medium whitespace-nowrap tabular-nums " +
                          "transition-[background-color,border-color,color] duration-120 " +
                          "disabled:cursor-not-allowed disabled:opacity-45",
                        hasSelection
                          ? "bg-surface-overlay-control text-ink-primary hover:bg-surface-overlay-active px-1.5"
                          : "text-ink-tertiary hover:bg-surface-overlay-active hover:text-ink-primary w-6 bg-transparent px-0",
                        h.props.open &&
                          "border-brand/60 bg-surface-overlay-active text-ink-primary",
                      ),
                    ),
                })
                .children(
                  icon(h, triggerGlyph, {
                    class: cn("size-3.5 shrink-0", uploading && "text-brand animate-spin"),
                  }),
                  hasSelection &&
                    h.span.class("leading-none").children(String(h.props.selectedIds.length)),
                )
            : popover
                .trigger({
                  element: h.button
                    .attrs({
                      type: "button",
                      "aria-label": ariaLabel,
                      disabled: h.props.disabled === true ? "" : undefined,
                    })
                    .class(
                      cn(
                        "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full " +
                          "border-[0.5px] px-2 text-[12px] leading-[1.35] font-medium whitespace-nowrap " +
                          "transition-[background-color,border-color,color] duration-120 " +
                          "disabled:cursor-not-allowed disabled:opacity-45",
                        hasSelection
                          ? "border-hairline bg-surface-overlay-control text-ink-primary hover:bg-surface-overlay-active"
                          : "border-hairline bg-surface-overlay-control text-ink-secondary hover:bg-surface-overlay-active hover:text-ink-primary",
                        h.props.open &&
                          "border-brand/60 bg-surface-overlay-active text-ink-primary",
                      ),
                    ),
                })
                .children(
                  icon(h, triggerGlyph, {
                    class: cn(
                      "size-3 shrink-0",
                      uploading && "text-brand animate-spin",
                      !uploading && (hasSelection ? "text-ink-primary" : "text-ink-tertiary"),
                    ),
                  }),
                  h.span.class("leading-[1.35]").children(triggerLabel),
                ),

          popover.mounted &&
            PopoverPortal(h, popover)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, {
                  size: "filter",
                  class: "w-[296px] overflow-hidden rounded-[12px] p-0",
                }).children(
                  // Top action: upload directly from computer
                  h.div.class("border-b-[0.5px] border-hairline p-2").children(
                    h.label
                      .class(
                        cn(
                          "flex h-8 w-full items-center justify-center gap-1.5 rounded-[7px] " +
                            "border-control bg-canvas border-[0.5px] border-dashed px-2.5 " +
                            "text-ink-primary text-[12px] font-medium transition-colors duration-100",
                          uploading
                            ? "cursor-wait opacity-65"
                            : "hover:border-brand/60 hover:bg-surface-overlay-active cursor-pointer",
                        ),
                      )
                      .children(
                        icon(h, uploading ? LoaderCircle : Upload, {
                          class: cn(
                            "text-ink-secondary size-3.5 shrink-0",
                            uploading && "text-brand animate-spin",
                          ),
                        }),
                        h.span.children(
                          uploading
                            ? t("composer.media.uploading")
                            : t("composer.media.uploadFromComputer"),
                        ),
                        h.input
                          .attrs({
                            id: `composer-media-upload-${h.props.mode}`,
                            name: `composer-media-upload-${h.props.mode}`,
                            type: "file",
                            accept: acceptAttr,
                            disabled: uploading ? "" : undefined,
                          })
                          .value("")
                          .class("sr-only")
                          .on("change", ({ files }) => {
                            const picked = files[0];
                            return picked === undefined
                              ? undefined
                              : ComposerMediaPickerMsg.PickedLocalFile({ file: picked });
                          }),
                      ),
                    model.uploadError !== null &&
                      h.p
                        .class("mt-1.5 mb-0 text-[11px] text-danger-text")
                        .children(model.uploadError),
                  ),

                  // Library section header
                  h.div.class("flex items-center justify-between px-3 pt-2 pb-1").children(
                    h.span
                      .class("text-[11px] font-medium text-ink-tertiary")
                      .children(t("composer.media.libraryHeading")),
                    h.props.mode === "single" &&
                      hasSelection &&
                      h.button
                        .attrs({ type: "button" })
                        .class(
                          "cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium " +
                            "text-ink-tertiary hover:text-ink-primary",
                        )
                        .on("click", ComposerMediaPickerMsg.ClearedCover())
                        .children(t("composer.media.clearCover")),
                  ),

                  // Workspace media grid
                  usableItems.length === 0
                    ? h.p
                        .class("m-0 px-3 py-5 text-center text-[11.5px] text-ink-tertiary")
                        .children(t("composer.media.libraryEmpty"))
                    : h.div
                        .class(
                          "grid max-h-[212px] grid-cols-3 gap-1.5 overflow-y-auto px-2.5 pt-1 pb-2.5",
                        )
                        .children(
                          ...usableItems.map((item) => {
                            const selected = selectedSet.has(item.assetId);
                            const isVideo = kindOf(item.contentType) === "video";
                            const tileLabel = shortEntityCode(item.assetId);
                            return h.button
                              .key(`media-tile-${item.assetId}`)
                              .attrs({
                                type: "button",
                                "aria-pressed": selected ? "true" : "false",
                                "aria-label": tileLabel,
                              })
                              .class(
                                cn(
                                  "group relative aspect-square cursor-pointer overflow-hidden rounded-[6px] " +
                                    "bg-surface-subtle border-[0.5px] p-0 transition-all duration-100",
                                  selected
                                    ? "border-brand ring-1.5 ring-brand/60"
                                    : "border-hairline hover:border-control",
                                ),
                              )
                              .on(
                                "click",
                                ComposerMediaPickerMsg.ToggledAsset({ assetId: item.assetId }),
                              )
                              .children(
                                ComposerMediaThumb(h, {
                                  key: `thumb-${item.assetId}`,
                                  props: {
                                    assetId: item.assetId,
                                    isVideo,
                                    alt: tileLabel,
                                  },
                                }),
                                selected &&
                                  h.span
                                    .attr("aria-hidden", "true")
                                    .class(
                                      "absolute top-1 right-1 inline-flex size-4 items-center justify-center " +
                                        "rounded-full bg-brand text-brand-foreground shadow-xs",
                                    )
                                    .children(icon(h, Check, { class: "size-2.5" })),
                              );
                          }),
                        ),
                ),
              ),
            ),
        ),
    });
  },
});

/**
 * Compact attached-media strip rendered inside the composer card only when at
 * least one image or video is attached.
 */
export const ComposerMediaStrip = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly assetIds: ReadonlyArray<MediaAssetId>;
    readonly onRemove?: ((assetId: MediaAssetId) => Msg) | undefined;
    readonly coverMode?: boolean | undefined;
    readonly readOnly?: boolean | undefined;
  },
) => {
  if (options.assetIds.length === 0) {
    return undefined;
  }
  const canRemove = options.readOnly !== true && options.onRemove !== undefined;
  return h.div.class("flex flex-wrap items-center gap-2 pt-1").children(
    ...options.assetIds.map((assetId) =>
      h.div
        .key(`attached-${assetId}`)
        .class(
          "group relative size-13 overflow-hidden rounded-[8px] border-[0.5px] border-hairline bg-surface-subtle",
        )
        .children(
          ComposerMediaThumb(h, {
            key: `attached-thumb-${assetId}`,
            props: { assetId, alt: assetId },
          }),
          options.coverMode === true &&
            h.span
              .class(
                "pointer-events-none absolute right-0 bottom-0 left-0 bg-canvas/80 px-1 py-0.5 " +
                  "text-center text-[9.5px] font-medium text-ink-primary",
              )
              .children(t("composer.media.coverPill")),
          canRemove &&
            h.button
              .attrs({
                type: "button",
                "aria-label": t("composer.media.removeItem"),
              })
              .class(
                "absolute top-0.5 right-0.5 inline-flex size-4 cursor-pointer items-center justify-center " +
                  "rounded-full border-0 bg-canvas/85 text-ink-primary opacity-85 transition-opacity " +
                  "hover:bg-canvas hover:opacity-100",
              )
              .on("click", options.onRemove!(assetId))
              .children(icon(h, X, { class: "size-2.5" })),
        ),
    ),
  );
};
