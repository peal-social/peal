import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, List, PenSquare, Plus, Send, Trash2 } from "lucide";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";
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
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Posts List / Drafts / Approvals / Calendar Page
// ---------------------------------------------------------------------------

const PostsListMsg = UiSchema.TaggedEnum({
  ChangedLayout: { layout: Schema.Literals(["calendar", "list"]) },
  ChangedTab: { tab: Schema.String },
  ClickedMore: {},
  ClickedRetryLoad: {},
});

const retryPostsListCmd = Command.make("PostsPage/RetryList", {}, () =>
  PublishingUI.List.invalidate(),
);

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
    ClickedMore: ($) => $.loadMore("posts"),
    ClickedRetryLoad: ($) => $.run(retryPostsListCmd.make().pipe(Command.asNoop)),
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
      AsyncResult.isFailure(h.queries.posts) &&
        readFailureAlert(h, readFailureOf(h.queries.posts), {
          fallbackKey: "Posts.List.loadFailed",
          locale: h.props.locale,
          onRetry: PostsListMsg.ClickedRetryLoad(),
          tr,
          workspaceId: ws,
        }),
      Option.match(AsyncResult.value(h.queries.posts), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.posts)
            ? null
            : h.div
                .class("flex flex-col gap-2")
                .children(uiSkeleton(h, "h-16 w-full"), uiSkeleton(h, "h-16 w-full")),
        onSome: (value) => {
          const all = value.items;
          const drafts = all.filter((p) => p.status === "draft");
          const approvals = all.filter((p) => p.status === "pendingApproval");

          const filterFor = (tab: string) =>
            tab === "drafts" ? drafts : tab === "approvals" ? approvals : all;

          return h.div.class("flex flex-col gap-3").children(
            uiTabs(h, {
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
            }),
            value.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  onPress: PostsListMsg.ClickedMore(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("Posts.List.loadMore")),
              ),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Composer Page (/posts/new)
// ---------------------------------------------------------------------------

const ComposerActionKind = Schema.Literals(["draft", "publishNow", "schedule"]);

const PendingTarget = Schema.Struct({
  socialAccountId: Schema.String,
  targetId: Schema.String,
});

const ComposerFailure = Schema.Union([PublishingUI.CreatePost.error, PublishingUI.SendPost.error]);

const ComposerMsg = UiSchema.TaggedEnum({
  Allocated: {
    action: ComposerActionKind,
    postId: Schema.String,
    targets: Schema.Array(PendingTarget),
  },
  ChangedScheduledAt: { value: Schema.String },
  ChangedText: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ClickedPublishNow: {},
  ClickedRetry: { commandId: Schema.String },
  ClickedSaveDraft: {},
  ClickedSchedule: {},
  Failed: { failure: ComposerFailure },
  Saved: { postId: Schema.String },
  ToggledChannel: { accountId: Schema.String, checked: Schema.Boolean },
});

const allocatePostIdsCmd = Command.make(
  "PostComposer/AllocateIds",
  {
    args: Schema.Struct({
      action: ComposerActionKind,
      channels: Schema.Array(Schema.String),
    }),
  },
  ({ action, channels }) =>
    Effect.gen(function* allocate() {
      const next = yield* NewEntitySuffix;
      const postSuffix = yield* next;
      const targets: { readonly socialAccountId: string; readonly targetId: string }[] = [];

      for (const socialAccountId of channels) {
        const suffix = yield* next;

        targets.push({ socialAccountId, targetId: `tgt_${suffix}` });
      }

      return ComposerMsg.Allocated({
        action,
        postId: `post_${postSuffix}`,
        targets,
      });
    }),
);

const parseWallClock = (raw: string) => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/u.exec(raw.trim());

  if (match === null) {
    return Option.none();
  }

  const datePart = match[1];
  const timePart = match[2];

  if (datePart === undefined || timePart === undefined) {
    return Option.none();
  }

  const date = Schema.decodeUnknownOption(LocalDate)(datePart);
  const time = Schema.decodeUnknownOption(LocalTime)(timePart);

  if (Option.isNone(date) || Option.isNone(time)) {
    return Option.none();
  }

  return Option.some({
    _tag: "WallClock" as const,
    date: date.value,
    time: time.value,
    timeZone: TimeZone.make("UTC"),
  });
};

const issueComposerCommand = (
  action: typeof ComposerActionKind.Type,
  options: {
    readonly commandId?: string | undefined;
    readonly postId: string;
    readonly scheduledAt: string;
    readonly targets: readonly (typeof PendingTarget.Type)[];
    readonly text: string;
    readonly workspaceId: string;
  },
) => {
  const typedPostId = PostId.make(options.postId);
  const typedWorkspaceId = WorkspaceId.make(options.workspaceId);
  const typedTargets = options.targets.map((t) => ({
    socialAccountId: SocialAccountId.make(t.socialAccountId),
    targetId: PostTargetId.make(t.targetId),
  }));
  const content = {
    parts: [{ delaySeconds: 0, media: [], text: options.text }],
  };

  if (action === "draft") {
    return PublishingUI.CreatePost.make({
      commandId: options.commandId,
      input: {
        content,
        postId: typedPostId,
        targets: typedTargets,
        workspaceId: typedWorkspaceId,
      },
    }).pipe(
      Command.match({
        onFailure: (failure) => ComposerMsg.Failed({ failure }),
        onSuccess: () => ComposerMsg.Saved({ postId: options.postId }),
      }),
    );
  }

  const wallClock = action === "schedule" ? parseWallClock(options.scheduledAt) : Option.none();
  const when = Option.getOrElse(wallClock, () => ({
    _tag: "Now" as const,
    timeZone: TimeZone.make("UTC"),
  }));

  return PublishingUI.SendPost.make({
    commandId: options.commandId,
    input: {
      allowDuplicate: false,
      content,
      postId: typedPostId,
      queueId: null,
      targets: typedTargets,
      when,
      workspaceId: typedWorkspaceId,
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => ComposerMsg.Failed({ failure }),
      onSuccess: () => ComposerMsg.Saved({ postId: options.postId }),
    }),
  );
};

export const PostComposerPage = Html.component({
  message: ComposerMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(ComposerFailure),
    pendingAction: Schema.NullOr(ComposerActionKind),
    pendingPostId: Schema.NullOr(Schema.String),
    pendingTargets: Schema.Array(PendingTarget),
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
    failure: null,
    pendingAction: null,
    pendingPostId: null,
    pendingTargets: [],
    scheduledAt: "",
    selectedChannels: [],
    submitting: false,
    text: "",
    title: "",
  }),
  update: {
    Allocated: ($, { action, postId, targets }) =>
      $.evolve({
        pendingAction: action,
        pendingPostId: postId,
        pendingTargets: targets,
      }).run(
        issueComposerCommand(action, {
          postId,
          scheduledAt: $.model.scheduledAt,
          targets,
          text: $.model.text,
          workspaceId: $.props.workspaceId,
        }),
      ),
    ChangedScheduledAt: ($, { value }) => $.evolve({ failure: null, scheduledAt: value }),
    ChangedText: ($, { value }) => $.evolve({ failure: null, text: value }),
    ChangedTitle: ($, { value }) => $.evolve({ failure: null, title: value }),
    ClickedPublishNow: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            allocatePostIdsCmd.make({
              action: "publishNow",
              channels: $.model.selectedChannels,
            }),
          ),
    ClickedRetry: ($, { commandId }) => {
      if ($.model.submitting || $.model.pendingAction === null || $.model.pendingPostId === null) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        issueComposerCommand($.model.pendingAction, {
          commandId,
          postId: $.model.pendingPostId,
          scheduledAt: $.model.scheduledAt,
          targets: $.model.pendingTargets,
          text: $.model.text,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
    ClickedSaveDraft: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            allocatePostIdsCmd.make({
              action: "draft",
              channels: $.model.selectedChannels,
            }),
          ),
    ClickedSchedule: ($) =>
      $.model.submitting || Option.isNone(parseWallClock($.model.scheduledAt))
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            allocatePostIdsCmd.make({
              action: "schedule",
              channels: $.model.selectedChannels,
            }),
          ),
    Failed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    Saved: ($, { postId }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        pendingAction: null,
        pendingPostId: null,
        pendingTargets: [],
        submitting: false,
      }).run(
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

    const channels = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts)
              .map(([socialAccountId, info]) => ({ ...info, socialAccountId }))
              .filter((a) => a.status === "active"),
        }),
    });

    const hasScheduleTime = Option.isSome(parseWallClock(model.scheduledAt));

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-5 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => ComposerMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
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
          hasScheduleTime &&
            uiButton(h, {
              disabled: model.submitting,
              onPress: ComposerMsg.ClickedSchedule(),
              variant: "secondary",
            }).children(tr.t("Posts.Composer.schedule")),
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

const PostDetailAction = Schema.Literals(["delete", "scheduleNow"]);

const PostDetailFailure = Schema.Union([
  PublishingUI.DeletePost.error,
  PublishingUI.SchedulePost.error,
]);

const PostDetailMsg = UiSchema.TaggedEnum({
  ClickedDelete: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSendNow: {},
  Deleted: {},
  Failed: { action: PostDetailAction, failure: PostDetailFailure },
  Sent: {},
});

const retryPostDetailsCmd = Command.make(
  "PostDetail/RetryRead",
  { args: Schema.Struct({ postId: Schema.String }) },
  ({ postId }) => PublishingUI.Details.invalidate({ key: PostId.make(postId) }),
);

const runDeletePost = (postId: string, commandId?: string) =>
  PublishingUI.DeletePost.make({
    commandId,
    input: { postId: PostId.make(postId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: "delete", failure }),
      onSuccess: () => PostDetailMsg.Deleted(),
    }),
  );

const runScheduleNow = (postId: string, workspaceId: string, commandId?: string) =>
  PublishingUI.SchedulePost.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      queueId: null,
      when: { _tag: "Now", timeZone: TimeZone.make("UTC") },
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: "scheduleNow", failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

export const PostDetailPage = Html.component({
  message: PostDetailMsg,
  model: Schema.Struct({
    failedAction: Schema.NullOr(PostDetailAction),
    failure: Schema.NullOr(PostDetailFailure),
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
  init: () => ({ failedAction: null, failure: null }),
  update: {
    ClickedDelete: ($) =>
      $.evolve({ failedAction: null, failure: null }).run(runDeletePost($.props.postId)),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.failedAction === "delete") {
        return $.evolve({ failedAction: null, failure: null }).run(
          runDeletePost($.props.postId, commandId),
        );
      }

      if ($.model.failedAction === "scheduleNow") {
        return $.evolve({ failedAction: null, failure: null }).run(
          runScheduleNow($.props.postId, $.props.workspaceId, commandId),
        );
      }

      return $.model;
    },
    ClickedRetryRead: ($) =>
      $.run(retryPostDetailsCmd.make({ postId: $.props.postId }).pipe(Command.asNoop)),
    ClickedSendNow: ($) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runScheduleNow($.props.postId, $.props.workspaceId),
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
    Failed: ($, { action, failure }) => $.evolve({ failedAction: action, failure }),
    Sent: ($) => $.evolve({ failedAction: null, failure: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const snapshot = AsyncResult.value(h.queries.details);
    const readFailure = readFailureOf(h.queries.details);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => PostDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.match(snapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.details)
            ? readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-40 w-full"),
        onSome: ({ state }) =>
          h.div.class("flex flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.details) &&
              readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            Option.match(state, {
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
                            h.queries.details.waiting &&
                              uiBadge(h, tr.t("ChannelsPage.reconnecting"), "outline"),
                          ),
                        h.div.class("flex items-center gap-2").children(
                          post._tag === "Created" &&
                            uiButton(h, {
                              onPress: PostDetailMsg.ClickedSendNow(),
                              size: "sm",
                            }).children(
                              icon(h, Send, "size-3.5"),
                              tr.t("Posts.Composer.publishNow"),
                            ),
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
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// CSV Post Import Page (/posts/import)
// ---------------------------------------------------------------------------

const PostImportMsg = UiSchema.TaggedEnum({
  ClickedRetryRead: {},
});

const retryImportRosterCmd = Command.make(
  "PostImport/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const PostImportPage = Html.component({
  message: PostImportMsg,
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
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryImportRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const snapshot = AsyncResult.value(h.queries.roster);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      Option.match(snapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? readFailureAlert(h, readFailureOf(h.queries.roster), {
                fallbackKey: "ChannelsPage.loadFailed",
                locale: h.props.locale,
                onRetry: PostImportMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: ({ state }) => {
          const accounts = Option.match(state, {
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
