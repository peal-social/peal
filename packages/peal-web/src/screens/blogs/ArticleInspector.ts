import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { CalendarClock, ExternalLink, Pencil, RefreshCw, Send, Trash2, Undo2 } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Block, Body } from "peal-domain-blogs/Article/Body";
import { SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf } from "peal-domain-blogs/Article/SiteRules";
import type { Written } from "peal-domain-blogs/Article/State";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { PlatformLogo } from "#lib/brand-logos";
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
  bodyToMarkdown,
  buildArticleContent,
  decodeBlogDomainFailure,
  formatBlogDomainError,
  formatFullArticleDate,
  formatTermList,
  localBlogTimeZone,
  parseTermList,
} from "./shared.ts";

const isSiteStatus = Schema.is(SiteStatus);

const ArticleInspectorProps = Schema.Struct({
  workspaceId: WorkspaceId,
  articleId: ArticleId,
  siteLabel: Schema.String,
});

const EditorTabSchema = Schema.Literals(["write", "preview"]);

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
  bodyMarkdown: Schema.String,
  tagsRaw: Schema.String,
  categoriesRaw: Schema.String,
  siteStatus: SiteStatus,
  siteStatusSelectOpen: Schema.Boolean,
  editorTab: EditorTabSchema,
  editingLive: Schema.Boolean,
  scheduleOpen: Schema.Boolean,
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
    bodyMarkdown: Schema.String,
    tagsRaw: Schema.String,
    categoriesRaw: Schema.String,
    siteStatus: SiteStatus,
  },
  ChangedTitle: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedBody: { value: Schema.String },
  ChangedTags: { value: Schema.String },
  ChangedCategories: { value: Schema.String },
  SetSiteStatusSelectOpen: { open: Schema.Boolean },
  ChangedSiteStatus: { value: SiteStatus },
  SelectedEditorTab: { tab: EditorTabSchema },
  ToggledEditLive: { open: Schema.Boolean },
  ToggledSchedule: { open: Schema.Boolean },
  ChangedScheduleInput: { value: Schema.String },
  ToggledConfirmDelete: { open: Schema.Boolean },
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
              ? "m-0 text-sm font-semibold text-ink-primary"
              : "m-0 text-xs font-semibold text-ink-primary",
          )
          .children(text);
      },
      paragraph: (b) => {
        const text = (b.content ?? []).map((n) => (n.type === "text" ? n.text : "\n")).join("");
        return h.p
          .key(key)
          .class("m-0 whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary")
          .children(text);
      },
      codeBlock: (b) => {
        const code = (b.content ?? []).map((n) => n.text).join("");
        return h.pre
          .key(key)
          .class(
            "m-0 overflow-x-auto rounded-control border-[0.5px] border-hairline bg-canvas p-2.5 " +
              "font-mono text-[11.5px] leading-relaxed text-ink-primary",
          )
          .children(h.code.children(code));
      },
      blockquote: (b) =>
        h.blockquote
          .key(key)
          .class(
            "m-0 border-l-2 border-brand/50 pl-3 text-xs italic leading-relaxed text-ink-secondary",
          )
          .children(
            ...b.content.map((child, idx) => renderBlockReadOnly(h, child, `${key}-bq-${idx}`)),
          ),
      bulletList: (b) =>
        h.ul
          .key(key)
          .class("m-0 flex list-disc flex-col gap-1 pl-4 text-xs text-ink-secondary")
          .children(
            ...b.content.map((item, idx) =>
              h.li
                .key(`${key}-li-${idx}`)
                .children(
                  ...item.content.map((child, cIdx) =>
                    renderBlockReadOnly(h, child, `${key}-li-${idx}-${cIdx}`),
                  ),
                ),
            ),
          ),
      orderedList: (b) =>
        h.ol
          .key(key)
          .class("m-0 flex list-decimal flex-col gap-1 pl-4 text-xs text-ink-secondary")
          .children(
            ...b.content.map((item, idx) =>
              h.li
                .key(`${key}-oli-${idx}`)
                .children(
                  ...item.content.map((child, cIdx) =>
                    renderBlockReadOnly(h, child, `${key}-oli-${idx}-${cIdx}`),
                  ),
                ),
            ),
          ),
      horizontalRule: () => h.hr.key(key).class("my-1 border-0 border-t-[0.5px] border-hairline"),
      image: (b) =>
        h.p
          .key(key)
          .class("m-0 text-[11px] text-ink-tertiary")
          .children(b.attrs.alt.length > 0 ? `[Image: ${b.attrs.alt}]` : "[Embedded image]"),
    }),
  );

const renderBodyReadOnly = <Msg>(h: Html.H<Msg>, body: Body) =>
  h.div
    .class("flex flex-col gap-2.5")
    .children(...body.content.map((block, idx) => renderBlockReadOnly(h, block, `b-${idx}`)));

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
 * Self-contained Blogs article details & editor pane mounted inside `SplitInspector`.
 * Reads `BlogsUI.Details` directly so selecting or editing an article never re-renders the list.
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
          bodyMarkdown: bodyToMarkdown(state.content.body),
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
    bodyMarkdown: "",
    tagsRaw: "",
    categoriesRaw: "",
    siteStatus: "publish" as const,
    siteStatusSelectOpen: false,
    editorTab: "write" as const,
    editingLive: false,
    scheduleOpen: false,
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
            bodyMarkdown: payload.bodyMarkdown,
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

    ChangedBody: ($, { value }) => $.evolve({ bodyMarkdown: value, error: null }),

    ChangedTags: ($, { value }) => $.evolve({ tagsRaw: value, error: null }),

    ChangedCategories: ($, { value }) => $.evolve({ categoriesRaw: value, error: null }),

    SetSiteStatusSelectOpen: ($, { open }) => $.evolve({ siteStatusSelectOpen: open }),

    ChangedSiteStatus: ($, { value }) =>
      $.evolve({ siteStatus: value, siteStatusSelectOpen: false, error: null }),

    SelectedEditorTab: ($, { tab }) => $.evolve({ editorTab: tab }),

    ToggledEditLive: ($, { open }) => $.evolve({ editingLive: open, error: null }),

    ToggledSchedule: ($, { open }) =>
      $.evolve({
        scheduleOpen: open,
        scheduleInput:
          open && $.model.scheduleInput === "" ? defaultScheduleInput() : $.model.scheduleInput,
        error: null,
      }),

    ChangedScheduleInput: ($, { value }) => $.evolve({ scheduleInput: value, error: null }),

    ToggledConfirmDelete: ($, { open }) => $.evolve({ confirmDelete: open }),

    SavedDraft: ($) => {
      const snap = Option.getOrUndefined(AsyncResult.value($.queries.details));
      const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
      if (state === undefined || state._tag !== "Created" || $.model.busyAction !== null) {
        return $.model;
      }
      const content = buildArticleContent({
        title: $.model.title,
        excerpt: $.model.excerpt,
        bodyMarkdown: $.model.bodyMarkdown,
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
        bodyMarkdown: $.model.bodyMarkdown,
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
        bodyMarkdown: $.model.bodyMarkdown,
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
        bodyMarkdown: $.model.bodyMarkdown,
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
    const loading = AsyncResult.isInitial(h.queries.details);
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.details));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);

    if (loading) {
      return h.div
        .class("flex flex-col gap-3 p-4")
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

    const previewBody = buildArticleContent({
      title: model.title,
      excerpt: model.excerpt,
      bodyMarkdown: model.bodyMarkdown,
      tagsRaw: model.tagsRaw,
      categoriesRaw: model.categoriesRaw,
      siteStatus: model.siteStatus,
      platform: state.platform,
    }).body;

    const parsedTags = parseTermList(model.tagsRaw);
    const parsedCategories = parseTermList(model.categoriesRaw);

    return h.div.class("flex flex-col gap-4 p-4").children(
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
          ),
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

      // Editor vs Read-only body
      isEditing
        ? h.div
            .key("blog-editor-form")
            .class("flex flex-col gap-3")
            .children(
              h.div.class("flex flex-col gap-1").children(
                h.div
                  .class("flex items-center justify-between text-[11px]")
                  .children(
                    h.label
                      .attr("for", "blog-inspector-title")
                      .class("font-medium text-ink-secondary")
                      .children(t("blogs.inspector.field.title")),
                    h.span
                      .class(
                        model.title.length > rules.maxTitleLength
                          ? "text-danger-text tabular-nums"
                          : "text-ink-tertiary tabular-nums",
                      )
                      .children(`${model.title.length}/${rules.maxTitleLength}`),
                  ),
                Input(h, {
                  props: { value: model.title },
                  onUpdate: ({ value }) => ArticleInspectorMsg.ChangedTitle({ value }),
                }).attrs({
                  id: "blog-inspector-title",
                  name: "title",
                  placeholder: t("blogs.inspector.field.titlePlaceholder"),
                  "aria-label": t("blogs.inspector.field.title"),
                }),
              ),

              h.div.class("flex flex-col gap-1").children(
                h.label
                  .attr("for", "blog-inspector-excerpt")
                  .class("text-[11px] font-medium text-ink-secondary")
                  .children(t("blogs.inspector.field.excerpt")),
                Textarea(h, {
                  value: model.excerpt,
                  rows: 2,
                  placeholder: t("blogs.inspector.field.excerptPlaceholder"),
                  label: t("blogs.inspector.field.excerpt"),
                  onUpdate: ({ value }) => ArticleInspectorMsg.ChangedExcerpt({ value }),
                }).attrs({ id: "blog-inspector-excerpt", name: "excerpt" }),
              ),

              h.div.class("flex flex-col gap-1.5").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.label
                    .attr("for", "blog-inspector-body")
                    .class("text-[11px] font-medium text-ink-secondary")
                    .children(t("blogs.inspector.field.body")),
                  h.div.class("flex items-center gap-0.5").children(
                    Button(h, {
                      variant: model.editorTab === "write" ? "pill-active" : "pill-ghost",
                      size: "pill-compact",
                      onPress: ArticleInspectorMsg.SelectedEditorTab({ tab: "write" }),
                    }).children(t("blogs.inspector.write")),
                    Button(h, {
                      variant: model.editorTab === "preview" ? "pill-active" : "pill-ghost",
                      size: "pill-compact",
                      onPress: ArticleInspectorMsg.SelectedEditorTab({ tab: "preview" }),
                    }).children(t("blogs.inspector.preview")),
                  ),
                ),
                model.editorTab === "write"
                  ? Textarea(h, {
                      value: model.bodyMarkdown,
                      rows: 8,
                      placeholder: t("blogs.inspector.field.bodyPlaceholder"),
                      label: t("blogs.inspector.field.body"),
                      class: "font-mono text-xs leading-relaxed",
                      onUpdate: ({ value }) => ArticleInspectorMsg.ChangedBody({ value }),
                    }).attrs({ id: "blog-inspector-body", name: "body" })
                  : h.div
                      .key("blog-body-preview")
                      .class(
                        "min-h-[168px] rounded-control border-[0.5px] border-hairline bg-canvas p-3",
                      )
                      .children(renderBodyReadOnly(h, previewBody)),
              ),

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
                  props: { value: model.tagsRaw },
                  onUpdate: ({ value }) => ArticleInspectorMsg.ChangedTags({ value }),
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
                      props: { value: model.categoriesRaw },
                      onUpdate: ({ value }) => ArticleInspectorMsg.ChangedCategories({ value }),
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
                        side: "bottom",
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
                            class: "w-full justify-between",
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
                      Input(h, {
                        props: { value: model.scheduleInput },
                        onUpdate: ({ value }) =>
                          ArticleInspectorMsg.ChangedScheduleInput({ value }),
                        class: "flex-1",
                      }).attrs({
                        id: "blog-inspector-schedule-at",
                        name: "scheduleAt",
                        type: "datetime-local",
                        "aria-label": t("blogs.inspector.scheduleAt"),
                      }),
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
                .class("m-0 text-base font-semibold tracking-tight text-ink-primary")
                .children(state.content.title.trim() || t("blogs.untitled")),
              state.content.excerpt !== null &&
                h.p
                  .key("blog-excerpt-read")
                  .class("m-0 text-xs leading-relaxed text-ink-tertiary")
                  .children(state.content.excerpt),
              h.div
                .class("rounded-control border-[0.5px] border-hairline bg-canvas p-3")
                .children(renderBodyReadOnly(h, state.content.body)),
              (state.content.tags.length > 0 || state.content.categories.length > 0) &&
                h.div
                  .key("blog-terms-read")
                  .class("flex flex-wrap gap-1.5")
                  .children(
                    ...state.content.categories.map((cat) =>
                      Badge(h, { variant: "brand" }).key(`cat-${cat}`).children(cat),
                    ),
                    ...state.content.tags.map((tag) =>
                      Badge(h, { variant: "neutral" }).key(`tag-${tag}`).children(`#${tag}`),
                    ),
                  ),
            ),

      // Action bar
      h.div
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
                onPress: ArticleInspectorMsg.SavedDraft(),
              })
                .key("btn-save")
                .attr("disabled", busy ? "" : undefined)
                .children(t("blogs.action.save")),
            canEditDraft &&
              Button(h, {
                variant: "default",
                size: "sm",
                loading: model.busyAction === "publish",
                onPress: ArticleInspectorMsg.PublishedNow(),
              })
                .key("btn-publish-now")
                .attr("disabled", busy ? "" : undefined)
                .children(icon(h, Send, { class: "size-3" }), t("blogs.action.publishNow")),
            canEditDraft &&
              Button(h, {
                variant: model.scheduleOpen ? "pill-active" : "pill",
                size: "sm",
                onPress: ArticleInspectorMsg.ToggledSchedule({ open: !model.scheduleOpen }),
              })
                .key("btn-schedule-toggle")
                .attr("disabled", busy ? "" : undefined)
                .children(icon(h, CalendarClock, { class: "size-3" }), t("blogs.action.schedule")),
            status === "scheduled" &&
              Button(h, {
                variant: "secondary",
                size: "sm",
                loading: model.busyAction === "unschedule",
                onPress: ArticleInspectorMsg.Unscheduled(),
              })
                .key("btn-unschedule")
                .attr("disabled", busy ? "" : undefined)
                .children(icon(h, Undo2, { class: "size-3" }), t("blogs.action.unschedule")),
            (status === "failed" || status === "unconfirmed") &&
              Button(h, {
                variant: "default",
                size: "sm",
                loading: model.busyAction === "retry",
                onPress: ArticleInspectorMsg.Retried(),
              })
                .key("btn-retry")
                .attr("disabled", busy ? "" : undefined)
                .children(icon(h, RefreshCw, { class: "size-3" }), t("blogs.action.retry")),
            isPublished &&
              !isUnpublished &&
              !model.editingLive &&
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: ArticleInspectorMsg.ToggledEditLive({ open: true }),
              })
                .key("btn-edit-live")
                .attr("disabled", busy || changeInFlight ? "" : undefined)
                .children(icon(h, Pencil, { class: "size-3" }), t("blogs.inspector.editLive")),
            isPublished &&
              !isUnpublished &&
              model.editingLive &&
              Button(h, {
                variant: "default",
                size: "sm",
                loading: model.busyAction === "update",
                onPress: ArticleInspectorMsg.SubmittedLiveUpdate(),
              })
                .key("btn-update-site")
                .attr("disabled", busy ? "" : undefined)
                .children(t("blogs.action.updateOnSite")),
            isPublished &&
              !isUnpublished &&
              model.editingLive &&
              Button(h, {
                variant: "ghost",
                size: "sm",
                onPress: ArticleInspectorMsg.ToggledEditLive({ open: false }),
              })
                .key("btn-cancel-live")
                .children(t("blogs.inspector.cancelEdit")),
            isPublished &&
              !isUnpublished &&
              !model.editingLive &&
              Button(h, {
                variant: "ghost",
                size: "sm",
                loading: model.busyAction === "unpublish",
                onPress: ArticleInspectorMsg.Unpublished(),
              })
                .key("btn-unpublish")
                .attr("disabled", busy || changeInFlight ? "" : undefined)
                .children(t("blogs.action.unpublish")),
          ),
          status !== "publishing" &&
            !changeInFlight &&
            (model.confirmDelete
              ? h.div
                  .key("delete-confirm-group")
                  .class("flex items-center gap-1")
                  .children(
                    Button(h, {
                      variant: "destructive",
                      size: "sm",
                      loading: model.busyAction === "delete",
                      onPress: ArticleInspectorMsg.Deleted(),
                    }).children(t("blogs.action.confirmDelete")),
                    Button(h, {
                      variant: "ghost",
                      size: "sm",
                      onPress: ArticleInspectorMsg.ToggledConfirmDelete({ open: false }),
                    }).children(t("blogs.inspector.cancelEdit")),
                  )
              : Button(h, {
                  variant: "ghost",
                  size: "sm",
                  onPress: ArticleInspectorMsg.ToggledConfirmDelete({ open: true }),
                })
                  .key("btn-delete")
                  .attr("disabled", busy ? "" : undefined)
                  .children(
                    icon(h, Trash2, { class: "size-3 text-danger-text" }),
                    t("blogs.action.delete"),
                  )),
        ),
    );
  },
});
