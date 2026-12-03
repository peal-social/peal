import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, List, PenSquare, Plus, Send, Trash2 } from "lucide";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import { uiTabs } from "peal-ui/effect/overlays";
import {
  inputClasses,
  labelClasses,
  textareaClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Posts List / Drafts / Approvals / Calendar Page
// ---------------------------------------------------------------------------

const PostsListMsg = UiSchema.TaggedEnum({
  ChangedLayout: { layout: Schema.Literals(["calendar", "list"]) },
  ChangedTab: { tab: Schema.String },
});

export const PostsPage = Html.component({
  message: PostsListMsg,
  model: Schema.Struct({
    layout: Schema.Literals(["calendar", "list"]),
    tab: Schema.String,
  }),
  name: "PostsPage",
  props: Schema.Struct({
    initialLayout: Schema.Literals(["calendar", "list"]),
    initialTab: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    posts: {
      args: () => ({ input: {} }),
      query: PublishingUI.List,
    },
  },
}).make({
  init: ($) => ({
    layout: $.props.initialLayout,
    tab: $.props.initialTab,
  }),
  update: {
    ChangedLayout: ($, { layout }) => $.evolve({ layout }),
    ChangedTab: ($, { tab }) => $.evolve({ tab }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const newPostHref = localizePath(`/${ws}/posts/new`, h.props.locale);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div.class("flex items-center gap-1").children(
          uiButton(h, {
            onPress: PostsListMsg.ChangedLayout({ layout: "list" }),
            size: "sm",
            variant: model.layout === "list" ? "secondary" : "ghost",
          }).children(icon(h, List, "size-3.5"), tr.t("Posts.List.layoutList")),
          uiButton(h, {
            onPress: PostsListMsg.ChangedLayout({ layout: "calendar" }),
            size: "sm",
            variant: model.layout === "calendar" ? "secondary" : "ghost",
          }).children(icon(h, Calendar, "size-3.5"), tr.t("Posts.List.layoutCalendar")),
        ),
        uiLinkButton(h, { href: newPostHref, size: "sm" }).children(
          icon(h, Plus, "size-3.5"),
          tr.t("Posts.List.newPost"),
        ),
      ),
      AsyncResult.match(h.queries.posts, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Posts.List.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () =>
          h.div
            .class("flex flex-col gap-2")
            .children(uiSkeleton(h, "h-16 w-full"), uiSkeleton(h, "h-16 w-full")),
        onSuccess: ({ value }) => {
          const all = value.items;
          const drafts = all.filter((p) => p.status === "draft");
          const approvals = all.filter((p) => p.status === "pendingApproval");

          const filterFor = (tab: string) =>
            tab === "drafts" ? drafts : tab === "approvals" ? approvals : all;

          return uiTabs(h, {
            key: "posts-tabs",
            onChange: (tab) => PostsListMsg.ChangedTab({ tab }),
            panel: (active) => {
              const items = filterFor(active);

              if (items.length === 0) {
                return uiEmptyState(h, {
                  action: uiLinkButton(h, {
                    href: newPostHref,
                    size: "sm",
                  }).children(icon(h, PenSquare, "size-3.5"), tr.t("Posts.List.newPost")),
                  description: tr.t("Posts.List.empty"),
                  title: tr.t("Posts.List.emptyTitle"),
                });
              }

              return uiListFrame(
                h,
                ...items.map((post) =>
                  h.a
                    .key(post.postId)
                    .attr("href", localizePath(`/${ws}/posts/${post.postId}`, h.props.locale))
                    .class(
                      "flex items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/40",
                    )
                    .children(
                      h.div
                        .class("min-w-0 flex-1")
                        .children(
                          h.p.class("truncate font-medium text-foreground").children(post.postId),
                          post.scheduledAt !== null &&
                            h.p
                              .class("mt-0.5 text-xs text-muted-foreground")
                              .children(String(post.scheduledAt)),
                        ),
                      uiBadge(h, post.status, "secondary"),
                    ),
                ),
              );
            },
            tabs: [
              {
                count: all.length,
                label: tr.t("Posts.List.title"),
                value: "all",
              },
              {
                count: drafts.length,
                label: tr.t("Posts.List.view", { view: "drafts" }),
                value: "drafts",
              },
              {
                count: approvals.length,
                label: tr.t("Posts.List.view", { view: "approval" }),
                value: "approvals",
              },
            ],
            value: model.tab,
          });
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Composer Page (/posts/new)
// ---------------------------------------------------------------------------

const ComposerMsg = UiSchema.TaggedEnum({
  ChangedScheduledAt: { value: Schema.String },
  ChangedText: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ClickedPublishNow: {},
  ClickedSaveDraft: {},
  ClickedSchedule: {},
  Failed: { message: Schema.String },
  Saved: { postId: Schema.String },
  ToggledChannel: { accountId: Schema.String, checked: Schema.Boolean },
});

const newPostId = (): PostId =>
  PostId.make(`post_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`);

const newTargetId = (): PostTargetId =>
  PostTargetId.make(`tgt_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`);

export const PostComposerPage = Html.component({
  message: ComposerMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    scheduledAt: Schema.String,
    selectedChannels: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    text: Schema.String,
    title: Schema.String,
  }),
  name: "PostComposerPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({
    error: null,
    scheduledAt: "",
    selectedChannels: [],
    submitting: false,
    text: "",
    title: "",
  }),
  update: {
    ChangedScheduledAt: ($, { value }) => $.evolve({ error: null, scheduledAt: value }),
    ChangedText: ($, { value }) => $.evolve({ error: null, text: value }),
    ChangedTitle: ($, { value }) => $.evolve({ error: null, title: value }),
    ClickedPublishNow: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const postId = newPostId();

      return $.evolve({ error: null, submitting: true }).run(
        PublishingUI.CreatePost.make({
          input: {
            content: {
              parts: [{ delaySeconds: 0, media: [], text: $.model.text }],
            },
            postId,
            targets: $.model.selectedChannels.map((id) => ({
              socialAccountId: SocialAccountId.make(id),
              targetId: newTargetId(),
            })),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (f) => ComposerMsg.Failed({ message: f._tag }),
            onSuccess: () => ComposerMsg.Saved({ postId }),
          }),
        ),
      );
    },
    ClickedSaveDraft: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const postId = newPostId();

      return $.evolve({ error: null, submitting: true }).run(
        PublishingUI.CreatePost.make({
          input: {
            content: {
              parts: [{ delaySeconds: 0, media: [], text: $.model.text }],
            },
            postId,
            targets: $.model.selectedChannels.map((id) => ({
              socialAccountId: SocialAccountId.make(id),
              targetId: newTargetId(),
            })),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (f) => ComposerMsg.Failed({ message: f._tag }),
            onSuccess: () => ComposerMsg.Saved({ postId }),
          }),
        ),
      );
    },
    ClickedSchedule: ($) => $.evolve({ error: null }),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Saved: ($, { postId }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ submitting: false }).run(
        ShowToastCommand.make({
          id: `draft-saved-${postId}`,
          title: tr.t("Posts.Composer.saved"),
          type: "success",
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          AppRoute.WorkspacePostDetail({
            params: { postId, workspaceId: $.props.workspaceId },
          }),
        ).pipe(Command.asNoop),
      );
    },
    ToggledChannel: ($, { accountId, checked }) =>
      $.evolve({
        selectedChannels: checked
          ? [...new Set([...$.model.selectedChannels, accountId])]
          : $.model.selectedChannels.filter((id) => id !== accountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const channels = AsyncResult.match(h.queries.roster, {
      onFailure: () => [],
      onInitial: () => [],
      onSuccess: ({ value }) =>
        Option.match(value.state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts)
              .map(([socialAccountId, info]) => ({ ...info, socialAccountId }))
              .filter((a) => a.status === "active"),
        }),
    });

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-5 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      // Channel selection
      h.div.class("flex flex-col gap-2").children(
        h.p
          .class("text-xs font-medium text-muted-foreground")
          .children(tr.t("Posts.Composer.channelsLegend")),
        channels.length === 0
          ? h.p
              .class("text-xs text-muted-foreground")
              .children(tr.t("Posts.Composer.channelsEmpty"))
          : h.div.class("flex flex-wrap gap-2").children(
              ...channels.map((ch) => {
                const checked = model.selectedChannels.includes(ch.socialAccountId);

                return h.label
                  .key(ch.socialAccountId)
                  .class(
                    "inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs",
                  )
                  .children(
                    uiCheckbox(h, {
                      checked,
                      onToggle: (next) =>
                        ComposerMsg.ToggledChannel({
                          accountId: ch.socialAccountId,
                          checked: next,
                        }),
                    }),
                    platformMark(h, ch.platform, "size-3.5 shrink-0"),
                    h.span(ch.handle ?? ch.platform),
                  );
              }),
            ),
      ),
      // Title & Body
      h.div.class("flex flex-col gap-1.5").children(
        h.label
          .attr("for", "post-title")
          .class(labelClasses)
          .children(tr.t("Articles.editor.title")),
        h.input
          .attrs({ id: "post-title", type: "text" })
          .class(inputClasses)
          .value(model.title)
          .on("input", ({ value }) => ComposerMsg.ChangedTitle({ value })),
      ),
      h.div.class("flex flex-col gap-1.5").children(
        h.label
          .attr("for", "post-text")
          .class(labelClasses)
          .children(tr.t("Posts.Composer.textLabel")),
        h.textarea
          .attrs({
            id: "post-text",
            placeholder: tr.t("Posts.Composer.textPlaceholder"),
            rows: "6",
          })
          .class(textareaClasses)
          .value(model.text)
          .on("input", ({ value }) => ComposerMsg.ChangedText({ value })),
      ),
      // Actions
      h.div.class("flex flex-wrap items-center justify-between gap-3 pt-2").children(
        h.input
          .attrs({
            "aria-label": tr.t("Posts.Composer.scheduleLegend"),
            type: "datetime-local",
          })
          .class(Html.classNames(inputClasses, "w-auto"))
          .value(model.scheduledAt)
          .on("input", ({ value }) => ComposerMsg.ChangedScheduledAt({ value })),
        h.div.class("flex items-center gap-2").children(
          uiButton(h, {
            disabled: model.submitting,
            onPress: ComposerMsg.ClickedSaveDraft(),
            variant: "outline",
          }).children(tr.t("Posts.Composer.saveDraft")),
          uiButton(h, {
            disabled: model.submitting,
            onPress: ComposerMsg.ClickedPublishNow(),
          }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Detail Page (/posts/:postId)
// ---------------------------------------------------------------------------

const PostDetailMsg = UiSchema.TaggedEnum({
  ClickedDelete: {},
  ClickedSendNow: {},
  Deleted: {},
  Failed: { message: Schema.String },
  Sent: {},
});

export const PostDetailPage = Html.component({
  message: PostDetailMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
  }),
  name: "PostDetailPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    postId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.Details,
    },
  },
}).make({
  init: () => ({ error: null }),
  update: {
    ClickedDelete: ($) =>
      $.evolve({ error: null }).run(
        PublishingUI.DeletePost.make({
          input: { postId: PostId.make($.props.postId) },
        }).pipe(
          Command.match({
            onFailure: (f) => PostDetailMsg.Failed({ message: f._tag }),
            onSuccess: () => PostDetailMsg.Deleted(),
          }),
        ),
      ),
    ClickedSendNow: ($) =>
      $.evolve({ error: null }).run(
        PublishingUI.SendPost.make({
          input: { postId: PostId.make($.props.postId) } as never,
        }).pipe(
          Command.match({
            onFailure: (f) => PostDetailMsg.Failed({ message: f._tag }),
            onSuccess: () => PostDetailMsg.Sent(),
          }),
        ),
      ),
    Deleted: ($) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.WorkspacePosts({
            params: { workspaceId: $.props.workspaceId },
            search: {},
          }),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { message }) => $.evolve({ error: message }),
    Sent: ($) => $.evolve({ error: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      AsyncResult.match(h.queries.details, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Posts.Composer.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () => uiSkeleton(h, "h-40 w-full"),
        onSuccess: ({ value }) =>
          Option.match(value.state, {
            onNone: () =>
              uiAlert(h, {
                description: tr.t("PostDetail.errors.notFound"),
                variant: "destructive",
              }),
            onSome: (post) =>
              post._tag === "Absent"
                ? uiAlert(h, {
                    description: tr.t("PostDetail.errors.notFound"),
                    variant: "destructive",
                  })
                : h.div.class("flex flex-col gap-4").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.div
                        .class("flex items-center gap-2")
                        .children(
                          h.h2.class("text-base font-semibold").children(h.props.postId),
                          uiBadge(h, post._tag, "secondary"),
                        ),
                      h.div.class("flex items-center gap-2").children(
                        post._tag === "Created" &&
                          uiButton(h, {
                            onPress: PostDetailMsg.ClickedSendNow(),
                            size: "sm",
                          }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
                        uiButton(h, {
                          onPress: PostDetailMsg.ClickedDelete(),
                          size: "sm",
                          variant: "destructive",
                        }).children(icon(h, Trash2, "size-3.5"), tr.t("Posts.Composer.discard")),
                      ),
                    ),
                    "content" in post &&
                      post.content.parts.length > 0 &&
                      h.div
                        .class(
                          "rounded-xl border border-border bg-card p-4 text-sm text-foreground",
                        )
                        .children(post.content.parts[0]?.text ?? ""),
                  ),
          }),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// CSV Post Import Page (/posts/import)
// ---------------------------------------------------------------------------

export const PostImportPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "PostImportPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      AsyncResult.match(h.queries.roster, {
        onFailure: () => null,
        onInitial: () => uiSkeleton(h, "h-24 w-full"),
        onSuccess: ({ value }) => {
          const accounts = Option.match(value.state, {
            onNone: () => [],
            onSome: (s) => Object.values(s.accounts),
          });

          if (accounts.length === 0) {
            return uiAlert(h, {
              description: tr.t("Posts.Import.channels.none"),
            });
          }

          return h.div.class("flex flex-col gap-4").children(
            h.p.class("text-sm text-muted-foreground").children(tr.t("Posts.Import.fileHint")),
            h.div
              .class(
                "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border p-10 text-center",
              )
              .children(
                h.input.attrs({
                  accept: ".csv,text/csv",
                  "aria-label": tr.t("Posts.Import.file"),
                  type: "file",
                }),
              ),
          );
        },
      }),
    );
  },
});
