import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  CalendarClock,
  ChevronRight,
  ExternalLink,
  Maximize2,
  Pencil,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
} from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Block, Body } from "peal-domain-blogs/Article/Body";
import { SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf } from "peal-domain-blogs/Article/SiteRules";
import type { Written } from "peal-domain-blogs/Article/State";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import {
  articleBodyPlainText,
  articleBodyWordCount,
  decodeArticleBodyJson,
  EMPTY_ARTICLE_BODY,
  encodeArticleBodyJson,
} from "#editor/body-codec";
import { LazyRichEditor } from "#editor/lazy";
import { ScheduleDateTimePicker } from "#editor/ScheduleDateTimePicker";
import { PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { platformMeta } from "#lib/platforms";
import { BlogsUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
} from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Badge } from "#ui/badge";
import { Button, buttonVariants } from "#ui/button";
import { Input } from "#ui/input";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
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
  parseTermList,
} from "./shared.ts";

const isSiteStatus = Schema.is(SiteStatus);
const emptyBodyJson = encodeArticleBodyJson(EMPTY_ARTICLE_BODY);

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
  title: Schema.String,
  excerpt: Schema.String,
  bodyJson: Schema.String,
  tagsRaw: Schema.String,
  categoriesRaw: Schema.String,
  siteStatus: SiteStatus,
  siteStatusSelectOpen: Schema.Boolean,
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
    tagsRaw: Schema.String,
    categoriesRaw: Schema.String,
    siteStatus: SiteStatus,
  },
  ChangedTitle: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedBodyJson: { value: Schema.String },
  ChangedTags: { value: Schema.String },
  ChangedCategories: { value: Schema.String },
  SetSiteStatusSelectOpen: { open: Schema.Boolean },
  ChangedSiteStatus: { value: SiteStatus },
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

const renderBlockReadOnly = <Msg>(h: Html.H<Msg>, block: Block, key: string): View.Content<Msg> =>
  Match.value(block).pipe(
    Match.withReturnType<View.Content<Msg>>(),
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
        h.p
          .key(key)
          .class("m-0 text-xs italic text-ink-tertiary")
          .children(b.attrs.alt.length > 0 ? `[Image: ${b.attrs.alt}]` : "[Image]"),
    }),
  );

const renderBodyReadOnly = <Msg>(h: Html.H<Msg>, body: Body): View.Content<Msg> =>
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
 * Reusable Blogs article editor & details component mounted either inside
 * `SplitInspector` (`layout: "inspector"`) or as a calm full-canvas document
 * studio (`layout: "document"`). Powered by the shared lazy `RichEditor`.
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
          tagsRaw: formatTermList(state.content.tags),
          categoriesRaw: formatTermList(state.content.categories),
          siteStatus: state.content.siteStatus,
        });
      },
    },
  },
}).make({
  init: () => ({
    hydratedRevision: null,
    title: "",
    excerpt: "",
    bodyJson: emptyBodyJson,
    tagsRaw: "",
    categoriesRaw: "",
    siteStatus: "publish" as const,
    siteStatusSelectOpen: false,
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
            tagsRaw: payload.tagsRaw,
            categoriesRaw: payload.categoriesRaw,
            siteStatus: payload.siteStatus,
            editingLive: false,
            scheduleOpen: false,
            pendingSchedule: null,
            confirmDelete: false,
            error: null,
          }),

    ChangedTitle: ($, { value }) => $.evolve({ title: value, error: null }),

    ChangedExcerpt: ($, { value }) => $.evolve({ excerpt: value, error: null }),

    ChangedBodyJson: ($, { value }) => $.evolve({ bodyJson: value, error: null }),

    ChangedTags: ($, { value }) => $.evolve({ tagsRaw: value, error: null }),

    ChangedCategories: ($, { value }) => $.evolve({ categoriesRaw: value, error: null }),

    SetSiteStatusSelectOpen: ($, { open }) => $.evolve({ siteStatusSelectOpen: open }),

    ChangedSiteStatus: ($, { value }) =>
      $.evolve({ siteStatus: value, siteStatusSelectOpen: false, error: null }),

    ToggledEditLive: ($, { open }) => $.evolve({ editingLive: open, error: null }),

    ToggledSchedule: ($, { open }) =>
      $.evolve({
        scheduleOpen: open,
        schedulePickerOpen: false,
        scheduleInput:
          open && $.model.scheduleInput === "" ? defaultScheduleInput() : $.model.scheduleInput,
        error: null,
      }),

    SetSchedulePickerOpen: ($, { open }) => $.evolve({ schedulePickerOpen: open }),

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
        tagsRaw: $.model.tagsRaw,
        categoriesRaw: $.model.categoriesRaw,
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
        tagsRaw: $.model.tagsRaw,
        categoriesRaw: $.model.categoriesRaw,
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
        tagsRaw: $.model.tagsRaw,
        categoriesRaw: $.model.categoriesRaw,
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
        tagsRaw: $.model.tagsRaw,
        categoriesRaw: $.model.categoriesRaw,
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
      return h.div
        .class(cn("flex flex-col gap-3 p-4", isDocument && "mx-auto w-full max-w-[740px] py-12"))
        .children(
          h.div.class("h-4 w-32 animate-pulse rounded bg-surface-control/70"),
          h.div.class("h-9 w-full animate-pulse rounded bg-surface-control/50"),
          h.div.class("h-36 w-full animate-pulse rounded bg-surface-control/40"),
        );
    }

    if (state === undefined || state._tag !== "Created") {
      return h.p.class("m-0 p-4 text-xs text-ink-tertiary").children(t("blogs.inspector.missing"));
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

    const siteStatusItems = [
      { value: "publish", label: t("blogs.inspector.siteStatus.publish") },
      { value: "draft", label: t("blogs.inspector.siteStatus.draft") },
      ...(rules.takesFuture
        ? [{ value: "future", label: t("blogs.inspector.siteStatus.future") }]
        : []),
    ];

    const parsedTags = parseTermList(model.tagsRaw);
    const parsedCategories = parseTermList(model.categoriesRaw);
    const decodedBody = decodeArticleBodyJson(model.bodyJson);
    const wordCount = articleBodyWordCount(decodedBody);
    const wordsLabel =
      wordCount === 1 ? t("composer.wordOne") : t("composer.wordCount", { count: wordCount });

    const actionBar = h.div
      .class(
        "flex flex-wrap items-center justify-between gap-2 border-t-[0.5px] border-hairline pt-3",
      )
      .children(
        h.div.class("flex flex-wrap items-center gap-1.5").children(
          canEditDraft &&
            Button(h, {
              variant: "secondary",
              size: "sm",
              loading: model.busyAction === "save",
              props: { disabled: busy },
              onPress: ArticleInspectorMsg.SavedDraft(),
            })
              .key("act-save")
              .children(t("blogs.action.save")),
          canEditDraft &&
            Button(h, {
              variant: "default",
              size: "sm",
              loading: model.busyAction === "publish",
              props: { disabled: busy },
              onPress: ArticleInspectorMsg.PublishedNow(),
            })
              .key("act-publish")
              .children(icon(h, Send, { class: "size-3" }), t("blogs.action.publishNow")),
          canEditDraft &&
            Button(h, {
              variant: model.scheduleOpen ? "pill-active" : "secondary",
              size: "sm",
              props: { disabled: busy },
              onPress: ArticleInspectorMsg.ToggledSchedule({ open: !model.scheduleOpen }),
            })
              .key("act-schedule")
              .children(icon(h, CalendarClock, { class: "size-3" }), t("blogs.action.schedule")),
          status === "scheduled" &&
            Button(h, {
              variant: "secondary",
              size: "sm",
              loading: model.busyAction === "unschedule",
              props: { disabled: busy },
              onPress: ArticleInspectorMsg.Unscheduled(),
            })
              .key("act-unschedule")
              .children(icon(h, Undo2, { class: "size-3" }), t("blogs.action.unschedule")),
          (status === "failed" || status === "unconfirmed") &&
            Button(h, {
              variant: "default",
              size: "sm",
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
              size: "sm",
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
              size: "sm",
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
              size: "sm",
              props: { disabled: busy },
              onPress: ArticleInspectorMsg.ToggledEditLive({ open: false }),
            })
              .key("act-cancel-live")
              .children(t("blogs.inspector.cancelEdit")),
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
        ),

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
      );

    const bodyContent = h.div
      .class(
        cn(
          "flex flex-col gap-4",
          isDocument ? "tablet:px-10 mx-auto w-full max-w-[740px] px-6 py-8" : "p-4",
        ),
      )
      .children(
        // Site + status metadata header
        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
          h.div
            .class("flex min-w-0 items-center gap-2")
            .children(
              PlatformLogo(h, state.platform, { class: "size-3.5 shrink-0" }),
              h.span
                .class("truncate text-xs font-medium text-ink-primary")
                .children(h.props.siteLabel),
              h.span
                .class("text-[11px] text-ink-tertiary")
                .children(`· ${platformMeta[state.platform].label}`),
              h.span
                .class("text-[11px] text-ink-tertiary tabular-nums")
                .children(`· ${wordsLabel}`),
            ),
          !isDocument &&
            h.div.class("flex items-center gap-1.5").children(
              Badge(h, { variant: statusInfo.badgeVariant }).children(t(statusInfo.labelKey)),
              isUnpublished &&
                Badge(h, { variant: "neutral" })
                  .key("unpublished-badge")
                  .children(t("blogs.status.unpublished")),
              isPublished &&
                state.status.permalink !== null &&
                h.a
                  .key("permalink-link")
                  .attrs({
                    href: state.status.permalink,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .class(buttonVariants({ variant: "ghost", size: "sm" }))
                  .children(
                    t("blogs.inspector.openOnSite"),
                    icon(h, ExternalLink, { class: "size-3" }),
                  ),
              Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                onPress: ArticleInspectorMsg.RequestedExpandDocument(),
              })
                .key("open-full-document-btn")
                .attrs({
                  "aria-label": t("blogs.inspector.openDocument"),
                  title: t("blogs.inspector.openDocument"),
                })
                .children(icon(h, Maximize2, { class: "size-3.5" })),
            ),
        ),

        // Error / failure / in-flight banners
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

        // Lifecycle timestamps
        state.status._tag === "Scheduled" &&
          h.p
            .key("blog-sched-time")
            .class("m-0 text-[11px] text-ink-tertiary")
            .children(
              t("blogs.inspector.scheduledFor", {
                time: formatFullArticleDate(state.status.sendAt),
              }),
            ),

        isPublished &&
          h.div
            .key("blog-pub-times")
            .class("flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-tertiary")
            .children(
              h.span.children(
                t("blogs.inspector.publishedAt", {
                  time: formatFullArticleDate(state.status.publishedAt),
                }),
              ),
              state.status.updatedAt !== null &&
                h.span.key("blog-upd-time").children(
                  t("blogs.inspector.updatedAt", {
                    time: formatFullArticleDate(state.status.updatedAt),
                  }),
                ),
              state.status.unpublishedAt !== null &&
                h.span.key("blog-unpub-time").children(
                  t("blogs.inspector.unpublishedAt", {
                    time: formatFullArticleDate(state.status.unpublishedAt),
                  }),
                ),
            ),

        // WYSIWYG Rich Editor vs Read-only body
        isEditing
          ? h.div
              .key("blog-editor-form")
              .class("flex flex-col gap-3")
              .children(
                // Borderless auto-wrapping title + subtle site rule counter
                h.div.class("flex items-start gap-2").children(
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
                    class: cn(
                      "min-h-0 flex-1 resize-none border-0 bg-transparent px-0 py-0.5 font-semibold " +
                        "text-ink-primary placeholder:text-ink-tertiary tracking-tight shadow-none " +
                        "[field-sizing:content] focus-visible:border-0 focus-visible:outline-none",
                      isDocument ? "text-[26px] leading-[34px]" : "text-[17px] leading-[24px]",
                    ),
                  }).attrs({
                    id: "blog-inspector-title",
                    name: "title",
                  }),
                  h.span
                    .class(
                      cn(
                        "mt-2 shrink-0 text-[11px] tabular-nums",
                        model.title.length > rules.maxTitleLength
                          ? "text-danger-text"
                          : "text-ink-tertiary",
                      ),
                    )
                    .children(`${model.title.length}/${rules.maxTitleLength}`),
                ),

                // Borderless excerpt
                Input(h, {
                  props: { value: model.excerpt, disabled: busy },
                  onUpdate: ({ value }) => ArticleInspectorMsg.ChangedExcerpt({ value }),
                  class:
                    "h-auto border-0 bg-transparent px-0 py-0.5 text-[13px] leading-[20px] " +
                    "text-ink-secondary shadow-none placeholder:text-ink-tertiary/80 " +
                    "focus-visible:border-0 focus-visible:outline-none",
                }).attrs({
                  id: "blog-inspector-excerpt",
                  name: "excerpt",
                  placeholder: t("blogs.editor.excerptPlaceholder"),
                  "aria-label": t("blogs.inspector.field.excerpt"),
                }),

                // Live TipTap rich body editor (shared with NewArticleDialog & QuickPostDialog)
                LazyRichEditor(h, {
                  key: `article-rich-editor-${h.props.articleId}-${isDocument ? "doc" : "pane"}`,
                  props: {
                    inputId: "blog-inspector-body",
                    mode: "rich",
                    variant: isDocument ? "document" : "borderless",
                    label: t("blogs.inspector.field.body"),
                    value: model.bodyJson,
                    placeholder: t("blogs.editor.placeholder"),
                    disabled: busy,
                    invalid: false,
                    minHeightClass: isDocument ? "min-h-[380px]" : "min-h-[180px]",
                  },
                  onEmit: {
                    Changed: ({ value }) => ArticleInspectorMsg.ChangedBodyJson({ value }),
                    Submitted: () =>
                      isPublished && model.editingLive
                        ? ArticleInspectorMsg.SubmittedLiveUpdate()
                        : ArticleInspectorMsg.SavedDraft(),
                  },
                  fallback: () =>
                    Textarea(h, {
                      variant: "embedded",
                      value: articleBodyPlainText(decodedBody),
                      rows: isDocument ? 14 : 7,
                      placeholder: t("blogs.editor.placeholder"),
                      label: t("blogs.inspector.field.body"),
                      class: "border-0 bg-transparent px-0 text-[15px] leading-[24px]",
                      onUpdate: ({ value }) => ArticleInspectorMsg.ChangedBodyJson({ value }),
                    }).attrs({ id: "blog-inspector-body", name: "body" }),
                }),

                // Compact metadata row (Tags, Categories, Site delivery)
                h.div
                  .class(
                    "grid grid-cols-1 gap-2.5 border-t-[0.5px] border-hairline pt-3 " +
                      (isDocument ? "tablet:grid-cols-3" : ""),
                  )
                  .children(
                    h.div.class("flex flex-col gap-1").children(
                      h.div
                        .class("flex items-center justify-between text-[11px]")
                        .children(
                          h.label
                            .attr("for", "blog-inspector-tags")
                            .class("font-medium text-ink-secondary")
                            .children(t("blogs.inspector.field.tags")),
                          h.span
                            .class(
                              parsedTags.length > rules.maxTags
                                ? "text-danger-text tabular-nums"
                                : "text-ink-tertiary tabular-nums",
                            )
                            .children(`${parsedTags.length}/${rules.maxTags}`),
                        ),
                      Input(h, {
                        props: { value: model.tagsRaw, disabled: busy },
                        onUpdate: ({ value }) => ArticleInspectorMsg.ChangedTags({ value }),
                        class: "h-7 text-xs",
                      }).attrs({
                        id: "blog-inspector-tags",
                        name: "tags",
                        placeholder: t("blogs.inspector.field.tagsPlaceholder"),
                        "aria-label": t("blogs.inspector.field.tags"),
                      }),
                    ),

                    rules.maxCategories > 0 &&
                      h.div
                        .key("blog-categories-field")
                        .class("flex flex-col gap-1")
                        .children(
                          h.div
                            .class("flex items-center justify-between text-[11px]")
                            .children(
                              h.label
                                .attr("for", "blog-inspector-categories")
                                .class("font-medium text-ink-secondary")
                                .children(t("blogs.inspector.field.categories")),
                              h.span
                                .class(
                                  parsedCategories.length > rules.maxCategories
                                    ? "text-danger-text tabular-nums"
                                    : "text-ink-tertiary tabular-nums",
                                )
                                .children(`${parsedCategories.length}/${rules.maxCategories}`),
                            ),
                          Input(h, {
                            props: { value: model.categoriesRaw, disabled: busy },
                            onUpdate: ({ value }) =>
                              ArticleInspectorMsg.ChangedCategories({ value }),
                            class: "h-7 text-xs",
                          }).attrs({
                            id: "blog-inspector-categories",
                            name: "categories",
                            placeholder: t("blogs.inspector.field.categoriesPlaceholder"),
                            "aria-label": t("blogs.inspector.field.categories"),
                          }),
                        ),

                    canEditDraft &&
                      h.div
                        .key("blog-site-status-field")
                        .class("flex flex-col gap-1")
                        .children(
                          h.span
                            .class("text-[11px] font-medium text-ink-secondary")
                            .children(t("blogs.inspector.field.siteStatus")),
                          Select(h, {
                            key: "blog-site-status-select",
                            props: {
                              open: model.siteStatusSelectOpen,
                              value: model.siteStatus,
                              side: "top",
                              align: "start",
                              sideOffset: 4,
                              items: siteStatusItems,
                            },
                            onEmit: {
                              RequestedOpen: () =>
                                ArticleInspectorMsg.SetSiteStatusSelectOpen({ open: true }),
                              RequestedClose: () =>
                                ArticleInspectorMsg.SetSiteStatusSelectOpen({ open: false }),
                              Picked: ({ value }) =>
                                isSiteStatus(value)
                                  ? ArticleInspectorMsg.ChangedSiteStatus({ value })
                                  : undefined,
                              Settled: () => undefined,
                            },
                            view: (select) =>
                              h.div.class("inline-flex").children(
                                SelectTrigger(h, select, {
                                  variant: "field",
                                  size: "sm",
                                  label: t("blogs.inspector.field.siteStatus"),
                                  class: "h-7 w-full justify-between text-xs",
                                }),
                                select.mounted &&
                                  SelectPositioner(h, select).children(
                                    SelectPopup(h, select, {
                                      label: t("blogs.inspector.field.siteStatus"),
                                    }).children(
                                      ...siteStatusItems.map((item) =>
                                        SelectItem(h, select, {
                                          value: item.value,
                                          label: item.label,
                                        }),
                                      ),
                                    ),
                                  ),
                              ),
                          }),
                        ),
                  ),

                model.scheduleOpen &&
                  h.div
                    .key("blog-schedule-row")
                    .class(
                      "flex flex-col gap-2 rounded-control border-[0.5px] border-hairline bg-canvas p-2.5",
                    )
                    .children(
                      h.label
                        .attr("for", "blog-inspector-schedule-at")
                        .class("text-[11px] font-medium text-ink-secondary")
                        .children(t("blogs.inspector.scheduleAt")),
                      h.div.class("flex items-center gap-2").children(
                        h.div.class("min-w-0 flex-1").children(
                          ScheduleDateTimePicker(h, {
                            key: "blog-inspector-schedule-picker",
                            props: {
                              id: "blog-inspector-schedule-at",
                              open: model.schedulePickerOpen,
                              value: model.scheduleInput,
                              label: t("blogs.inspector.scheduleAt"),
                              variant: "field",
                              disabled: model.busyAction === "schedule",
                              timeZoneLabel: localBlogTimeZone(),
                            },
                            onEmit: {
                              RequestedOpen: () =>
                                ArticleInspectorMsg.SetSchedulePickerOpen({ open: true }),
                              RequestedClose: () =>
                                ArticleInspectorMsg.SetSchedulePickerOpen({ open: false }),
                              Changed: ({ value }) =>
                                ArticleInspectorMsg.ChangedScheduleInput({ value }),
                            },
                          }),
                        ),
                        Button(h, {
                          variant: "default",
                          size: "sm",
                          loading: model.busyAction === "schedule",
                          onPress: ArticleInspectorMsg.ConfirmedSchedule(),
                        }).children(t("blogs.action.confirmSchedule")),
                      ),
                    ),
              )
          : h.div
              .key("blog-readonly-view")
              .class("flex flex-col gap-3")
              .children(
                h.h2
                  .class(
                    cn(
                      "text-ink-primary m-0 font-semibold tracking-tight",
                      isDocument ? "text-[26px] leading-[34px]" : "text-base",
                    ),
                  )
                  .children(state.content.title.trim() || t("blogs.untitled")),
                state.content.excerpt !== null &&
                  h.p
                    .key("blog-excerpt-read")
                    .class("m-0 text-[13px] leading-relaxed text-ink-tertiary")
                    .children(state.content.excerpt),
                h.div
                  .class(
                    isDocument
                      ? "py-2"
                      : "rounded-control border-[0.5px] border-hairline bg-canvas p-3",
                  )
                  .children(renderBodyReadOnly(h, state.content.body)),
                (state.content.tags.length > 0 || state.content.categories.length > 0) &&
                  h.div
                    .key("blog-terms-read")
                    .class("flex flex-wrap gap-1.5")
                    .children(
                      ...state.content.categories.map((cat, idx) =>
                        Badge(h, { variant: "brand" }).key(`cat-${idx}`).children(cat),
                      ),
                      ...state.content.tags.map((tag, idx) =>
                        Badge(h, { variant: "neutral" }).key(`tag-${idx}`).children(`#${tag}`),
                      ),
                    ),
              ),

        actionBar,
      );

    if (!isDocument) {
      return bodyContent;
    }

    // Full-canvas calm document studio wrapper with breadcrumb header
    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas").children(
      h.header
        .class(
          "flex h-11 shrink-0 items-center justify-between gap-3 " +
            "border-b-[0.5px] border-hairline px-4",
        )
        .children(
          h.div.class("flex min-w-0 items-center gap-1.5").children(
            Button(h, {
              variant: "pill-ghost",
              size: "pill-compact",
              onPress: ArticleInspectorMsg.RequestedCloseDocument(),
            }).children(icon(h, ArrowLeft, { class: "size-3.5" }), t("blogs.title")),
            icon(h, ChevronRight, { class: "size-3 shrink-0 text-ink-tertiary" }),
            h.span
              .class("truncate text-xs font-medium text-ink-primary")
              .children(model.title.trim() || state.content.title.trim() || t("blogs.untitled")),
          ),
          h.div.class("flex shrink-0 items-center gap-1.5").children(
            Badge(h, { variant: statusInfo.badgeVariant }).children(t(statusInfo.labelKey)),
            isPublished &&
              state.status.permalink !== null &&
              h.a
                .key("doc-header-permalink")
                .attrs({
                  href: state.status.permalink,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(buttonVariants({ variant: "pill-ghost", size: "pill-compact" }))
                .children(
                  t("blogs.inspector.openOnSite"),
                  icon(h, ExternalLink, { class: "size-3" }),
                ),
          ),
        ),
      h.div.class("min-h-0 flex-1 overflow-y-auto").children(bodyContent),
    );
  },
});
