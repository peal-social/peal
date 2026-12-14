import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  CalendarClock,
  ExternalLink,
  Maximize2,
  Pencil,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
} from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { assetsOf, type Block, type Body } from "peal-domain-blogs/Article/Body";
import { SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf } from "peal-domain-blogs/Article/SiteRules";
import type { Written } from "peal-domain-blogs/Article/State";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import {
  applyMarkdownAction,
  applyPickedBlogMedia,
  applyTextAttachmentAction,
  applyUploadedBlogFile,
  ArticleAssetUrlResolver,
  ArticleBodyImage,
  BlogAttachFilePopover,
  BlogAttachmentList,
  BlogCoverBanner,
  BlogFileUploader,
  BlogMediaStateFields,
  buildPendingBlogUpload,
  classifyBlogFile,
  initialBlogMediaState,
  MarkdownActionSchema,
  MarkdownAttachmentDialog,
  ReadLocalTextFileCommand,
  ReleaseBlogFileHandleCommand,
} from "#editor/BlogMediaKit";
import {
  articleBodyPlainText,
  articleBodyWordCount,
  decodeArticleBodyJson,
  EMPTY_ARTICLE_BODY,
  encodeArticleBodyJson,
} from "#editor/body-codec";
import { evaluateBlogGuidance } from "#editor/composer-rules";
import { ComposerMediaPicker } from "#editor/ComposerMediaPicker";
import { ComposerPillPicker } from "#editor/ComposerPillPicker";
import { LazyRichEditor } from "#editor/lazy";
import { ScheduleDateTimePicker } from "#editor/ScheduleDateTimePicker";
import { StudioDocumentShell } from "#editor/StudioDocumentShell";
import { PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { platformMeta } from "#lib/platforms";
import { BlogsUI, MediaUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
} from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Badge } from "#ui/badge";
import { Button, buttonVariants } from "#ui/button";
import { Separator } from "#ui/separator";
import { Textarea } from "#ui/textarea";
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";
import {
  blogStatusMeta,
  buildArticleContent,
  decodeBlogDomainFailure,
  formatBlogDomainError,
  formatFullArticleDate,
  formatTermList,
  localBlogTimeZone,
} from "./shared.ts";

const isSiteStatus = Schema.is(SiteStatus);
const emptyBodyJson = encodeArticleBodyJson(EMPTY_ARTICLE_BODY);

const SUGGESTED_TAGS: ReadonlyArray<string> = [
  "engineering",
  "release",
  "changelog",
  "product",
  "tutorial",
  "design",
];

const SUGGESTED_CATEGORIES: ReadonlyArray<string> = [
  "Product",
  "Engineering",
  "Changelog",
  "Playbooks",
];

const ArticleLayoutSchema = Schema.Literals(["inspector", "document"]);

const ArticleInspectorProps = Schema.Struct({
  workspaceId: WorkspaceId,
  articleId: ArticleId,
  siteLabel: Schema.String,
  layout: Schema.optionalKey(ArticleLayoutSchema),
});

const PendingScheduleSchema = Schema.NullOr(
  Schema.Union([
    Schema.TaggedStruct("Now", {}),
    Schema.TaggedStruct("At", { epochMs: Schema.Finite }),
  ]),
);

const ArticleInspectorModel = Schema.Struct({
  hydratedRevision: Schema.NullOr(Schema.String),
  propertiesOpen: Schema.Boolean,
  title: Schema.String,
  excerpt: Schema.String,
  bodyJson: Schema.String,
  tags: Schema.Array(Schema.String),
  categories: Schema.Array(Schema.String),
  coverId: Schema.NullOr(MediaAssetId),
  siteStatus: SiteStatus,
  deliveryPickerOpen: Schema.Boolean,
  tagsPickerOpen: Schema.Boolean,
  categoriesPickerOpen: Schema.Boolean,
  ...BlogMediaStateFields,
  editingLive: Schema.Boolean,
  scheduleOpen: Schema.Boolean,
  schedulePickerOpen: Schema.Boolean,
  scheduleInput: Schema.String,
  pendingSchedule: PendingScheduleSchema,
  confirmDelete: Schema.Boolean,
  busyAction: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});

const ArticleInspectorMsg = UiSchema.TaggedEnum({
  SyncedArticle: {
    revisionKey: Schema.String,
    title: Schema.String,
    excerpt: Schema.String,
    bodyJson: Schema.String,
    tags: Schema.Array(Schema.String),
    categories: Schema.Array(Schema.String),
    coverId: Schema.NullOr(MediaAssetId),
    siteStatus: SiteStatus,
  },
  ToggledProperties: {},
  ChangedTitle: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedBodyJson: { value: Schema.String },
  SetDeliveryPickerOpen: { open: Schema.Boolean },
  ChangedSiteStatus: { value: SiteStatus },
  SetTagsPickerOpen: { open: Schema.Boolean },
  ToggledTag: { tag: Schema.String },
  AddedTag: { tag: Schema.String },
  SetCategoriesPickerOpen: { open: Schema.Boolean },
  ToggledCategory: { category: Schema.String },
  AddedCategory: { category: Schema.String },
  SetMediaPickerOpen: {
    open: Schema.Boolean,
    intent: Schema.optionalKey(Schema.Literals(["cover", "inline"])),
  },
  SetAttachPickerOpen: { open: Schema.Boolean },
  RequestedReplaceImage: { pos: Schema.Int },
  ResolvedMediaUrl: { assetId: MediaAssetId, url: Schema.String },
  PickedCover: { assetId: MediaAssetId },
  ClearedCover: {},
  ReceivedLocalFile: {
    handle: Schema.String,
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
  },
  MarkdownFileRead: {
    fileName: Schema.String,
    contentType: Schema.String,
    byteSize: Schema.Int,
    textContent: Schema.String,
  },
  MarkdownFileFailed: { message: Schema.String },
  ChoseMarkdownAction: { action: MarkdownActionSchema },
  DismissedMarkdownDialog: {},
  InsertedTextAttachment: { id: Schema.String },
  ReplacedWithTextAttachment: { id: Schema.String },
  RemovedAttachment: { id: Schema.String },
  FileUploadCompleted: {
    assetId: MediaAssetId,
    kind: Schema.Literals(["image", "file"]),
    fileName: Schema.String,
    byteSize: Schema.Int,
    contentType: Schema.String,
    replacePos: Schema.NullOr(Schema.Int),
  },
  FileUploadFailed: { message: Schema.String },
  ToggledEditLive: { open: Schema.Boolean },
  ToggledSchedule: { open: Schema.Boolean },
  SetSchedulePickerOpen: { open: Schema.Boolean },
  ChangedScheduleInput: { value: Schema.String },
  ToggledConfirmDelete: { open: Schema.Boolean },
  RequestedExpandDocument: {},
  RequestedCloseDocument: {},
  SavedDraft: {},
  PublishedNow: {},
  ConfirmedSchedule: {},
  Unscheduled: {},
  Retried: {},
  SubmittedLiveUpdate: {},
  Unpublished: {},
  Deleted: {},
  DraftSavedBeforeSchedule: {},
  ActionSucceeded: { action: Schema.String },
  ActionFailed: {
    action: Schema.String,
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  },
  DetectedDenial: { tag: DenialTagSchema },
});

const ArticleInspectorEvents = UiSchema.TaggedEnum({
  Deleted: { articleId: ArticleId },
  WorkspaceRevoked: { workspaceId: WorkspaceId },
  RequestedExpandDocument: { articleId: ArticleId },
  RequestedCloseDocument: {},
});

const defaultScheduleInput = (): string => {
  const future = DateTime.add(DateTime.nowUnsafe(), { days: 1 });
  const parts = DateTime.toParts(DateTime.makeZonedUnsafe(future));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:00`;
};

const toggleTerm = (list: ReadonlyArray<string>, term: string): Array<string> =>
  list.includes(term) ? list.filter((item) => item !== term) : [...list, term];

const addUniqueTerm = (list: ReadonlyArray<string>, term: string): Array<string> => {
  const clean = term.trim();
  if (clean === "" || list.some((item) => item.toLowerCase() === clean.toLowerCase())) {
    return [...list];
  }
  return [...list, clean];
};

const matchInspectorCommand = <R, A, E>(
  cmd: Command.Unmatched<A, E, R, "Effect">,
  action: string,
  onSuccessMsg: typeof ArticleInspectorMsg.Type = ArticleInspectorMsg.ActionSucceeded({ action }),
) =>
  Command.match(cmd, {
    onSuccess: () => onSuccessMsg,
    onFailure: (failure) => {
      const denial = extractDenialTagFromFailure(failure);
      return ArticleInspectorMsg.ActionFailed({
        action,
        message: formatBlogDomainError(denial, decodeBlogDomainFailure(failure)),
        denial,
      });
    },
  });

type ReadOnlyBodyService = typeof MediaUI.Download.Identifier;

const renderBlockReadOnly = <Msg>(
  h: Html.H<Msg>,
  block: Block,
  key: string,
): View.Content<Msg, ReadOnlyBodyService> =>
  Match.value(block).pipe(
    Match.withReturnType<View.Content<Msg, ReadOnlyBodyService>>(),
    Match.discriminatorsExhaustive("type")({
      heading: (b) => {
        const text = (b.content ?? []).map((n) => (n.type === "text" ? n.text : " ")).join("");
        return h.h3
          .key(key)
          .class(
            b.attrs.level === 2
              ? "m-0 text-base font-semibold tracking-tight text-ink-primary"
              : "m-0 text-sm font-semibold text-ink-primary",
          )
          .children(text);
      },
      paragraph: (b) => {
        const text = (b.content ?? []).map((n) => (n.type === "text" ? n.text : "\n")).join("");
        return h.p
          .key(key)
          .class("m-0 whitespace-pre-wrap text-[14px] leading-relaxed text-ink-secondary")
          .children(text);
      },
      horizontalRule: () => h.hr.key(key).class("my-3 border-0 border-t-[0.5px] border-hairline"),
      codeBlock: (b) =>
        h.pre
          .key(key)
          .class(
            "m-0 overflow-x-auto rounded-control border-[0.5px] border-hairline bg-canvas p-3 " +
              "font-mono text-xs text-ink-secondary",
          )
          .children((b.content ?? []).map((n) => n.text).join("")),
      blockquote: (b) =>
        h.blockquote
          .key(key)
          .class("m-0 border-l-2 border-control pl-3 text-ink-secondary")
          .children(
            ...b.content.map((child, idx) => renderBlockReadOnly(h, child, `${key}-q${idx}`)),
          ),
      bulletList: (b) =>
        h.ul
          .key(key)
          .class("m-0 list-disc space-y-1 pl-5 text-[14px] text-ink-secondary")
          .children(
            ...b.content.map((item, idx) =>
              h.li
                .key(`${key}-li${idx}`)
                .children(
                  ...item.content.map((child, cIdx) =>
                    renderBlockReadOnly(h, child, `${key}-li${idx}-${cIdx}`),
                  ),
                ),
            ),
          ),
      orderedList: (b) =>
        h.ol
          .key(key)
          .class("m-0 list-decimal space-y-1 pl-5 text-[14px] text-ink-secondary")
          .children(
            ...b.content.map((item, idx) =>
              h.li
                .key(`${key}-oi${idx}`)
                .children(
                  ...item.content.map((child, cIdx) =>
                    renderBlockReadOnly(h, child, `${key}-oi${idx}-${cIdx}`),
                  ),
                ),
            ),
          ),
      image: (b) =>
        ArticleBodyImage(h, {
          key,
          props: { assetId: b.attrs.assetId, alt: b.attrs.alt },
        }),
    }),
  );

const renderBodyReadOnly = <Msg>(
  h: Html.H<Msg>,
  body: Body,
): View.Content<Msg, ReadOnlyBodyService> =>
  h.div
    .class("flex flex-col gap-3")
    .children(...body.content.map((block, idx) => renderBlockReadOnly(h, block, `blk-${idx}`)));

const statusOfWritten = (written: Written) =>
  Match.valueTags(written.status, {
    Draft: () => "draft" as const,
    Scheduled: () => "scheduled" as const,
    Publishing: () => "publishing" as const,
    Published: () => "published" as const,
    Failed: () => "failed" as const,
    Unconfirmed: () => "unconfirmed" as const,
  });

/**
 * Reusable Blogs article studio & simplified list inspector:
 * - `layout: "document"`: Fullscreen calm studio built on `StudioDocumentShell`
 *   with borderless TipTap editor on the left and open Properties rail on the right.
 * - `layout: "inspector"`: Simplified summary panel for the Blogs list Details drawer
 *   with quick metadata, clamped preview, and a direct `"Open editor"` action.
 */
export const ArticleInspector = Html.component({
  name: "ArticleInspector",
  restore: false,
  props: ArticleInspectorProps,
  model: ArticleInspectorModel,
  message: ArticleInspectorMsg,
  events: ArticleInspectorEvents,
  queries: {
    details: {
      query: BlogsUI.Details,
      args: ({ props }) => ({ key: props.articleId }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          return denial === null ? undefined : ArticleInspectorMsg.DetectedDenial({ tag: denial });
        }
        const snap = Option.getOrUndefined(AsyncResult.value(result));
        const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
        if (state === undefined || state._tag !== "Created") {
          return undefined;
        }
        const revisionKey = `${state.revision}:${state.round}:${state.changes}:${state.status._tag}:${state.content.title}`;
        return ArticleInspectorMsg.SyncedArticle({
          revisionKey,
          title: state.content.title,
          excerpt: state.content.excerpt ?? "",
          bodyJson: encodeArticleBodyJson(state.content.body),
          tags: [...state.content.tags],
          categories: [...state.content.categories],
          coverId: state.content.coverId,
          siteStatus: state.content.siteStatus,
        });
      },
    },
  },
}).make({
  init: () => ({
    hydratedRevision: null,
    propertiesOpen: true,
    title: "",
    excerpt: "",
    bodyJson: emptyBodyJson,
    tags: [],
    categories: [],
    coverId: null,
    siteStatus: "draft" as const,
    deliveryPickerOpen: false,
    tagsPickerOpen: false,
    categoriesPickerOpen: false,
    ...initialBlogMediaState,
    editingLive: false,
    scheduleOpen: false,
    schedulePickerOpen: false,
    scheduleInput: defaultScheduleInput(),
    pendingSchedule: null,
    confirmDelete: false,
    busyAction: null,
    error: null,
  }),
  update: {
    SyncedArticle: ($, payload) =>
      $.model.hydratedRevision === payload.revisionKey
        ? $.model
        : $.evolve({
            hydratedRevision: payload.revisionKey,
            title: payload.title,
            excerpt: payload.excerpt,
            bodyJson: payload.bodyJson,
            tags: [...payload.tags],
            categories: [...payload.categories],
            coverId: payload.coverId,
            siteStatus: payload.siteStatus,
            editingLive: false,
            scheduleOpen: false,
            pendingSchedule: null,
            confirmDelete: false,
            error: null,
          }),

    ToggledProperties: ($) => $.evolve({ propertiesOpen: (open) => !open }),

    ChangedTitle: ($, { value }) => $.evolve({ title: value, error: null }),

    ChangedExcerpt: ($, { value }) => $.evolve({ excerpt: value, error: null }),

    ChangedBodyJson: ($, { value }) => $.evolve({ bodyJson: value, error: null }),

    SetDeliveryPickerOpen: ($, { open }) =>
      $.evolve({
        deliveryPickerOpen: open,
        ...(open
          ? {
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              schedulePickerOpen: false,
            }
          : {}),
      }),

    ChangedSiteStatus: ($, { value }) =>
      $.evolve({
        siteStatus: value,
        deliveryPickerOpen: false,
        scheduleOpen: value === "future",
        error: null,
      }),

    SetTagsPickerOpen: ($, { open }) =>
      $.evolve({
        tagsPickerOpen: open,
        ...(open
          ? {
              deliveryPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              schedulePickerOpen: false,
            }
          : {}),
      }),

    ToggledTag: ($, { tag }) =>
      $.evolve({ tags: (current) => toggleTerm(current, tag), error: null }),

    AddedTag: ($, { tag }) =>
      $.evolve({ tags: (current) => addUniqueTerm(current, tag), error: null }),

    SetCategoriesPickerOpen: ($, { open }) =>
      $.evolve({
        categoriesPickerOpen: open,
        ...(open
          ? {
              deliveryPickerOpen: false,
              tagsPickerOpen: false,
              mediaPickerOpen: false,
              schedulePickerOpen: false,
            }
          : {}),
      }),

    ToggledCategory: ($, { category }) =>
      $.evolve({ categories: (current) => toggleTerm(current, category), error: null }),

    AddedCategory: ($, { category }) =>
      $.evolve({ categories: (current) => addUniqueTerm(current, category), error: null }),

    SetMediaPickerOpen: ($, { open, intent }) =>
      $.evolve({
        mediaPickerOpen: open,
        mediaPickerIntent: open ? (intent ?? "cover") : "cover",
        replaceImagePos: open ? $.model.replaceImagePos : null,
        ...(open
          ? {
              deliveryPickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              schedulePickerOpen: false,
              attachPickerOpen: false,
            }
          : {}),
      }),

    SetAttachPickerOpen: ($, { open }) =>
      $.evolve({
        attachPickerOpen: open,
        ...(open
          ? {
              deliveryPickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
              schedulePickerOpen: false,
            }
          : {}),
      }),

    RequestedReplaceImage: ($, { pos }) =>
      $.evolve({
        mediaPickerOpen: true,
        mediaPickerIntent: "inline",
        replaceImagePos: pos,
        deliveryPickerOpen: false,
        tagsPickerOpen: false,
        categoriesPickerOpen: false,
        schedulePickerOpen: false,
        attachPickerOpen: false,
      }),

    ResolvedMediaUrl: ($, { assetId, url }) =>
      $.model.resolvedMediaUrls[assetId] === url
        ? $.model
        : $.evolve({
            resolvedMediaUrls: (current) => ({ ...current, [assetId]: url }),
          }),

    PickedCover: ($, { assetId }) => $.evolve(applyPickedBlogMedia($.model, assetId)),

    ClearedCover: ($) => $.evolve({ coverId: null, mediaPickerOpen: false }),

    ReceivedLocalFile: ($, { handle, fileName, contentType, byteSize }) => {
      const classification = classifyBlogFile(fileName, contentType);
      if (classification === "markdown") {
        return $.evolve({ attachPickerOpen: false }).run(
          ReadLocalTextFileCommand.make({ handle }).pipe(
            Command.map((res) =>
              res._tag === "Read"
                ? ArticleInspectorMsg.MarkdownFileRead({
                    fileName,
                    contentType,
                    byteSize,
                    textContent: res.textContent,
                  })
                : ArticleInspectorMsg.MarkdownFileFailed({ message: res.message }),
            ),
          ),
        );
      }
      if (classification === "unsupported") {
        return $.evolve({ attachPickerOpen: false })
          .run(ReleaseBlogFileHandleCommand.make({ handle }).pipe(Command.asNoop))
          .send(
            ToastProvider,
            toastError(`blog-unsupported-${handle}`, t("composer.attach.unsupported")),
          );
      }
      return $.evolve(
        buildPendingBlogUpload($.model, {
          handle,
          fileName,
          contentType,
          byteSize,
          kind: classification === "image" ? "image" : "file",
        }),
      );
    },

    MarkdownFileRead: ($, payload) => $.evolve({ pendingMarkdownFile: payload }),

    MarkdownFileFailed: ($, { message }) =>
      $.send(ToastProvider, toastError(`blog-md-err-${$.props.articleId}`, message)),

    ChoseMarkdownAction: ($, { action }) => {
      const pending = $.model.pendingMarkdownFile;
      if (pending === null) {
        return $.model;
      }
      const outcome = applyMarkdownAction($.model, pending, action);
      return $.evolve(outcome.patch).send(
        ToastProvider,
        toastSuccess(outcome.toastId, outcome.toastMessage),
      );
    },

    DismissedMarkdownDialog: ($) => $.evolve({ pendingMarkdownFile: null }),

    InsertedTextAttachment: ($, { id }) => {
      const outcome = applyTextAttachmentAction($.model, id, "insert");
      return outcome === null
        ? $.model
        : $.evolve(outcome.patch).send(
            ToastProvider,
            toastSuccess(outcome.toastId, outcome.toastMessage),
          );
    },

    ReplacedWithTextAttachment: ($, { id }) => {
      const outcome = applyTextAttachmentAction($.model, id, "replace");
      return outcome === null
        ? $.model
        : $.evolve(outcome.patch).send(
            ToastProvider,
            toastSuccess(outcome.toastId, outcome.toastMessage),
          );
    },

    RemovedAttachment: ($, { id }) =>
      $.evolve({ attachments: (current) => current.filter((item) => item.id !== id) }),

    FileUploadCompleted: ($, detail) => {
      const outcome = applyUploadedBlogFile($.model, detail);
      const next = $.evolve(outcome.patch);
      return outcome.toast === null
        ? next
        : next.send(ToastProvider, toastSuccess(outcome.toast.id, outcome.toast.message));
    },

    FileUploadFailed: ($, { message }) =>
      $.evolve({ pendingUpload: null }).send(
        ToastProvider,
        toastError(`blog-upload-err-${$.props.articleId}`, message),
      ),

    ToggledEditLive: ($, { open }) => $.evolve({ editingLive: open, error: null }),

    ToggledSchedule: ($, { open }) =>
      $.evolve({
        scheduleOpen: open,
        schedulePickerOpen: false,
        scheduleInput:
          open && $.model.scheduleInput === "" ? defaultScheduleInput() : $.model.scheduleInput,
        error: null,
      }),

    SetSchedulePickerOpen: ($, { open }) =>
      $.evolve({
        schedulePickerOpen: open,
        ...(open
          ? {
              deliveryPickerOpen: false,
              tagsPickerOpen: false,
              categoriesPickerOpen: false,
              mediaPickerOpen: false,
            }
          : {}),
      }),

    ChangedScheduleInput: ($, { value }) => $.evolve({ scheduleInput: value, error: null }),

    ToggledConfirmDelete: ($, { open }) => $.evolve({ confirmDelete: open }),

    RequestedExpandDocument: ($) =>
      $.emit(ArticleInspectorEvents.RequestedExpandDocument({ articleId: $.props.articleId })),

    RequestedCloseDocument: ($) => $.emit(ArticleInspectorEvents.RequestedCloseDocument()),

    SavedDraft: ($) => {
      const snap = Option.getOrUndefined(AsyncResult.value($.queries.details));
      const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
      if (state === undefined || state._tag !== "Created" || $.model.busyAction !== null) {
        return $.model;
      }
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        body: decodeArticleBodyJson($.model.bodyJson),
        tagsRaw: formatTermList($.model.tags),
        categoriesRaw: formatTermList($.model.categories),
        coverId: $.model.coverId,
        siteStatus: $.model.siteStatus,
        platform: state.platform,
      });
      return $.evolve({ busyAction: "save", error: null }).run(
        matchInspectorCommand(
          BlogsUI.EditArticle.make({ input: { articleId: $.props.articleId, content } }),
          "save",
        ),
      );
    },

    PublishedNow: ($) => {
      const snap = Option.getOrUndefined(AsyncResult.value($.queries.details));
      const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
      if (state === undefined || state._tag !== "Created" || $.model.busyAction !== null) {
        return $.model;
      }
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        body: decodeArticleBodyJson($.model.bodyJson),
        tagsRaw: formatTermList($.model.tags),
        categoriesRaw: formatTermList($.model.categories),
        coverId: $.model.coverId,
        siteStatus: $.model.siteStatus,
        platform: state.platform,
      });
      return $.evolve({
        busyAction: "publish",
        pendingSchedule: { _tag: "Now" as const },
        error: null,
      }).run(
        matchInspectorCommand(
          BlogsUI.EditArticle.make({ input: { articleId: $.props.articleId, content } }),
          "publish",
          ArticleInspectorMsg.DraftSavedBeforeSchedule(),
        ),
      );
    },

    ConfirmedSchedule: ($) => {
      const snap = Option.getOrUndefined(AsyncResult.value($.queries.details));
      const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
      if (state === undefined || state._tag !== "Created" || $.model.busyAction !== null) {
        return $.model;
      }
      const parsedMs = Date.parse($.model.scheduleInput);
      const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe());
      if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
        return $.evolve({ error: t("blogs.error.scheduleRequired") });
      }
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        body: decodeArticleBodyJson($.model.bodyJson),
        tagsRaw: formatTermList($.model.tags),
        categoriesRaw: formatTermList($.model.categories),
        coverId: $.model.coverId,
        siteStatus: $.model.siteStatus,
        platform: state.platform,
      });
      return $.evolve({
        busyAction: "schedule",
        pendingSchedule: { _tag: "At" as const, epochMs: parsedMs },
        error: null,
      }).run(
        matchInspectorCommand(
          BlogsUI.EditArticle.make({ input: { articleId: $.props.articleId, content } }),
          "schedule",
          ArticleInspectorMsg.DraftSavedBeforeSchedule(),
        ),
      );
    },

    DraftSavedBeforeSchedule: ($) => {
      const pending = $.model.pendingSchedule;
      if (pending === null) {
        return $.evolve({ busyAction: null });
      }
      const action = pending._tag === "Now" ? "publish" : "schedule";
      const timeZone = localBlogTimeZone();
      const when =
        pending._tag === "Now"
          ? ({ _tag: "Now", timeZone } as const)
          : ({ _tag: "Instant", at: DateTime.makeUnsafe(pending.epochMs), timeZone } as const);
      return $.evolve({ pendingSchedule: null }).run(
        matchInspectorCommand(
          BlogsUI.ScheduleArticle.make({ input: { articleId: $.props.articleId, when } }),
          action,
        ),
      );
    },

    Unscheduled: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "unschedule", error: null }).run(
        matchInspectorCommand(
          BlogsUI.UnscheduleArticle.make({ input: { articleId: $.props.articleId } }),
          "unschedule",
        ),
      );
    },

    Retried: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "retry", error: null }).run(
        matchInspectorCommand(
          BlogsUI.RetryArticle.make({ input: { articleId: $.props.articleId } }),
          "retry",
        ),
      );
    },

    SubmittedLiveUpdate: ($) => {
      const snap = Option.getOrUndefined(AsyncResult.value($.queries.details));
      const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
      if (state === undefined || state._tag !== "Created" || $.model.busyAction !== null) {
        return $.model;
      }
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        body: decodeArticleBodyJson($.model.bodyJson),
        tagsRaw: formatTermList($.model.tags),
        categoriesRaw: formatTermList($.model.categories),
        coverId: $.model.coverId,
        siteStatus: state.content.siteStatus,
        platform: state.platform,
      });
      return $.evolve({ busyAction: "update", error: null }).run(
        matchInspectorCommand(
          BlogsUI.UpdateArticle.make({ input: { articleId: $.props.articleId, content } }),
          "update",
        ),
      );
    },

    Unpublished: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "unpublish", error: null }).run(
        matchInspectorCommand(
          BlogsUI.UnpublishArticle.make({ input: { articleId: $.props.articleId } }),
          "unpublish",
        ),
      );
    },

    Deleted: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "delete", error: null }).run(
        matchInspectorCommand(
          BlogsUI.DeleteArticle.make({ input: { articleId: $.props.articleId } }),
          "delete",
        ),
      );
    },

    ActionSucceeded: ($, { action }) => {
      const next = $.evolve({
        busyAction: null,
        pendingSchedule: null,
        editingLive: false,
        scheduleOpen: false,
        confirmDelete: false,
        error: null,
      });
      if (action === "delete") {
        return next
          .emit(ArticleInspectorEvents.Deleted({ articleId: $.props.articleId }))
          .send(
            ToastProvider,
            toastSuccess(`blog-del-${$.props.articleId}`, t("blogs.toast.deleted")),
          );
      }
      const messageKey = Match.value(action).pipe(
        Match.when("save", () => "blogs.toast.saved" as const),
        Match.when("publish", () => "blogs.toast.published" as const),
        Match.when("schedule", () => "blogs.toast.scheduled" as const),
        Match.when("unschedule", () => "blogs.toast.unscheduled" as const),
        Match.when("retry", () => "blogs.toast.retried" as const),
        Match.when("update", () => "blogs.toast.updated" as const),
        Match.when("unpublish", () => "blogs.toast.unpublished" as const),
        Match.orElse(() => "blogs.toast.saved" as const),
      );
      return next.send(
        ToastProvider,
        toastSuccess(`blog-${action}-${$.props.articleId}`, t(messageKey)),
      );
    },

    ActionFailed: ($, { message, denial }) => {
      const next = $.evolve({ busyAction: null, pendingSchedule: null, error: message });
      if (denial === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (denial === "WorkspaceNotFound") {
        return next.emit(
          ArticleInspectorEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
        );
      }
      return next.send(ToastProvider, toastError(`blog-err-${$.props.articleId}`, message));
    },

    DetectedDenial: ($, { tag }) => {
      if (tag === "Unauthorized") {
        return $.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return $.emit(
          ArticleInspectorEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
        );
      }
      return $.evolve({ error: t("common.secondStepRequired") });
    },
  },
  view: (h, model) => {
    const isDocument = h.props.layout === "document";
    const loading = AsyncResult.isInitial(h.queries.details);
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.details));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);

    if (loading) {
      const skeleton = h.div
        .class("flex flex-col gap-3 p-4")
        .children(
          h.div.class("h-4 w-32 animate-pulse rounded bg-surface-control/70"),
          h.div.class("h-9 w-full animate-pulse rounded bg-surface-control/50"),
          h.div.class("h-36 w-full animate-pulse rounded bg-surface-control/40"),
        );
      if (!isDocument) {
        return skeleton;
      }
      return StudioDocumentShell(h, {
        key: `blog-studio-${h.props.articleId}`,
        props: {
          backLabel: t("blogs.title"),
          title: t("blogs.untitled"),
          propertiesOpen: false,
        },
        onEmit: {
          RequestedBack: () => ArticleInspectorMsg.RequestedCloseDocument(),
          ToggledProperties: () => undefined,
        },
        slots: { canvas: skeleton },
      });
    }

    if (state === undefined || state._tag !== "Created") {
      const missing = h.p
        .class("m-0 p-4 text-xs text-ink-tertiary")
        .children(t("blogs.inspector.missing"));
      if (!isDocument) {
        return missing;
      }
      return StudioDocumentShell(h, {
        key: `blog-studio-${h.props.articleId}`,
        props: {
          backLabel: t("blogs.title"),
          title: t("blogs.untitled"),
          propertiesOpen: false,
        },
        onEmit: {
          RequestedBack: () => ArticleInspectorMsg.RequestedCloseDocument(),
          ToggledProperties: () => undefined,
        },
        slots: { canvas: missing },
      });
    }

    const status = statusOfWritten(state);
    const statusInfo = blogStatusMeta[status];
    const rules = rulesOf[state.platform];
    const canEditDraft = status === "draft" || status === "failed";
    const isPublished = state.status._tag === "Published";
    const isUnpublished = isPublished && state.status.unpublishedAt !== null;
    const changeInFlight = state.change !== null;
    const isEditing = canEditDraft || (isPublished && !isUnpublished && model.editingLive);
    const busy = model.busyAction !== null;

    const decodedBody = decodeArticleBodyJson(model.bodyJson);
    const bodyAssetIds = assetsOf(decodedBody);
    const wordCount = articleBodyWordCount(decodedBody);
    const wordsLabel =
      wordCount === 1 ? t("composer.wordOne") : t("composer.wordCount", { count: wordCount });

    // --- Simplified Details side panel (list glance, zero cramped form clutter) ---
    if (!isDocument) {
      const previewSnippet =
        (state.content.excerpt ?? "").trim() || articleBodyPlainText(state.content.body).trim();
      return h.div.class("flex flex-col gap-3.5 text-[13px]").children(
        h.div.class("flex items-center justify-between gap-2").children(
          h.div
            .class("flex flex-wrap items-center gap-1.5")
            .children(
              Badge(h, { variant: statusInfo.badgeVariant }).children(t(statusInfo.labelKey)),
              isUnpublished &&
                Badge(h, { variant: "neutral" })
                  .key("unpublished-badge")
                  .children(t("blogs.status.unpublished")),
            ),
          Button(h, {
            variant: "pill",
            size: "pill-compact",
            onPress: ArticleInspectorMsg.RequestedExpandDocument(),
          })
            .key("open-full-document-btn")
            .children(icon(h, Maximize2, { class: "size-3" }), t("composer.studio.openEditor")),
        ),

        h.div
          .class("flex flex-col gap-1")
          .children(
            h.h3
              .class("m-0 text-[14px] font-semibold leading-snug text-ink-primary")
              .children(state.content.title.trim() || t("blogs.untitled")),
            previewSnippet !== "" &&
              h.p
                .class("m-0 line-clamp-4 text-[13px] leading-relaxed text-ink-secondary")
                .children(previewSnippet),
          ),

        Separator(h),

        h.dl
          .class("m-0 grid grid-cols-[84px_minmax(0,1fr)] gap-y-2 text-xs")
          .children(
            h.dt.class("text-ink-tertiary").children(t("blogs.inspector.field.site")),
            h.dd
              .class("m-0 flex min-w-0 items-center gap-1.5 text-ink-primary")
              .children(
                PlatformLogo(h, state.platform, { class: "size-3 shrink-0" }),
                h.span.class("truncate").children(h.props.siteLabel),
              ),
            h.dt.class("text-ink-tertiary").children(t("blogs.inspector.field.body")),
            h.dd.class("m-0 text-ink-secondary tabular-nums").children(wordsLabel),
            state.status._tag === "Scheduled" &&
              h.dt.class("text-ink-tertiary").children(t("posts.inspector.scheduled")),
            state.status._tag === "Scheduled" &&
              h.dd
                .class("m-0 text-ink-primary tabular-nums")
                .children(formatFullArticleDate(state.status.sendAt)),
            isPublished && h.dt.class("text-ink-tertiary").children(t("blogs.status.published")),
            isPublished &&
              h.dd
                .class("m-0 text-ink-primary tabular-nums")
                .children(formatFullArticleDate(state.status.publishedAt)),
            state.content.tags.length > 0 &&
              h.dt.class("text-ink-tertiary").children(t("blogs.inspector.field.tags")),
            state.content.tags.length > 0 &&
              h.dd
                .class("m-0 flex min-w-0 flex-wrap gap-1")
                .children(
                  ...state.content.tags.map((tag, idx) =>
                    Badge(h, { variant: "neutral" }).key(`side-tag-${idx}`).children(`#${tag}`),
                  ),
                ),
          ),

        ((isPublished && state.status.permalink !== null) ||
          status === "scheduled" ||
          status === "failed") &&
          h.div
            .class("flex flex-wrap items-center gap-1.5 border-t-[0.5px] border-hairline pt-3")
            .children(
              isPublished &&
                state.status.permalink !== null &&
                h.a
                  .key("side-permalink")
                  .attrs({
                    href: state.status.permalink,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .class(buttonVariants({ variant: "secondary", size: "sm" }))
                  .children(
                    t("blogs.inspector.openOnSite"),
                    icon(h, ExternalLink, { class: "size-3" }),
                  ),
              status === "scheduled" &&
                Button(h, {
                  variant: "secondary",
                  size: "sm",
                  loading: model.busyAction === "unschedule",
                  props: { disabled: busy },
                  onPress: ArticleInspectorMsg.Unscheduled(),
                }).children(icon(h, Undo2, { class: "size-3" }), t("blogs.action.unschedule")),
              status === "failed" &&
                Button(h, {
                  variant: "default",
                  size: "sm",
                  loading: model.busyAction === "retry",
                  props: { disabled: busy },
                  onPress: ArticleInspectorMsg.Retried(),
                }).children(icon(h, RefreshCw, { class: "size-3" }), t("blogs.action.retry")),
            ),
      );
    }

    // --- Fullscreen calm blog studio built on StudioDocumentShell ---
    const guidance = evaluateBlogGuidance({
      platform: state.platform,
      title: model.title,
      excerpt: model.excerpt,
      tags: model.tags,
      categories: model.categories,
    });

    const deliveryOptions = [
      { id: "draft", label: t("composer.delivery.draft") },
      { id: "publish", label: t("composer.delivery.publish") },
      ...(rules.takesFuture ? [{ id: "future", label: t("composer.delivery.schedule") }] : []),
    ];
    const deliveryLabel =
      deliveryOptions.find((opt) => opt.id === model.siteStatus)?.label ??
      t("composer.delivery.draft");

    const allTagTerms = [...new Set([...model.tags, ...SUGGESTED_TAGS])];
    const tagOptions = allTagTerms.map((term) => ({ id: term, label: term }));
    let tagsTriggerLabel = t("blogs.inspector.field.tags");
    if (model.tags.length === 1 && model.tags[0] !== undefined) {
      tagsTriggerLabel = model.tags[0];
    } else if (model.tags.length > 1) {
      tagsTriggerLabel = t("blogs.editor.tagsCount", { count: model.tags.length });
    }

    const allCategoryTerms = [...new Set([...model.categories, ...SUGGESTED_CATEGORIES])];
    const categoryOptions = allCategoryTerms.map((term) => ({ id: term, label: term }));
    let categoriesTriggerLabel = t("blogs.inspector.field.categories");
    if (model.categories.length === 1 && model.categories[0] !== undefined) {
      categoriesTriggerLabel = model.categories[0];
    } else if (model.categories.length > 1) {
      categoriesTriggerLabel = t("blogs.editor.categoriesCount", {
        count: model.categories.length,
      });
    }

    const canvasSlot = h.div.class("flex flex-col gap-4").children(
      // Zero-DOM signed URL resolvers for WYSIWYG inline body images
      ...bodyAssetIds.map((assetId) =>
        ArticleAssetUrlResolver(h, {
          key: `blog-asset-url-${assetId}`,
          props: { assetId },
          onEmit: {
            Resolved: ({ assetId: id, url }) =>
              ArticleInspectorMsg.ResolvedMediaUrl({ assetId: id, url }),
          },
        }),
      ),

      model.pendingUpload !== null &&
        BlogFileUploader(h, {
          key: `blog-file-upload-${model.pendingUpload.seq}`,
          props: {
            workspaceId: h.props.workspaceId,
            upload: model.pendingUpload,
          },
          onEmit: {
            Completed: (detail) => ArticleInspectorMsg.FileUploadCompleted(detail),
            Failed: ({ message }) => ArticleInspectorMsg.FileUploadFailed({ message }),
          },
        }),

      MarkdownAttachmentDialog(h, {
        key: `blog-md-dialog-${h.props.articleId}`,
        props: {
          file: model.pendingMarkdownFile,
          documentTitle: model.title.trim() || state.content.title.trim() || t("blogs.untitled"),
        },
        onEmit: {
          Chosen: ({ action }) => ArticleInspectorMsg.ChoseMarkdownAction({ action }),
          Dismissed: () => ArticleInspectorMsg.DismissedMarkdownDialog(),
        },
      }),

      model.error !== null &&
        Alert(h, { variant: "danger" }).key("blog-error-alert").children(model.error),

      state.status._tag === "Failed" &&
        Alert(h, { variant: "danger" })
          .key("blog-failed-alert")
          .children(t("blogs.inspector.failedBanner", { reason: state.status.reason })),

      state.status._tag === "Unconfirmed" &&
        Alert(h, { variant: "warning" })
          .key("blog-unconfirmed-alert")
          .children(t("blogs.inspector.unconfirmedBanner", { reason: state.status.reason })),

      changeInFlight &&
        Alert(h, { variant: "info" })
          .key("blog-change-alert")
          .children(
            state.change?._tag === "Unpublish"
              ? t("blogs.inspector.unpublishInFlight")
              : t("blogs.inspector.changeInFlight"),
          ),

      isEditing
        ? h.div
            .key("blog-editor-form")
            .class("flex flex-col gap-3")
            .children(
              model.coverId !== null &&
                BlogCoverBanner(h, {
                  key: `blog-doc-cover-${model.coverId}`,
                  props: { assetId: model.coverId, editable: !busy },
                  onEmit: {
                    RequestedReplace: () =>
                      ArticleInspectorMsg.SetMediaPickerOpen({ open: true, intent: "cover" }),
                    RequestedRemove: () => ArticleInspectorMsg.ClearedCover(),
                  },
                }),

              Textarea(h, {
                variant: "embedded",
                value: model.title,
                rows: 1,
                disabled: busy,
                placeholder: t("blogs.inspector.field.titlePlaceholder"),
                label: t("blogs.inspector.field.title"),
                onUpdate: ({ value }) =>
                  ArticleInspectorMsg.ChangedTitle({
                    value: value.replaceAll(/[\r\n]+/gu, " "),
                  }),
                class:
                  "min-h-0 w-full resize-none border-0 bg-transparent px-0 py-0.5 text-[28px] leading-[36px] " +
                  "font-semibold tracking-[-0.02em] text-ink-primary placeholder:text-ink-tertiary shadow-none " +
                  "[field-sizing:content] focus-visible:border-0 focus-visible:outline-none",
              }).attrs({
                id: "blog-inspector-title",
                name: "title",
              }),

              Textarea(h, {
                variant: "embedded",
                value: model.excerpt,
                rows: 1,
                disabled: busy,
                placeholder: t("blogs.editor.excerptPlaceholder"),
                label: t("blogs.inspector.field.excerpt"),
                onUpdate: ({ value }) =>
                  ArticleInspectorMsg.ChangedExcerpt({
                    value: value.replaceAll(/[\r\n]+/gu, " "),
                  }),
                class:
                  "min-h-0 w-full resize-none border-0 bg-transparent px-0 py-0.5 text-[14px] leading-[22px] " +
                  "text-ink-secondary shadow-none placeholder:text-ink-tertiary/80 " +
                  "[field-sizing:content] focus-visible:border-0 focus-visible:outline-none",
              }).attrs({
                id: "blog-inspector-excerpt",
                name: "excerpt",
              }),

              LazyRichEditor(h, {
                key: `article-rich-editor-${h.props.articleId}-doc`,
                props: {
                  inputId: "blog-inspector-body",
                  mode: "rich",
                  variant: "document",
                  label: t("blogs.inspector.field.body"),
                  value: model.bodyJson,
                  placeholder: t("blogs.editor.placeholder"),
                  disabled: busy,
                  invalid: false,
                  minHeightClass: "min-h-[160px]",
                  mediaUrls: model.resolvedMediaUrls,
                  pendingImage: model.pendingInsertImage,
                  pendingContent: model.pendingContent,
                },
                onEmit: {
                  Changed: ({ value }) => ArticleInspectorMsg.ChangedBodyJson({ value }),
                  Submitted: () =>
                    isPublished && model.editingLive
                      ? ArticleInspectorMsg.SubmittedLiveUpdate()
                      : ArticleInspectorMsg.SavedDraft(),
                  RequestedMedia: ({ kind }) =>
                    kind === "media"
                      ? ArticleInspectorMsg.SetMediaPickerOpen({ open: true, intent: "inline" })
                      : ArticleInspectorMsg.SetAttachPickerOpen({ open: true }),
                  RequestedReplaceImage: ({ pos }) =>
                    ArticleInspectorMsg.RequestedReplaceImage({ pos }),
                  DroppedFile: (detail) => ArticleInspectorMsg.ReceivedLocalFile(detail),
                },
                fallback: () =>
                  Textarea(h, {
                    variant: "embedded",
                    value: articleBodyPlainText(decodedBody),
                    rows: 14,
                    placeholder: t("blogs.editor.placeholder"),
                    label: t("blogs.inspector.field.body"),
                    class: "border-0 bg-transparent px-0 text-[15px] leading-[24px]",
                    onUpdate: ({ value }) => ArticleInspectorMsg.ChangedBodyJson({ value }),
                  }).attrs({ id: "blog-inspector-body", name: "body" }),
              }),

              BlogAttachmentList(h, {
                attachments: model.attachments,
                uploading: model.pendingUpload,
                disabled: busy,
                onInsertTextAttachment: (id) => ArticleInspectorMsg.InsertedTextAttachment({ id }),
                onReplaceWithTextAttachment: (id) =>
                  ArticleInspectorMsg.ReplacedWithTextAttachment({ id }),
                onRemove: (id) => ArticleInspectorMsg.RemovedAttachment({ id }),
              }),

              // Quiet inline tool strip right beneath the editor
              h.div.class("flex items-center justify-between gap-2 pt-1").children(
                h.div.class("flex items-center gap-1").children(
                  ComposerMediaPicker(h, {
                    key: "blog-doc-inline-cover",
                    props: {
                      open: model.mediaPickerOpen,
                      workspaceId: h.props.workspaceId,
                      mode: "single",
                      triggerVariant: "icon",
                      selectedIds: model.coverId !== null ? [model.coverId] : [],
                      disabled: busy,
                    },
                    onEmit: {
                      RequestedOpen: () =>
                        ArticleInspectorMsg.SetMediaPickerOpen({ open: true, intent: "cover" }),
                      RequestedClose: () => ArticleInspectorMsg.SetMediaPickerOpen({ open: false }),
                      Picked: ({ assetId }) => ArticleInspectorMsg.PickedCover({ assetId }),
                      Cleared: () => ArticleInspectorMsg.ClearedCover(),
                      Toggled: () => undefined,
                    },
                  }),
                  BlogAttachFilePopover(h, {
                    key: "blog-doc-attach-popover",
                    props: {
                      open: model.attachPickerOpen,
                      inputId: `blog-doc-attach-${h.props.articleId}`,
                      disabled: busy,
                    },
                    onEmit: {
                      RequestedOpen: () => ArticleInspectorMsg.SetAttachPickerOpen({ open: true }),
                      RequestedClose: () =>
                        ArticleInspectorMsg.SetAttachPickerOpen({ open: false }),
                      PickedFile: (detail) => ArticleInspectorMsg.ReceivedLocalFile(detail),
                    },
                  }),
                ),
                h.span.class("text-[11px] text-ink-tertiary tabular-nums").children(wordsLabel),
              ),
            )
        : h.div
            .key("blog-readonly-view")
            .class("flex flex-col gap-3")
            .children(
              state.content.coverId !== null &&
                BlogCoverBanner(h, {
                  key: `blog-read-cover-${state.content.coverId}`,
                  props: { assetId: state.content.coverId, editable: false },
                  onEmit: {
                    RequestedReplace: () => undefined,
                    RequestedRemove: () => undefined,
                  },
                }),
              h.h2
                .class(
                  "m-0 text-[28px] leading-[36px] font-semibold tracking-[-0.02em] text-ink-primary",
                )
                .children(state.content.title.trim() || t("blogs.untitled")),
              state.content.excerpt !== null &&
                h.p
                  .key("blog-excerpt-read")
                  .class("m-0 text-[14px] leading-relaxed text-ink-tertiary")
                  .children(state.content.excerpt),
              h.div.class("py-2").children(renderBodyReadOnly(h, state.content.body)),
            ),
    );

    const schedulingFuture = canEditDraft && (model.siteStatus === "future" || model.scheduleOpen);

    const propertiesSlot = h.div.class("flex flex-col gap-5 text-[13px]").children(
      // Single crisp row of rounded-full primary lifecycle CTAs
      h.div.class("flex flex-wrap items-center gap-1.5").children(
        canEditDraft &&
          Button(h, {
            variant: "secondary",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "save",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.SavedDraft(),
          })
            .key("act-save")
            .children(t("blogs.action.save")),
        canEditDraft &&
          !schedulingFuture &&
          Button(h, {
            variant: "default",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "publish",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.PublishedNow(),
          })
            .key("act-publish")
            .children(icon(h, Send, { class: "size-3" }), t("blogs.action.publishNow")),
        canEditDraft &&
          schedulingFuture &&
          Button(h, {
            variant: "default",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "schedule",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.ConfirmedSchedule(),
          })
            .key("act-confirm-schedule")
            .children(
              icon(h, CalendarClock, { class: "size-3" }),
              t("composer.schedule.articleCta"),
            ),
        status === "scheduled" &&
          Button(h, {
            variant: "secondary",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "unschedule",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.Unscheduled(),
          })
            .key("act-unschedule")
            .children(icon(h, Undo2, { class: "size-3" }), t("blogs.action.unschedule")),
        (status === "failed" || status === "unconfirmed") &&
          Button(h, {
            variant: "default",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "retry",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.Retried(),
          })
            .key("act-retry")
            .children(icon(h, RefreshCw, { class: "size-3" }), t("blogs.action.retry")),
        isPublished &&
          !isUnpublished &&
          !model.editingLive &&
          Button(h, {
            variant: "secondary",
            size: "pill",
            class: "rounded-full",
            props: { disabled: busy || changeInFlight },
            onPress: ArticleInspectorMsg.ToggledEditLive({ open: true }),
          })
            .key("act-edit-live")
            .children(icon(h, Pencil, { class: "size-3" }), t("blogs.inspector.editLive")),
        isPublished &&
          !isUnpublished &&
          model.editingLive &&
          Button(h, {
            variant: "default",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "update",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.SubmittedLiveUpdate(),
          })
            .key("act-update-live")
            .children(t("blogs.action.updateOnSite")),
        isPublished &&
          !isUnpublished &&
          model.editingLive &&
          Button(h, {
            variant: "ghost",
            size: "pill",
            class: "rounded-full",
            props: { disabled: busy },
            onPress: ArticleInspectorMsg.ToggledEditLive({ open: false }),
          })
            .key("act-cancel-live")
            .children(t("blogs.inspector.cancelEdit")),
      ),

      // Open Properties section
      h.div.class("flex flex-col gap-2.5").children(
        h.span
          .class("text-[11.5px] font-medium text-ink-tertiary")
          .children(t("composer.studio.properties")),
        h.div
          .class("flex items-center justify-between gap-2")
          .children(
            h.span.class("text-xs text-ink-tertiary").children(t("blogs.inspector.field.site")),
            h.div
              .class("flex min-w-0 items-center gap-1.5")
              .children(
                PlatformLogo(h, state.platform, { class: "size-3.5 shrink-0" }),
                h.span
                  .class("truncate text-xs font-medium text-ink-primary")
                  .children(h.props.siteLabel),
              ),
          ),
        canEditDraft &&
          h.div.class("flex items-center justify-between gap-2").children(
            h.span
              .class("text-xs text-ink-tertiary")
              .children(t("blogs.inspector.field.siteStatus")),
            ComposerPillPicker(h, {
              key: "blog-doc-delivery-picker",
              props: {
                open: model.deliveryPickerOpen,
                mode: "single",
                iconKind: "delivery",
                label: t("blogs.inspector.field.siteStatus"),
                triggerLabel: deliveryLabel,
                searchPlaceholder: t("composer.deliverySearch"),
                ...(state.platform === "hashnode"
                  ? { hint: t("composer.rule.hashnodeNoFuture") }
                  : {}),
                options: deliveryOptions,
                selectedIds: [model.siteStatus],
                disabled: busy,
              },
              onEmit: {
                RequestedOpen: () => ArticleInspectorMsg.SetDeliveryPickerOpen({ open: true }),
                RequestedClose: () => ArticleInspectorMsg.SetDeliveryPickerOpen({ open: false }),
                Picked: ({ id }) =>
                  isSiteStatus(id)
                    ? ArticleInspectorMsg.ChangedSiteStatus({ value: id })
                    : undefined,
                Toggled: () => undefined,
                AddedTerm: () => undefined,
              },
            }),
          ),
        schedulingFuture &&
          h.div
            .key("blog-schedule-row")
            .class("flex items-center justify-between gap-2")
            .children(
              h.span
                .class("text-xs text-ink-tertiary")
                .children(t("posts.composer.scheduleAtLabel")),
              ScheduleDateTimePicker(h, {
                key: "blog-inspector-schedule-picker",
                props: {
                  id: "blog-inspector-schedule-at",
                  open: model.schedulePickerOpen,
                  value: model.scheduleInput,
                  label: t("blogs.inspector.scheduleAt"),
                  variant: "pill",
                  disabled: model.busyAction === "schedule",
                  timeZoneLabel: localBlogTimeZone(),
                },
                onEmit: {
                  RequestedOpen: () => ArticleInspectorMsg.SetSchedulePickerOpen({ open: true }),
                  RequestedClose: () => ArticleInspectorMsg.SetSchedulePickerOpen({ open: false }),
                  Changed: ({ value }) => ArticleInspectorMsg.ChangedScheduleInput({ value }),
                },
              }),
            ),
        state.status._tag === "Scheduled" &&
          h.div
            .class("flex items-center justify-between gap-2")
            .children(
              h.span.class("text-xs text-ink-tertiary").children(t("posts.inspector.scheduled")),
              h.span
                .class("text-xs text-ink-primary tabular-nums")
                .children(formatFullArticleDate(state.status.sendAt)),
            ),
        isPublished &&
          h.div
            .class("flex items-center justify-between gap-2")
            .children(
              h.span.class("text-xs text-ink-tertiary").children(t("blogs.status.published")),
              h.span
                .class("text-xs text-ink-primary tabular-nums")
                .children(formatFullArticleDate(state.status.publishedAt)),
            ),
      ),

      // Tags & Categories pills
      h.div.class("flex flex-col gap-2").children(
        h.span
          .class("text-[11.5px] font-medium text-ink-tertiary")
          .children(t("blogs.inspector.field.tags")),
        isEditing
          ? ComposerPillPicker(h, {
              key: "blog-doc-tags-picker",
              props: {
                open: model.tagsPickerOpen,
                mode: "tags",
                iconKind: "tags",
                label: t("blogs.inspector.field.tags"),
                triggerLabel: tagsTriggerLabel,
                searchPlaceholder: t("composer.tagsSearch"),
                options: tagOptions,
                selectedIds: [...model.tags],
                ...(guidance.invalidTags.length > 0
                  ? { invalidIds: [...guidance.invalidTags] }
                  : {}),
                ...(guidance.tagHint !== undefined ? { hint: guidance.tagHint } : {}),
                maxSelected: rules.maxTags,
                disabled: busy,
              },
              onEmit: {
                RequestedOpen: () => ArticleInspectorMsg.SetTagsPickerOpen({ open: true }),
                RequestedClose: () => ArticleInspectorMsg.SetTagsPickerOpen({ open: false }),
                Toggled: ({ id }) => ArticleInspectorMsg.ToggledTag({ tag: id }),
                AddedTerm: ({ term }) => ArticleInspectorMsg.AddedTag({ tag: term }),
                Picked: () => undefined,
              },
            })
          : h.div
              .class("flex flex-wrap gap-1")
              .children(
                ...(state.content.tags.length === 0
                  ? [h.span.class("text-xs text-ink-tertiary").children("—")]
                  : state.content.tags.map((tag, idx) =>
                      Badge(h, { variant: "neutral" }).key(`doc-tag-${idx}`).children(`#${tag}`),
                    )),
              ),
      ),

      rules.maxCategories > 0 &&
        h.div
          .key("blog-doc-categories")
          .class("flex flex-col gap-2")
          .children(
            h.span
              .class("text-[11.5px] font-medium text-ink-tertiary")
              .children(t("blogs.inspector.field.categories")),
            isEditing
              ? ComposerPillPicker(h, {
                  key: "blog-doc-categories-picker",
                  props: {
                    open: model.categoriesPickerOpen,
                    mode: "tags",
                    iconKind: "categories",
                    label: t("blogs.inspector.field.categories"),
                    triggerLabel: categoriesTriggerLabel,
                    searchPlaceholder: t("composer.categoriesSearch"),
                    options: categoryOptions,
                    selectedIds: [...model.categories],
                    maxSelected: rules.maxCategories,
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () =>
                      ArticleInspectorMsg.SetCategoriesPickerOpen({ open: true }),
                    RequestedClose: () =>
                      ArticleInspectorMsg.SetCategoriesPickerOpen({ open: false }),
                    Toggled: ({ id }) => ArticleInspectorMsg.ToggledCategory({ category: id }),
                    AddedTerm: ({ term }) => ArticleInspectorMsg.AddedCategory({ category: term }),
                    Picked: () => undefined,
                  },
                })
              : h.div
                  .class("flex flex-wrap gap-1")
                  .children(
                    ...(state.content.categories.length === 0
                      ? [h.span.class("text-xs text-ink-tertiary").children("—")]
                      : state.content.categories.map((cat, idx) =>
                          Badge(h, { variant: "brand" }).key(`doc-cat-${idx}`).children(cat),
                        )),
                  ),
          ),

      // Quiet Site limits summary
      isEditing &&
        h.div
          .key("blog-doc-limits")
          .class("flex flex-col gap-1.5 border-t-[0.5px] border-hairline pt-4 text-[11.5px]")
          .children(
            h.span.class("font-medium text-ink-tertiary").children(t("composer.rules.blogHeading")),
            h.div
              .class("flex items-center justify-between")
              .children(
                h.span.class("text-ink-tertiary").children(t("composer.rules.titleLabel")),
                h.span
                  .class(
                    cn(
                      "tabular-nums",
                      model.title.length > rules.maxTitleLength
                        ? "text-danger-text"
                        : "text-ink-secondary",
                    ),
                  )
                  .children(`${model.title.length}/${rules.maxTitleLength}`),
              ),
            h.div
              .class("flex items-center justify-between")
              .children(
                h.span.class("text-ink-tertiary").children(t("composer.rules.tagsLabel")),
                h.span
                  .class(
                    cn(
                      "tabular-nums",
                      model.tags.length > rules.maxTags || guidance.invalidTags.length > 0
                        ? "text-danger-text"
                        : "text-ink-secondary",
                    ),
                  )
                  .children(`${model.tags.length}/${rules.maxTags}`),
              ),
          ),

      // Danger / Unpublish footer
      (status !== "publishing" || (isPublished && !isUnpublished && !model.editingLive)) &&
        h.div
          .class("flex flex-wrap items-center gap-1.5 border-t-[0.5px] border-hairline pt-4")
          .children(
            isPublished &&
              !isUnpublished &&
              !model.editingLive &&
              Button(h, {
                variant: "ghost",
                size: "sm",
                loading: model.busyAction === "unpublish",
                props: { disabled: busy || changeInFlight },
                onPress: ArticleInspectorMsg.Unpublished(),
              })
                .key("act-unpublish")
                .children(t("blogs.action.unpublish")),
            status !== "publishing" &&
              (model.confirmDelete
                ? h.div
                    .key("delete-confirm-group")
                    .class("flex items-center gap-1")
                    .children(
                      Button(h, {
                        variant: "destructive",
                        size: "sm",
                        loading: model.busyAction === "delete",
                        props: { disabled: busy },
                        onPress: ArticleInspectorMsg.Deleted(),
                      }).children(t("blogs.action.confirmDelete")),
                      Button(h, {
                        variant: "ghost",
                        size: "sm",
                        props: { disabled: busy },
                        onPress: ArticleInspectorMsg.ToggledConfirmDelete({ open: false }),
                      }).children(t("common.cancel")),
                    )
                : Button(h, {
                    variant: "ghost",
                    size: "sm",
                    props: { disabled: busy },
                    onPress: ArticleInspectorMsg.ToggledConfirmDelete({ open: true }),
                    class: "text-danger-text hover:text-danger-text",
                  })
                    .key("act-delete")
                    .children(icon(h, Trash2, { class: "size-3" }), t("blogs.action.delete"))),
          ),
    );

    return StudioDocumentShell(h, {
      key: `blog-studio-${h.props.articleId}`,
      props: {
        backLabel: t("blogs.title"),
        title: model.title.trim() || state.content.title.trim() || t("blogs.untitled"),
        propertiesOpen: model.propertiesOpen,
      },
      onEmit: {
        RequestedBack: () => ArticleInspectorMsg.RequestedCloseDocument(),
        ToggledProperties: () => ArticleInspectorMsg.ToggledProperties(),
      },
      slots: {
        headerBadge: Badge(h, { variant: statusInfo.badgeVariant }).children(
          t(statusInfo.labelKey),
        ),
        headerActions:
          isPublished && state.status.permalink !== null
            ? h.a
                .key("doc-header-permalink")
                .attrs({
                  href: state.status.permalink,
                  target: "_blank",
                  rel: "noopener noreferrer",
                  "aria-label": t("blogs.inspector.openOnSite"),
                  title: t("blogs.inspector.openOnSite"),
                })
                .class(buttonVariants({ variant: "pill-ghost", size: "icon-xs" }))
                .children(icon(h, ExternalLink, { class: "size-3.5" }))
            : h.span
                .class("hidden text-[11px] text-ink-tertiary tablet:inline")
                .children(platformMeta[state.platform].label),
        canvas: canvasSlot,
        properties: propertiesSlot,
      },
    });
  },
});
