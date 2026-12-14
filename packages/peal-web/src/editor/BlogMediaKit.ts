import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileText,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  Paperclip,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide";
import { contentTypeOf, kindOf } from "peal-domain-media/Asset/Format";
import { UploadTarget } from "peal-domain-media/Asset/Target.query";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { shortEntityCode, webAddress } from "#lib/platforms";
import { MediaUI } from "#sync/domain";
import { isRejectionQueryCause } from "#sync/refusals";
import {
  getPendingUploadFile,
  registerPendingUploadFile,
  releasePendingUploadFile,
  UploadSignedTargetCommand,
} from "#sync/rest";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Input } from "#ui/input";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";
import {
  formatAttachmentBytes,
  isMarkdownFile,
  parseMarkdownDocument,
  encodeArticleBodyJson,
} from "./body-codec.ts";
import { PendingEditorContentSchema, PendingEditorImageSchema } from "./RichEditor.ts";

const MAX_TEXT_FILE_BYTES = 512 * 1024;
const MAX_UPLOAD_TARGET_RETRIES = 10;

export const BlogAttachmentSchema = Schema.Union([
  Schema.TaggedStruct("TextFile", {
    id: Schema.String,
    fileName: Schema.String,
    byteSize: Schema.Int,
    contentType: Schema.String,
    textContent: Schema.String,
  }),
  Schema.TaggedStruct("MediaFile", {
    id: Schema.String,
    assetId: MediaAssetId,
    fileName: Schema.String,
    byteSize: Schema.Int,
    contentType: Schema.String,
  }),
]);
export type BlogAttachment = typeof BlogAttachmentSchema.Type;

export const PendingMarkdownFileSchema = Schema.Struct({
  fileName: Schema.String,
  byteSize: Schema.Int,
  contentType: Schema.String,
  textContent: Schema.String,
});
export type PendingMarkdownFile = typeof PendingMarkdownFileSchema.Type;

export const PendingBlogUploadSchema = Schema.Struct({
  seq: Schema.Int,
  handle: Schema.String,
  fileName: Schema.String,
  byteSize: Schema.Int,
  contentType: Schema.String,
  kind: Schema.Literals(["image", "file"]),
  replacePos: Schema.NullOr(Schema.Int),
});
export type PendingBlogUpload = typeof PendingBlogUploadSchema.Type;

export const MarkdownActionSchema = Schema.Literals(["keep", "insert", "replace"]);
export type MarkdownAction = typeof MarkdownActionSchema.Type;

export const BlogMediaStateFields = {
  mediaPickerOpen: Schema.Boolean,
  attachPickerOpen: Schema.Boolean,
  mediaPickerIntent: Schema.Literals(["cover", "inline"]),
  replaceImagePos: Schema.NullOr(Schema.Int),
  resolvedMediaUrls: Schema.Record(Schema.String, Schema.String),
  pendingInsertImage: Schema.NullOr(PendingEditorImageSchema),
  pendingContent: Schema.NullOr(PendingEditorContentSchema),
  pendingMarkdownFile: Schema.NullOr(PendingMarkdownFileSchema),
  pendingUpload: Schema.NullOr(PendingBlogUploadSchema),
  attachments: Schema.Array(BlogAttachmentSchema),
  nextLocalSeq: Schema.Int,
} as const;

export interface BlogMediaState {
  readonly coverId: MediaAssetId | null;
  readonly mediaPickerOpen: boolean;
  readonly attachPickerOpen: boolean;
  readonly mediaPickerIntent: "cover" | "inline";
  readonly replaceImagePos: number | null;
  readonly resolvedMediaUrls: Readonly<Record<string, string>>;
  readonly pendingInsertImage: typeof PendingEditorImageSchema.Type | null;
  readonly pendingContent: typeof PendingEditorContentSchema.Type | null;
  readonly pendingMarkdownFile: PendingMarkdownFile | null;
  readonly pendingUpload: PendingBlogUpload | null;
  readonly attachments: ReadonlyArray<BlogAttachment>;
  readonly nextLocalSeq: number;
}

export const initialBlogMediaState = {
  mediaPickerOpen: false,
  attachPickerOpen: false,
  mediaPickerIntent: "cover" as const,
  replaceImagePos: null,
  resolvedMediaUrls: {} as Record<string, string>,
  pendingInsertImage: null,
  pendingContent: null,
  pendingMarkdownFile: null,
  pendingUpload: null,
  attachments: [] as Array<BlogAttachment>,
  nextLocalSeq: 0,
};

/**
 * Shared pure transition for picking a workspace image asset either as the
 * article cover or as an inline WYSIWYG image (insert or in-place replace).
 */
export const applyPickedBlogMedia = (state: BlogMediaState, assetId: MediaAssetId) => {
  if (state.mediaPickerIntent === "inline") {
    const nextSeq = (state.pendingInsertImage?.seq ?? 0) + 1;
    const replacePos = state.replaceImagePos;
    return {
      mediaPickerOpen: false,
      mediaPickerIntent: "cover" as const,
      replaceImagePos: null,
      pendingInsertImage: {
        seq: nextSeq,
        assetId,
        alt: "",
        ...(replacePos !== null ? { replacePos } : {}),
      },
    };
  }
  return {
    coverId: assetId,
    mediaPickerOpen: false,
    mediaPickerIntent: "cover" as const,
    replaceImagePos: null,
  };
};

/**
 * Shared pure transition for building a queued signed upload descriptor when a
 * non-Markdown image or workspace media file is dropped or attached.
 */
export const buildPendingBlogUpload = (
  state: BlogMediaState,
  detail: {
    readonly handle: string;
    readonly fileName: string;
    readonly contentType: string;
    readonly byteSize: number;
    readonly kind: "image" | "file";
  },
) => {
  const nextSeq = state.nextLocalSeq + 1;
  return {
    attachPickerOpen: false,
    nextLocalSeq: nextSeq,
    pendingUpload: {
      seq: nextSeq,
      handle: detail.handle,
      fileName: detail.fileName,
      byteSize: detail.byteSize,
      contentType: normalizedUploadContentType(detail.fileName, detail.contentType),
      kind: detail.kind,
      replacePos: null,
    },
  };
};

/**
 * Shared pure transition for the 3-option Markdown attachment modal:
 * `keep`, `insert`, or `replace`.
 */
export const applyMarkdownAction = (
  state: BlogMediaState,
  pending: PendingMarkdownFile,
  action: MarkdownAction,
) => {
  const nextSeq = state.nextLocalSeq + 1;
  if (action === "keep") {
    return {
      patch: {
        pendingMarkdownFile: null,
        nextLocalSeq: nextSeq,
        attachments: [
          ...state.attachments,
          {
            _tag: "TextFile" as const,
            id: `att-${nextSeq}`,
            fileName: pending.fileName,
            byteSize: pending.byteSize,
            contentType: pending.contentType,
            textContent: pending.textContent,
          },
        ],
      },
      toastId: `blog-md-keep-${nextSeq}`,
      toastMessage: t("composer.mdDialog.attachedToast", { name: pending.fileName }),
    };
  }
  const parsed = parseMarkdownDocument(pending.textContent, {
    extractTitle: action === "replace",
  });
  const encoded = encodeArticleBodyJson(parsed.body);
  const nextContentSeq = (state.pendingContent?.seq ?? 0) + 1;
  return {
    patch: {
      pendingMarkdownFile: null,
      nextLocalSeq: nextSeq,
      ...(action === "replace" && parsed.title !== null ? { title: parsed.title } : {}),
      ...(action === "replace" ? { bodyJson: encoded } : {}),
      pendingContent: {
        seq: nextContentSeq,
        bodyJson: encoded,
        mode: action === "replace" ? ("replace" as const) : ("insert" as const),
      },
    },
    toastId: `blog-md-${action}-${nextSeq}`,
    toastMessage: t(
      action === "replace" ? "composer.mdDialog.replacedToast" : "composer.mdDialog.insertedToast",
      { name: pending.fileName },
    ),
  };
};

/**
 * Shared pure transition for converting a kept `.md` attachment card into
 * inserted or replaced document content.
 */
export const applyTextAttachmentAction = (
  state: BlogMediaState,
  attachmentId: string,
  mode: "insert" | "replace",
) => {
  const found = state.attachments.find((item) => item.id === attachmentId);
  if (found === undefined || found._tag !== "TextFile") {
    return null;
  }
  const parsed = parseMarkdownDocument(found.textContent, { extractTitle: mode === "replace" });
  const encoded = encodeArticleBodyJson(parsed.body);
  const nextContentSeq = (state.pendingContent?.seq ?? 0) + 1;
  return {
    patch: {
      ...(mode === "replace" && parsed.title !== null ? { title: parsed.title } : {}),
      ...(mode === "replace" ? { bodyJson: encoded } : {}),
      pendingContent: {
        seq: nextContentSeq,
        bodyJson: encoded,
        mode,
      },
    },
    toastId: `blog-md-${mode}-${attachmentId}-${nextContentSeq}`,
    toastMessage: t(
      mode === "replace" ? "composer.mdDialog.replacedToast" : "composer.mdDialog.insertedToast",
      { name: found.fileName },
    ),
  };
};

/**
 * Shared pure transition when a dropped/attached image or workspace media file
 * finishes Peal's signed upload pipeline.
 */
export const applyUploadedBlogFile = (
  state: BlogMediaState,
  detail: {
    readonly assetId: MediaAssetId;
    readonly kind: "image" | "file";
    readonly fileName: string;
    readonly byteSize: number;
    readonly contentType: string;
    readonly replacePos: number | null;
  },
) => {
  const nextSeq = state.nextLocalSeq + 1;
  if (detail.kind === "image") {
    const nextImgSeq = (state.pendingInsertImage?.seq ?? 0) + 1;
    return {
      patch: {
        pendingUpload: null,
        nextLocalSeq: nextSeq,
        pendingInsertImage: {
          seq: nextImgSeq,
          assetId: detail.assetId,
          alt: "",
          ...(detail.replacePos !== null ? { replacePos: detail.replacePos } : {}),
        },
      },
      toast: null,
    };
  }
  return {
    patch: {
      pendingUpload: null,
      nextLocalSeq: nextSeq,
      attachments: [
        ...state.attachments,
        {
          _tag: "MediaFile" as const,
          id: `att-${nextSeq}`,
          assetId: detail.assetId,
          fileName: detail.fileName,
          byteSize: detail.byteSize,
          contentType: detail.contentType,
        },
      ],
    },
    toast: {
      id: `blog-att-${nextSeq}`,
      message: t("composer.mdDialog.attachedToast", { name: detail.fileName }),
    },
  };
};

export const RegisterLocalBlogFileCommand = Command.make(
  "peal/blog-media/RegisterLocalFile",
  { args: { file: Schema.instanceOf(File) } },
  ({ file }) =>
    Effect.sync(() => {
      const handle = SecureRandom.uuidV4Unsafe();
      registerPendingUploadFile(handle, file);
      return {
        handle,
        fileName: file.name || "attachment",
        contentType: file.type || "application/octet-stream",
        byteSize: file.size,
      };
    }),
);

export const ReadLocalTextFileCommand = Command.make(
  "peal/blog-media/ReadLocalTextFile",
  { args: { handle: Schema.String } },
  ({ handle }) =>
    Effect.gen(function* () {
      const file = getPendingUploadFile(handle);
      releasePendingUploadFile(handle);
      if (file === undefined) {
        return { _tag: "Error" as const, message: t("composer.attach.readFailed") };
      }
      if (file.size > MAX_TEXT_FILE_BYTES) {
        return { _tag: "Error" as const, message: t("composer.attach.fileTooLarge") };
      }
      const text = yield* Effect.tryPromise({
        try: () => file.text(),
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => null));
      if (text === null) {
        return { _tag: "Error" as const, message: t("composer.attach.readFailed") };
      }

      return { _tag: "Read" as const, textContent: text };
    }),
);

export const ReleaseBlogFileHandleCommand = Command.make(
  "peal/blog-media/ReleaseFileHandle",
  { args: { handle: Schema.String } },
  ({ handle }) => Effect.sync(() => releasePendingUploadFile(handle)),
);

/**
 * Classifies a dropped or picked browser file for the Blog WYSIWYG composer.
 */
export const classifyBlogFile = (
  fileName: string,
  contentType: string,
): "markdown" | "image" | "media" | "unsupported" => {
  if (isMarkdownFile(fileName, contentType)) {
    return "markdown";
  }
  const recognized = contentTypeOf(contentType);
  if (recognized !== undefined) {
    return kindOf(recognized) === "image" ? "image" : "media";
  }
  const lower = fileName.trim().toLowerCase();
  if (/\.(?:png|jpe?g|gif|webp)$/u.test(lower)) {
    return "image";
  }
  if (/\.(?:pdf|mp4|mov|mp3|m4a|wav)$/u.test(lower)) {
    return "media";
  }
  return "unsupported";
};

export const normalizedUploadContentType = (fileName: string, contentType: string): string => {
  const recognized = contentTypeOf(contentType);
  if (recognized !== undefined) {
    return recognized;
  }
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".gif")) {
    return "image/gif";
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".pdf")) {
    return "application/pdf";
  }
  if (lower.endsWith(".mp4")) {
    return "video/mp4";
  }
  if (lower.endsWith(".mov")) {
    return "video/quicktime";
  }
  if (lower.endsWith(".mp3")) {
    return "audio/mpeg";
  }
  if (lower.endsWith(".m4a")) {
    return "audio/mp4";
  }
  if (lower.endsWith(".wav")) {
    return "audio/wav";
  }
  return contentType || "application/octet-stream";
};

// ---------------------------------------------------------------------------
// Headless signed URL resolver for WYSIWYG inline body images
// ---------------------------------------------------------------------------

const ArticleAssetUrlResolverMsg = UiSchema.TaggedEnum({
  Resolved: { url: Schema.String },
});

const ArticleAssetUrlResolverEvents = UiSchema.TaggedEnum({
  Resolved: { assetId: MediaAssetId, url: Schema.String },
});

/**
 * Zero-DOM keyed query bridge that resolves `MediaUI.Download` for one inline
 * article image asset and emits its validated URL up to the composer so
 * `<peal-tiptap-editor>` renders the live WYSIWYG image immediately.
 */
export const ArticleAssetUrlResolver = Html.component({
  name: "ArticleAssetUrlResolver",
  restore: false,
  props: Schema.Struct({ assetId: MediaAssetId }),
  model: Schema.NullOr(Schema.String),
  message: ArticleAssetUrlResolverMsg,
  events: ArticleAssetUrlResolverEvents,
  queries: {
    download: {
      query: MediaUI.Download,
      args: ({ props }) => ({ input: { assetId: props.assetId } }),
      restore: false,
      onChange: (result) => {
        const val = Option.getOrUndefined(AsyncResult.value(result));
        const safeUrl = val === undefined ? null : webAddress(val.download.url);
        return safeUrl === null ? undefined : ArticleAssetUrlResolverMsg.Resolved({ url: safeUrl });
      },
    },
  },
}).make({
  init: () => null,
  update: {
    Resolved: ($, { url }) =>
      $.model === url
        ? $.model
        : $.set(url).emit(
            ArticleAssetUrlResolverEvents.Resolved({ assetId: $.props.assetId, url }),
          ),
  },
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

// ---------------------------------------------------------------------------
// WYSIWYG Blog Cover Banner & Read-Only Body Image Figure
// ---------------------------------------------------------------------------

const BlogCoverBannerEvents = UiSchema.TaggedEnum({
  RequestedReplace: {},
  RequestedRemove: {},
});

const BlogCoverBannerMsg = UiSchema.TaggedEnum({
  ReplacePressed: {},
  RemovePressed: {},
});

/**
 * Full-width WYSIWYG cover hero displayed above the article title, backed by
 * `MediaUI.Download` with floating top-right replace/remove actions on hover.
 */
export const BlogCoverBanner = Html.component({
  name: "BlogCoverBanner",
  restore: false,
  props: Schema.Struct({
    assetId: MediaAssetId,
    editable: Schema.Boolean,
    compact: Schema.optionalKey(Schema.Boolean),
  }),
  model: Schema.Null,
  message: BlogCoverBannerMsg,
  events: BlogCoverBannerEvents,
  queries: {
    download: {
      query: MediaUI.Download,
      args: ({ props }) => ({ input: { assetId: props.assetId } }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {
    ReplacePressed: ($) => $.emit(BlogCoverBannerEvents.RequestedReplace()),

    RemovePressed: ($) => $.emit(BlogCoverBannerEvents.RequestedRemove()),
  },
  view: (h) => {
    const val = Option.getOrUndefined(AsyncResult.value(h.queries.download));
    const safeUrl = val === undefined ? null : webAddress(val.download.url);
    const heightClass = h.props.compact === true ? "h-[150px]" : "h-[220px] tablet:h-[260px]";

    return h.div
      .class(
        cn(
          "group border-hairline bg-surface-subtle relative w-full overflow-hidden rounded-[10px] border-[0.5px]",
          heightClass,
        ),
      )
      .children(
        safeUrl !== null
          ? h.img
              .attrs({
                src: safeUrl,
                alt: t("composer.media.coverLabel"),
                loading: "lazy",
              })
              .class("size-full object-cover")
          : h.div
              .class("flex size-full items-center justify-center gap-1.5 text-xs text-ink-tertiary")
              .children(
                icon(h, ImageIcon, { class: "size-4 opacity-60" }),
                h.span.children(t("composer.image.loading")),
              ),
        h.props.editable &&
          h.div
            .class(
              "absolute top-2.5 right-2.5 inline-flex items-center gap-0.5 rounded-full " +
                "border-[0.5px] border-overlay bg-surface-overlay/90 p-0.5 shadow-popover " +
                "backdrop-blur-xs opacity-0 transition-opacity duration-110 " +
                "group-hover:opacity-100 group-focus-within:opacity-100",
            )
            .children(
              h.button
                .attrs({
                  type: "button",
                  "aria-label": t("composer.cover.replace"),
                  title: t("composer.cover.replace"),
                })
                .class(
                  "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 " +
                    "bg-transparent px-2 text-[11px] font-medium text-ink-secondary " +
                    "transition-colors hover:bg-surface-overlay-active hover:text-ink-primary",
                )
                .on("click", BlogCoverBannerMsg.ReplacePressed())
                .children(
                  icon(h, RefreshCw, { class: "size-3" }),
                  h.span.children(t("composer.cover.replace")),
                ),
              h.button
                .attrs({
                  type: "button",
                  "aria-label": t("composer.cover.remove"),
                  title: t("composer.cover.remove"),
                })
                .class(
                  "inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 " +
                    "bg-transparent text-ink-secondary transition-colors " +
                    "hover:bg-danger-soft hover:text-danger-text",
                )
                .on("click", BlogCoverBannerMsg.RemovePressed())
                .children(icon(h, Trash2, { class: "size-3" })),
            ),
      );
  },
});

/**
 * WYSIWYG read-only `<figure>` rendering inline `image` blocks in published or
 * scheduled articles, backed by `MediaUI.Download`.
 */
export const ArticleBodyImage = Html.component({
  name: "ArticleBodyImage",
  restore: false,
  props: Schema.Struct({
    assetId: MediaAssetId,
    alt: Schema.String,
  }),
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
    const captionText = h.props.alt.trim();

    return h.figure.class("m-0 my-2 flex flex-col items-center gap-1.5").children(
      h.div
        .class(
          cn(
            "border-hairline bg-surface-subtle overflow-hidden rounded-[10px] border-[0.5px]",
            safeUrl !== null ? "inline-flex max-w-full" : "flex w-full",
          ),
        )
        .children(
          safeUrl !== null
            ? h.img
                .attrs({
                  src: safeUrl,
                  alt: captionText || shortEntityCode(h.props.assetId),
                  loading: "lazy",
                })
                .class("block h-auto w-auto max-h-[480px] max-w-full object-contain")
            : h.div
                .class(
                  "flex h-[160px] w-full items-center justify-center text-xs text-ink-tertiary",
                )
                .children(t("composer.image.loading")),
        ),
      captionText !== "" &&
        h.figcaption.class("text-center text-xs text-ink-tertiary").children(captionText),
    );
  },
});

// ---------------------------------------------------------------------------
// Command-palette dialog for Markdown / text file attachments
// ---------------------------------------------------------------------------

interface MarkdownOptionDef {
  readonly id: MarkdownAction;
  readonly labelKey: MessageKey;
  readonly keywords: string;
  readonly glyph: typeof Paperclip;
}

const MARKDOWN_OPTIONS: ReadonlyArray<MarkdownOptionDef> = [
  {
    id: "keep",
    labelKey: "composer.mdDialog.keepAttachment",
    keywords: "keep attachment attach file card",
    glyph: Paperclip,
  },
  {
    id: "insert",
    labelKey: "composer.mdDialog.insertHere",
    keywords: "insert file contents here cursor append",
    glyph: FilePlus2,
  },
  {
    id: "replace",
    labelKey: "composer.mdDialog.replaceDocument",
    keywords: "replace document body overwrite file contents",
    glyph: FileText,
  },
];

const filterMarkdownOptions = (query: string): ReadonlyArray<MarkdownOptionDef> => {
  const normalized = query.trim().toLowerCase();
  if (normalized === "") {
    return MARKDOWN_OPTIONS;
  }
  return MARKDOWN_OPTIONS.filter((opt) => {
    const label = t(opt.labelKey).toLowerCase();
    return label.includes(normalized) || opt.keywords.includes(normalized);
  });
};

const MarkdownAttachmentDialogProps = Schema.Struct({
  file: Schema.NullOr(PendingMarkdownFileSchema),
  documentTitle: Schema.String,
});

const MarkdownAttachmentDialogModel = Schema.Struct({
  query: Schema.String,
  activeIndex: Schema.Int,
});

const MarkdownAttachmentDialogMsg = UiSchema.TaggedEnum({
  ChangedQuery: { value: Schema.String },
  KeyPressed: { key: Schema.String },
  Picked: { action: MarkdownActionSchema },
  Dismissed: {},
});

const MarkdownAttachmentDialogEvents = UiSchema.TaggedEnum({
  Chosen: { action: MarkdownActionSchema },
  Dismissed: {},
});

/**
 * Command-palette modal presented whenever a `.md` / `.txt` file is dropped or
 * attached in the Blog composer, offering the three actions:
 * 1. Keep as attachment
 * 2. Insert file contents here
 * 3. Replace document with file contents
 */
export const MarkdownAttachmentDialog = Html.component({
  name: "MarkdownAttachmentDialog",
  restore: false,
  props: MarkdownAttachmentDialogProps,
  model: MarkdownAttachmentDialogModel,
  message: MarkdownAttachmentDialogMsg,
  events: MarkdownAttachmentDialogEvents,
}).make({
  init: () => ({ query: "", activeIndex: 0 }),
  update: {
    ChangedQuery: ($, { value }) => $.evolve({ query: value, activeIndex: 0 }),

    KeyPressed: ($, { key }) => {
      const items = filterMarkdownOptions($.model.query);
      if (key === "Escape") {
        return $.set({ query: "", activeIndex: 0 }).emit(
          MarkdownAttachmentDialogEvents.Dismissed(),
        );
      }
      if (items.length === 0) {
        return $.model;
      }
      if (key === "ArrowDown") {
        return $.evolve({ activeIndex: ($.model.activeIndex + 1) % items.length });
      }
      if (key === "ArrowUp") {
        return $.evolve({
          activeIndex: ($.model.activeIndex - 1 + items.length) % items.length,
        });
      }
      if (key === "Enter") {
        const picked = items[$.model.activeIndex] ?? items[0];
        if (picked !== undefined) {
          return $.set({ query: "", activeIndex: 0 }).emit(
            MarkdownAttachmentDialogEvents.Chosen({ action: picked.id }),
          );
        }
      }
      return $.model;
    },

    Picked: ($, { action }) =>
      $.set({ query: "", activeIndex: 0 }).emit(MarkdownAttachmentDialogEvents.Chosen({ action })),

    Dismissed: ($) =>
      $.set({ query: "", activeIndex: 0 }).emit(MarkdownAttachmentDialogEvents.Dismissed()),
  },
  view: (h, model) => {
    const file = h.props.file;
    const open = file !== null;
    const filtered = filterMarkdownOptions(model.query);
    const contextTitle = h.props.documentTitle.trim() || t("blogs.untitled");

    return Dialog(h, {
      key: "markdown-attachment-dialog",
      props: { open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => MarkdownAttachmentDialogMsg.Dismissed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog, { subtle: true, class: "z-[90]" }),
          DialogViewport(h, dialog, { align: "top", class: "z-[90]" }).children(
            DialogPopup(h, dialog, {
              variant: "palette",
              class: "max-w-[600px] rounded-[12px]",
            }).children(
              // Hidden accessible title for screen readers
              DialogTitle(h, dialog, { class: "sr-only" }).children(t("composer.mdDialog.title")),

              // Top context chip + file pill
              h.div
                .class("flex items-center justify-between gap-2 px-3.5 pt-3 pb-1")
                .children(
                  h.span
                    .class(
                      "inline-flex max-w-[340px] items-center gap-1.5 rounded-[6px] " +
                        "bg-surface-overlay-control px-2 py-0.5 text-[11.5px] font-medium text-ink-secondary",
                    )
                    .children(
                      h.span
                        .class("text-ink-tertiary")
                        .children(t("composer.mdDialog.contextPrefix")),
                      h.span.attr("aria-hidden", "true").class("text-ink-quaternary").children("·"),
                      h.span.class("truncate text-ink-primary").children(contextTitle),
                    ),
                  file !== null &&
                    h.span
                      .class("truncate text-[11px] text-ink-tertiary tabular-nums")
                      .children(`${file.fileName} · ${formatAttachmentBytes(file.byteSize)}`),
                ),

              // Filter / search input
              h.div.class("border-b-[0.5px] border-hairline px-3.5 py-1.5").children(
                Input(h, {
                  props: { value: model.query },
                  onUpdate: ({ value }) => MarkdownAttachmentDialogMsg.ChangedQuery({ value }),
                  class:
                    "h-8 w-full border-0 bg-transparent px-0 text-[14px] text-ink-primary " +
                    "placeholder:text-ink-tertiary shadow-none focus-visible:border-0 focus-visible:outline-none",
                })
                  .attrs({
                    type: "text",
                    name: "markdown-action-filter",
                    placeholder: t("composer.mdDialog.searchPlaceholder"),
                    "aria-label": t("composer.mdDialog.title"),
                    autofocus: "",
                  })
                  .on("keydown", (event) =>
                    event.key === "ArrowDown" ||
                    event.key === "ArrowUp" ||
                    event.key === "Enter" ||
                    event.key === "Escape"
                      ? MarkdownAttachmentDialogMsg.KeyPressed({ key: event.key })
                      : undefined,
                  ),
              ),

              // Action rows
              h.div
                .attrs({ role: "listbox", "aria-label": t("composer.mdDialog.title") })
                .class("flex flex-col p-1.5")
                .children(
                  ...filtered.map((opt, idx) => {
                    const active = idx === model.activeIndex;
                    return h.button
                      .key(`md-opt-${opt.id}`)
                      .attrs({
                        type: "button",
                        role: "option",
                        "aria-selected": active ? "true" : "false",
                      })
                      .class(
                        cn(
                          "flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-[7px] " +
                            "border-0 px-3 text-left text-[13px] font-medium transition-colors duration-100",
                          active
                            ? "bg-surface-overlay-active text-ink-primary"
                            : "text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary bg-transparent",
                        ),
                      )
                      .on("click", MarkdownAttachmentDialogMsg.Picked({ action: opt.id }))
                      .children(
                        icon(h, opt.glyph, {
                          class: cn(
                            "size-4 shrink-0",
                            active ? "text-ink-primary" : "text-ink-tertiary",
                          ),
                        }),
                        h.span.children(t(opt.labelKey)),
                      );
                  }),
                ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});

// ---------------------------------------------------------------------------
// File attachment card stack (52px full-width editorial cards)
// ---------------------------------------------------------------------------

const MediaAttachmentOpenLink = Html.component({
  name: "MediaAttachmentOpenLink",
  restore: false,
  props: Schema.Struct({ assetId: MediaAssetId }),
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
    if (safeUrl === null) {
      return h.span.attr("aria-hidden", "true").class("hidden");
    }
    return h.a
      .attrs({
        href: safeUrl,
        target: "_blank",
        rel: "noopener noreferrer",
        "aria-label": t("composer.attach.openFile"),
        title: t("composer.attach.openFile"),
      })
      .class(
        "inline-flex size-6 items-center justify-center rounded-full text-ink-tertiary " +
          "transition-colors hover:bg-surface-active hover:text-ink-primary",
      )
      .children(icon(h, ExternalLink, { class: "size-3.5" }));
  },
});

const attachmentGlyphFor = (fileName: string, contentType: string) => {
  if (isMarkdownFile(fileName, contentType)) {
    return FileCode2;
  }
  const recognized = contentTypeOf(contentType);
  if (recognized !== undefined) {
    const kind = kindOf(recognized);
    if (kind === "video") {
      return Film;
    }
    if (kind === "audio") {
      return Music;
    }
    if (kind === "image") {
      return ImageIcon;
    }
  }
  return FileText;
};

/**
 * Renders full-width `52px` file attachment cards matching the calm editorial
 * document aesthetic, plus an inline uploading card while a file upload is in
 * flight.
 */
export const BlogAttachmentList = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly attachments: ReadonlyArray<BlogAttachment>;
    readonly uploading: PendingBlogUpload | null;
    readonly onInsertTextAttachment?: ((attachmentId: string) => Msg) | undefined;
    readonly onReplaceWithTextAttachment?: ((attachmentId: string) => Msg) | undefined;
    readonly onRemove?: ((attachmentId: string) => Msg) | undefined;
    readonly disabled?: boolean | undefined;
  },
) => {
  if (options.attachments.length === 0 && options.uploading === null) {
    return undefined;
  }

  return h.div.class("flex flex-col gap-2 pt-1").children(
    options.uploading !== null &&
      h.div
        .key(`blog-uploading-${options.uploading.seq}`)
        .class(
          "flex h-[52px] items-center justify-between gap-3 rounded-[10px] " +
            "border-[0.5px] border-hairline bg-surface-subtle px-3.5",
        )
        .children(
          h.div
            .class("flex min-w-0 items-center gap-3")
            .children(
              icon(h, LoaderCircle, { class: "size-4 shrink-0 animate-spin text-brand" }),
              h.div
                .class("flex min-w-0 flex-col")
                .children(
                  h.span
                    .class("truncate text-[13px] font-medium leading-tight text-ink-primary")
                    .children(options.uploading.fileName),
                  h.span
                    .class("text-[11px] leading-tight text-ink-tertiary tabular-nums")
                    .children(
                      `${t("composer.media.uploading")} · ${formatAttachmentBytes(options.uploading.byteSize)}`,
                    ),
                ),
            ),
        ),

    ...options.attachments.map((item) => {
      const glyph = attachmentGlyphFor(item.fileName, item.contentType);
      return h.div
        .key(`blog-att-${item.id}`)
        .class(
          "group flex h-[52px] items-center justify-between gap-3 rounded-[10px] " +
            "border-[0.5px] border-hairline bg-surface-subtle px-3.5 " +
            "transition-colors duration-110 hover:border-subtle",
        )
        .children(
          h.div
            .class("flex min-w-0 items-center gap-3")
            .children(
              icon(h, glyph, { class: "size-4 shrink-0 text-ink-tertiary" }),
              h.div
                .class("flex min-w-0 flex-col")
                .children(
                  h.span
                    .class("truncate text-[13px] font-medium leading-tight text-ink-primary")
                    .children(item.fileName),
                  h.span
                    .class("text-[11px] leading-tight text-ink-tertiary tabular-nums")
                    .children(formatAttachmentBytes(item.byteSize)),
                ),
            ),
          h.div
            .class(
              "flex shrink-0 items-center gap-1 opacity-100 transition-opacity duration-110 " +
                "tablet:opacity-0 tablet:group-hover:opacity-100 tablet:group-focus-within:opacity-100",
            )
            .children(
              item._tag === "TextFile" &&
                options.disabled !== true &&
                options.onInsertTextAttachment !== undefined &&
                h.button
                  .attrs({
                    type: "button",
                    "aria-label": t("composer.attach.insertContents"),
                    title: t("composer.attach.insertContents"),
                  })
                  .class(
                    "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-[0.5px] " +
                      "border-hairline bg-canvas px-2 text-[11px] font-medium text-ink-secondary " +
                      "transition-colors hover:bg-surface-active hover:text-ink-primary",
                  )
                  .on("click", options.onInsertTextAttachment(item.id))
                  .children(
                    icon(h, FilePlus2, { class: "size-3" }),
                    h.span.children(t("composer.attach.insertContents")),
                  ),
              item._tag === "TextFile" &&
                options.disabled !== true &&
                options.onReplaceWithTextAttachment !== undefined &&
                h.button
                  .attrs({
                    type: "button",
                    "aria-label": t("composer.attach.replaceDocument"),
                    title: t("composer.attach.replaceDocument"),
                  })
                  .class(
                    "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-[0.5px] " +
                      "border-hairline bg-canvas px-2 text-[11px] font-medium text-ink-secondary " +
                      "transition-colors hover:bg-surface-active hover:text-ink-primary",
                  )
                  .on("click", options.onReplaceWithTextAttachment(item.id))
                  .children(
                    icon(h, FileText, { class: "size-3" }),
                    h.span.children(t("composer.attach.replaceDocument")),
                  ),
              item._tag === "MediaFile" &&
                MediaAttachmentOpenLink(h, {
                  key: `att-open-${item.id}`,
                  props: { assetId: item.assetId },
                }),
              options.disabled !== true &&
                options.onRemove !== undefined &&
                h.button
                  .attrs({
                    type: "button",
                    "aria-label": t("composer.attach.remove"),
                    title: t("composer.attach.remove"),
                  })
                  .class(
                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 " +
                      "bg-transparent text-ink-tertiary transition-colors " +
                      "hover:bg-danger-soft hover:text-danger-text",
                  )
                  .on("click", options.onRemove(item.id))
                  .children(icon(h, X, { class: "size-3.5" })),
            ),
        );
    }),
  );
};

// ---------------------------------------------------------------------------
// Headless signed uploader for dropped/pasted images & attached files
// ---------------------------------------------------------------------------

const NewBlogAssetIdCommand = Command.make("peal/blog-media/NewAssetId", {}, () =>
  Effect.sync(() => MediaAssetId.make(SecureRandom.uuidV4Unsafe())),
);

const InvalidateBlogTargetCommand = Command.make(
  "peal/blog-media/InvalidateTarget",
  { args: { assetId: MediaAssetId } },
  ({ assetId }) => MediaUI.Target.invalidate({ input: { assetId } }),
);

const InvalidateBlogMediaListCommand = Command.make("peal/blog-media/InvalidateList", {}, () =>
  Effect.all(
    [MediaUI.List.invalidate({ input: { kind: "image" } }), MediaUI.List.invalidate({ input: {} })],
    { concurrency: "unbounded", discard: true },
  ),
);

const BlogTargetFetcherMsg = UiSchema.TaggedEnum({
  TargetUpdated: {
    target: Schema.NullOr(UploadTarget),
    partsNotOpen: Schema.Boolean,
    failed: Schema.Boolean,
  },
  RetryTick: {},
});

const BlogTargetFetcherEvents = UiSchema.TaggedEnum({
  Resolved: { target: UploadTarget },
  Failed: { message: Schema.String },
});

const BlogTargetFetcher = Html.component({
  name: "BlogTargetFetcher",
  restore: false,
  props: Schema.Struct({ assetId: MediaAssetId }),
  model: Schema.Struct({
    emitted: Schema.Boolean,
    retrying: Schema.Boolean,
    retries: Schema.Int,
  }),
  message: BlogTargetFetcherMsg,
  events: BlogTargetFetcherEvents,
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
            return BlogTargetFetcherMsg.TargetUpdated({
              target: null,
              partsNotOpen: true,
              failed: false,
            });
          }
          return BlogTargetFetcherMsg.TargetUpdated({
            target: null,
            partsNotOpen: false,
            failed: true,
          });
        }
        const value = Option.getOrUndefined(AsyncResult.value(result));
        return value === undefined
          ? undefined
          : BlogTargetFetcherMsg.TargetUpdated({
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
          Subscription.make("blog-media-target-retry", `${props.assetId}:${model.retries}`, () =>
            Stream.fromEffect(
              Effect.sleep("500 millis").pipe(Effect.as(BlogTargetFetcherMsg.RetryTick())),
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
          BlogTargetFetcherEvents.Resolved({ target }),
        );
      }
      if (partsNotOpen) {
        if ($.model.retries >= MAX_UPLOAD_TARGET_RETRIES) {
          return $.evolve({ emitted: true, retrying: false }).emit(
            BlogTargetFetcherEvents.Failed({ message: t("media.upload.failed") }),
          );
        }
        return $.evolve({ retrying: true });
      }
      if (failed) {
        return $.evolve({ emitted: true, retrying: false }).emit(
          BlogTargetFetcherEvents.Failed({ message: t("media.upload.failed") }),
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
      }).run(InvalidateBlogTargetCommand.make({ assetId: $.props.assetId }).pipe(Command.asNoop));
    },
  },
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const BlogFileUploaderMsg = UiSchema.TaggedEnum({
  Started: {},
  PreparedAssetId: { assetId: MediaAssetId },
  Declared: { assetId: MediaAssetId },
  TargetResolved: { target: UploadTarget },
  BytesUploaded: {},
  Completed: { assetId: MediaAssetId },
  Failed: { message: Schema.String },
});

const BlogFileUploaderEvents = UiSchema.TaggedEnum({
  Completed: {
    assetId: MediaAssetId,
    kind: Schema.Literals(["image", "file"]),
    fileName: Schema.String,
    byteSize: Schema.Int,
    contentType: Schema.String,
    replacePos: Schema.NullOr(Schema.Int),
  },
  Failed: { message: Schema.String },
});

/**
 * Keyed headless uploader (`key = upload-${upload.seq}`) that drives Peal's
 * signed media upload pipeline for dropped/pasted images or attached files.
 */
export const BlogFileUploader = Html.component({
  name: "BlogFileUploader",
  restore: false,
  props: Schema.Struct({
    workspaceId: WorkspaceId,
    upload: PendingBlogUploadSchema,
  }),
  model: Schema.Struct({
    stage: Schema.Literals(["init", "declaring", "signing", "uploading", "completing", "done"]),
    assetId: Schema.NullOr(MediaAssetId),
  }),
  message: BlogFileUploaderMsg,
  events: BlogFileUploaderEvents,
}).make({
  init: () => ({ stage: "init" as const, assetId: null }),
  subscriptions: ({ model, props }) => {
    const subs: Array<Subscription.Subscription<typeof BlogFileUploaderMsg.Type>> = [
      Subscription.make("blog-upload-release", props.upload.handle, () =>
        Stream.never.pipe(
          Stream.ensuring(Effect.sync(() => releasePendingUploadFile(props.upload.handle))),
        ),
      ),
    ];
    if (model.stage === "init") {
      subs.push(
        Subscription.make("blog-upload-kickoff", `${props.upload.seq}`, () =>
          Stream.succeed(BlogFileUploaderMsg.Started()),
        ),
      );
    }
    return subs;
  },
  update: {
    Started: ($) => {
      if ($.model.stage !== "init") {
        return $.model;
      }
      return $.evolve({ stage: "declaring" }).run(
        NewBlogAssetIdCommand.make({}).pipe(
          Command.map((assetId) => BlogFileUploaderMsg.PreparedAssetId({ assetId })),
        ),
      );
    },

    PreparedAssetId: ($, { assetId }) =>
      $.run(
        MediaUI.CreateUpload.make({
          input: {
            assetId,
            workspaceId: $.props.workspaceId,
            contentType: $.props.upload.contentType,
            byteSize: $.props.upload.byteSize,
            ...(($.props.upload.fileName ?? "") !== ""
              ? { fileName: $.props.upload.fileName }
              : {}),
            aiGenerated: false,
          },
        }).pipe(
          Command.match({
            onSuccess: () => BlogFileUploaderMsg.Declared({ assetId }),
            onFailure: () => BlogFileUploaderMsg.Failed({ message: t("media.upload.failed") }),
          }),
        ),
      ),

    Declared: ($, { assetId }) => $.evolve({ stage: "signing", assetId }),

    TargetResolved: ($, { target }) =>
      $.evolve({ stage: "uploading" }).run(
        UploadSignedTargetCommand.make({
          uploadHandle: $.props.upload.handle,
          target,
        }).pipe(
          Command.map((res) =>
            res._tag === "Uploaded"
              ? BlogFileUploaderMsg.BytesUploaded()
              : BlogFileUploaderMsg.Failed({ message: res.message }),
          ),
        ),
      ),

    BytesUploaded: ($) => {
      const assetId = $.model.assetId;
      if (assetId === null) {
        return $.evolve({ stage: "done" }).emit(
          BlogFileUploaderEvents.Failed({ message: t("media.upload.failed") }),
        );
      }
      return $.evolve({ stage: "completing" }).run(
        MediaUI.CompleteUpload.make({
          input: { assetId, workspaceId: $.props.workspaceId },
        }).pipe(
          Command.match({
            onSuccess: () => BlogFileUploaderMsg.Completed({ assetId }),
            onFailure: () => BlogFileUploaderMsg.Failed({ message: t("media.upload.failed") }),
          }),
        ),
      );
    },

    Completed: ($, { assetId }) =>
      $.evolve({ stage: "done" })
        .run(InvalidateBlogMediaListCommand.make({}).pipe(Command.asNoop))
        .emit(
          BlogFileUploaderEvents.Completed({
            assetId,
            kind: $.props.upload.kind,
            fileName: $.props.upload.fileName,
            byteSize: $.props.upload.byteSize,
            contentType: $.props.upload.contentType,
            replacePos: $.props.upload.replacePos,
          }),
        ),

    Failed: ($, { message }) =>
      $.evolve({ stage: "done" }).emit(BlogFileUploaderEvents.Failed({ message })),
  },
  view: (h, model) =>
    h.span
      .attr("aria-hidden", "true")
      .class("hidden")
      .children(
        model.stage === "signing" &&
          model.assetId !== null &&
          BlogTargetFetcher(h, {
            key: `blog-target-${model.assetId}`,
            props: { assetId: model.assetId },
            onEmit: {
              Resolved: ({ target }) => BlogFileUploaderMsg.TargetResolved({ target }),
              Failed: ({ message }) => BlogFileUploaderMsg.Failed({ message }),
            },
          }),
      ),
});

// ---------------------------------------------------------------------------
// Compact Attach File popover (supports .md, .txt, .pdf, images, video, audio)
// ---------------------------------------------------------------------------

const BlogAttachFilePopoverMsg = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedFile: { file: Schema.instanceOf(File) },
  FileRegistered: {
    handle: Schema.String,
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
  },
});

const BlogAttachFilePopoverEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedFile: {
    handle: Schema.String,
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
  },
});

const ATTACH_ACCEPT_ATTR =
  ".md,.markdown,.mdx,.txt,text/markdown,text/plain,image/jpeg,image/png,image/gif,image/webp,application/pdf,video/mp4,video/quicktime,audio/mpeg,audio/mp4,audio/wav";

/**
 * Compact `24×24` paperclip trigger + popover opened by `/attach` or directly
 * from the Blog canvas toolbar, letting authors choose Markdown (`.md`), text,
 * PDF, image, video, or audio files from their computer.
 */
export const BlogAttachFilePopover = Html.component({
  name: "BlogAttachFilePopover",
  restore: false,
  props: Schema.Struct({
    open: Schema.Boolean,
    inputId: Schema.String,
    disabled: Schema.optionalKey(Schema.Boolean),
  }),
  model: Schema.Null,
  message: BlogAttachFilePopoverMsg,
  events: BlogAttachFilePopoverEvents,
}).make({
  init: () => null,
  update: {
    RequestedOpen: ($) =>
      $.props.disabled === true ? $.model : $.emit(BlogAttachFilePopoverEvents.RequestedOpen()),

    RequestedClose: ($) => $.emit(BlogAttachFilePopoverEvents.RequestedClose()),

    PickedFile: ($, { file }) =>
      $.run(
        RegisterLocalBlogFileCommand.make({ file }).pipe(
          Command.map((registered) => BlogAttachFilePopoverMsg.FileRegistered(registered)),
        ),
      ),

    FileRegistered: ($, detail) =>
      $.emit(BlogAttachFilePopoverEvents.PickedFile(detail)).emit(
        BlogAttachFilePopoverEvents.RequestedClose(),
      ),
  },
  view: (h) =>
    Popover(h, {
      key: `blog-attach-popover-${h.props.inputId}`,
      props: {
        open: h.props.open,
        side: "bottom",
        align: "start",
        sideOffset: 6,
      },
      onEmit: {
        RequestedOpen: () => BlogAttachFilePopoverMsg.RequestedOpen(),
        RequestedClose: () => BlogAttachFilePopoverMsg.RequestedClose(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          popover
            .trigger({
              element: h.button
                .attrs({
                  type: "button",
                  "aria-label": t("composer.attach.button"),
                  title: t("composer.attach.button"),
                  disabled: h.props.disabled === true ? "" : undefined,
                })
                .class(
                  cn(
                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-full " +
                      "text-ink-tertiary border-[0.5px] border-transparent bg-transparent " +
                      "transition-[background-color,border-color,color] duration-120 " +
                      "hover:bg-surface-overlay-active hover:text-ink-primary " +
                      "disabled:cursor-not-allowed disabled:opacity-45",
                    h.props.open && "border-brand/60 bg-surface-overlay-active text-ink-primary",
                  ),
                ),
            })
            .children(icon(h, Paperclip, { class: "size-3.5 shrink-0" })),

          popover.mounted &&
            PopoverPortal(h, popover)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, {
                  size: "filter",
                  class: "w-[272px] rounded-[12px] p-2.5",
                }).children(
                  h.label
                    .class(
                      "flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 " +
                        "rounded-[8px] border-[0.5px] border-dashed border-control bg-canvas px-2.5 " +
                        "text-[12px] font-medium text-ink-primary transition-colors duration-100 " +
                        "hover:border-brand/60 hover:bg-surface-overlay-active",
                    )
                    .children(
                      icon(h, Upload, { class: "size-3.5 shrink-0 text-ink-secondary" }),
                      h.span.children(t("composer.attach.chooseFile")),
                      h.input
                        .attrs({
                          id: h.props.inputId,
                          name: h.props.inputId,
                          type: "file",
                          accept: ATTACH_ACCEPT_ATTR,
                        })
                        .value("")
                        .class("sr-only")
                        .on("change", ({ files }) => {
                          const picked = files[0];
                          return picked === undefined
                            ? undefined
                            : BlogAttachFilePopoverMsg.PickedFile({ file: picked });
                        }),
                    ),
                  h.p
                    .class("m-0 mt-2 text-center text-[11px] leading-snug text-ink-tertiary")
                    .children(t("composer.attach.hint")),
                ),
              ),
            ),
        ),
    }),
});
