import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Ellipsis } from "lucide";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiIconMenu } from "peal-ui/effect/overlays";
import type { MenuItemEntry } from "peal-ui/effect/overlays";
import { PublishingUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { duplicateFailureOf, mayDuplicate } from "#posts/duplicate.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";
import { AppRoute, localizedRouteOf } from "#routes.ts";

// A post's actions as its page's ⋯ menu offers them (DESIGN.md, Detail
// pages): Duplicate, Publish now, Back to draft, Cancel the post and Discard
// the draft. The menu sits in the shell's location header and the page in
// its main, so neither is inside the other: `PostActions`, a headless owner
// around the workspace frame, runs the actions, and both read what it
// shares (an action in flight, a failure, an open confirm). The header menu
// sends the requests; the page shows a failure and retries it with the
// command id the failure carries.

const LocaleSchema = Schema.Literals(["en", "fr"]);

/** An action the ⋯ menu runs, as a failure names it for its retry. */
export const PostAction = Schema.Union([
  Schema.TaggedStruct("Cancel", {}),
  Schema.TaggedStruct("Copy", { newPostId: Schema.String }),
  Schema.TaggedStruct("Delete", {}),
  Schema.TaggedStruct("PublishNow", {}),
  Schema.TaggedStruct("Unschedule", {}),
]);

export const PostActionFailure = Schema.Union([
  PublishingUI.CancelPost.error,
  PublishingUI.CopyPost.error,
  PublishingUI.DeletePost.error,
  PublishingUI.SchedulePost.error,
  PublishingUI.UnschedulePost.error,
]);

export const PostActionsMsg = UiSchema.TaggedEnum({
  AllocatedCopyId: { newPostId: Schema.String },
  ChangedReaders: { postIds: Schema.Array(Schema.String) },
  ClosedConfirm: {},
  ConfirmedCancel: {},
  ConfirmedDelete: {},
  Copied: { newPostId: Schema.String },
  Deleted: {},
  Done: {},
  Failed: { action: PostAction, failure: PostActionFailure },
  RequestedCancel: { postId: Schema.String },
  RequestedCopy: { postId: Schema.String },
  RequestedDelete: { postId: Schema.String },
  RequestedPublishNow: { postId: Schema.String },
  RequestedUnschedule: { postId: Schema.String },
  RetriedAction: { commandId: Schema.String },
});

const PostActionsModel = Schema.Struct({
  /** The destructive action waiting for its confirm. */
  confirm: Schema.NullOr(Schema.Literals(["cancel", "delete"])),
  failedAction: Schema.NullOr(PostAction),
  failure: Schema.NullOr(PostActionFailure),
  /** The post the confirm, the failure and the action in flight are about. */
  postId: Schema.NullOr(Schema.String),
  submitting: Schema.Boolean,
});

type PostActionsState = typeof PostActionsModel.Type;

const idle: PostActionsState = {
  confirm: null,
  failedAction: null,
  failure: null,
  postId: null,
  submitting: false,
};

const runDelete = (postId: string, commandId?: string) =>
  PublishingUI.DeletePost.make({ commandId, input: { postId: PostId.make(postId) } }).pipe(
    Command.match({
      onFailure: (failure) => PostActionsMsg.Failed({ action: { _tag: "Delete" }, failure }),
      onSuccess: () => PostActionsMsg.Deleted(),
    }),
  );

const runCancel = (postId: string, commandId?: string) =>
  PublishingUI.CancelPost.make({ commandId, input: { postId: PostId.make(postId) } }).pipe(
    Command.match({
      onFailure: (failure) => PostActionsMsg.Failed({ action: { _tag: "Cancel" }, failure }),
      onSuccess: () => PostActionsMsg.Done(),
    }),
  );

const runUnschedule = (postId: string, commandId?: string) =>
  PublishingUI.UnschedulePost.make({ commandId, input: { postId: PostId.make(postId) } }).pipe(
    Command.match({
      onFailure: (failure) => PostActionsMsg.Failed({ action: { _tag: "Unschedule" }, failure }),
      onSuccess: () => PostActionsMsg.Done(),
    }),
  );

const runPublishNow = (postId: string, workspaceId: string, commandId?: string) =>
  PublishingUI.SchedulePost.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      queueId: null,
      when: { _tag: "Now", timeZone: TimeZone.make(browserTimeZone()) },
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostActionsMsg.Failed({ action: { _tag: "PublishNow" }, failure }),
      onSuccess: () => PostActionsMsg.Done(),
    }),
  );

const runCopy = (fromPostId: string, newPostId: string, workspaceId: string, commandId?: string) =>
  PublishingUI.CopyPost.make({
    commandId,
    input: {
      fromPostId: PostId.make(fromPostId),
      postId: PostId.make(newPostId),
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostActionsMsg.Failed({ action: { _tag: "Copy", newPostId }, failure }),
      onSuccess: () => PostActionsMsg.Copied({ newPostId }),
    }),
  );

/**
 * Runs a post's ⋯ menu actions for the post page and its header, and shares
 * where they stand. Headless: it draws nothing, and its closure holds the
 * workspace frame. Each reader reports the post it shows, so once no reader
 * shows the post a confirm or a failure was about, they go.
 */
export const PostActions = Html.component({
  message: PostActionsMsg,
  model: PostActionsModel,
  name: "PostActions",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  restore: false,
  shares: {
    collects: {
      onChange: (postIds) => PostActionsMsg.ChangedReaders({ postIds }),
      schema: Schema.String,
    },
    receives: [
      "ClosedConfirm",
      "ConfirmedCancel",
      "ConfirmedDelete",
      "RequestedCancel",
      "RequestedCopy",
      "RequestedDelete",
      "RequestedPublishNow",
      "RequestedUnschedule",
      "RetriedAction",
    ],
    value: ({ model }) => model,
  },
}).make({
  init: () => idle,
  update: {
    AllocatedCopyId: ($, { newPostId }) =>
      $.model.postId === null
        ? $.model
        : $.run(runCopy($.model.postId, newPostId, $.props.workspaceId)),
    ChangedReaders: ($, { postIds }) =>
      $.model.postId === null || postIds.includes($.model.postId)
        ? $.model
        : $.evolve({ confirm: null, failedAction: null, failure: null }),
    ClosedConfirm: ($) => $.evolve({ confirm: null }),
    ConfirmedCancel: ($) =>
      $.model.submitting || $.model.postId === null
        ? $.evolve({ confirm: null })
        : $.evolve({ confirm: null, failedAction: null, failure: null, submitting: true }).run(
            runCancel($.model.postId),
          ),
    ConfirmedDelete: ($) =>
      $.model.submitting || $.model.postId === null
        ? $.evolve({ confirm: null })
        : $.evolve({ confirm: null, failedAction: null, failure: null, submitting: true }).run(
            runDelete($.model.postId),
          ),
    Copied: ($, { newPostId }) =>
      $.evolve({ failedAction: null, failure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `post-copied-${newPostId}`,
          title: createTranslator($.props.locale).t("Posts.Duplicate.done"),
          type: "success",
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspacePostDetail({
              params: { postId: newPostId, workspaceId: $.props.workspaceId },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    Deleted: ($) =>
      $.evolve({ submitting: false }).run(
        ShowToastCommand.make({
          id: `post-deleted-${$.model.postId ?? ""}`,
          title: createTranslator($.props.locale).t("Posts.Composer.discarded"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspacePosts({
              params: { workspaceId: $.props.workspaceId },
              search: {},
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    Done: ($) => $.evolve({ failedAction: null, failure: null, submitting: false }),
    Failed: ($, { action, failure }) => {
      if (failure._tag === "TimedOut") {
        return $.evolve({ failedAction: null, failure: null, submitting: false });
      }

      // The page shows the failure with its retry; a copy asked for from the
      // list, where no page shows the post, says so in a toast.
      if ($.model.postId !== null && $.collected.includes($.model.postId)) {
        return $.evolve({ failedAction: action, failure, submitting: false });
      }

      const tr = createTranslator($.props.locale);

      return $.evolve({ failedAction: null, failure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `post-action-failed-${$.model.postId ?? ""}`,
          title:
            action._tag === "Copy"
              ? tr.t("Posts.Duplicate.failed", {
                  reason: duplicateFailureOf(
                    failure._tag === "Rejected" ? failure.rejection._tag : undefined,
                  ),
                })
              : tr.t("PostDetail.errors.generic"),
          type: "error",
        }).pipe(Command.asNoop),
      );
    },
    RequestedCancel: ($, { postId }) =>
      $.evolve({
        confirm: "cancel" as const,
        ...($.model.postId === postId ? {} : { failedAction: null, failure: null }),
        postId,
      }),
    RequestedCopy: ($, { postId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, postId, submitting: true }).run(
            AllocateIdCommand.make({ prefix: "post" }).pipe(
              Command.map((newPostId) => PostActionsMsg.AllocatedCopyId({ newPostId })),
            ),
          ),
    RequestedDelete: ($, { postId }) =>
      $.evolve({
        confirm: "delete" as const,
        ...($.model.postId === postId ? {} : { failedAction: null, failure: null }),
        postId,
      }),
    RequestedPublishNow: ($, { postId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, postId, submitting: true }).run(
            runPublishNow(postId, $.props.workspaceId),
          ),
    RequestedUnschedule: ($, { postId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, postId, submitting: true }).run(
            runUnschedule(postId),
          ),
    RetriedAction: ($, { commandId }) => {
      const action = $.model.failedAction;
      const postId = $.model.postId;

      if (action === null || postId === null || $.model.submitting) {
        return $.model;
      }

      const retrying = $.evolve({ failedAction: null, failure: null, submitting: true });

      switch (action._tag) {
        case "Cancel": {
          return retrying.run(runCancel(postId, commandId));
        }

        case "Copy": {
          return retrying.run(runCopy(postId, action.newPostId, $.props.workspaceId, commandId));
        }

        case "Delete": {
          return retrying.run(runDelete(postId, commandId));
        }

        case "PublishNow": {
          return retrying.run(runPublishNow(postId, $.props.workspaceId, commandId));
        }

        case "Unschedule": {
          return retrying.run(runUnschedule(postId, commandId));
        }
      }
    },
  },
});

/** Which of a post's actions its menu offers, by where the post stands. */
export interface PostActionChoices {
  readonly duplicate: boolean;
  readonly publishNow: boolean;
  readonly unschedule: boolean;
  readonly cancel: boolean;
  readonly discard: boolean;
}

export type PostActionValue = "cancel" | "delete" | "duplicate" | "publishNow" | "unschedule";

/** The actions a post's page offers for its status (a `Details` status tag). */
export const detailActionChoices = (status: string): PostActionChoices => ({
  cancel: status === "Scheduled" || status === "PendingApproval" || status === "Publishing",
  discard: status === "Draft" || status === "Cancelled",
  duplicate: mayDuplicate(["post:read", "post:create"]),
  publishNow: status === "Draft",
  unschedule: status === "Scheduled" || status === "PendingApproval",
});

/**
 * A post's actions as menu rows, the same in the page's ⋯ menu and the
 * list row's context menu: the actions that keep the post, then the
 * destructive ones after a separator. `afterOtherRows` puts a separator
 * before the first row too, under rows of the caller's own.
 */
export const postActionItems = (
  tr: ReturnType<typeof createTranslator>,
  choices: PostActionChoices,
  options: { readonly afterOtherRows?: boolean; readonly disabled?: boolean } = {},
): MenuItemEntry[] => {
  const disabled = options.disabled === true;
  const keeping: MenuItemEntry[] = [
    ...(choices.duplicate
      ? [{ disabled, label: tr.t("Posts.Duplicate.open"), value: "duplicate" }]
      : []),
    ...(choices.publishNow
      ? [{ disabled, label: tr.t("Posts.Composer.publishNow"), value: "publishNow" }]
      : []),
    ...(choices.unschedule
      ? [{ disabled, label: tr.t("Posts.Composer.unschedule"), value: "unschedule" }]
      : []),
  ];
  const destructive: MenuItemEntry[] = [
    ...(choices.cancel
      ? [{ destructive: true, disabled, label: tr.t("Posts.Composer.cancelPost"), value: "cancel" }]
      : []),
    ...(choices.discard
      ? [{ destructive: true, disabled, label: tr.t("Posts.Composer.discard"), value: "delete" }]
      : []),
  ];
  const rows = [
    ...keeping,
    ...destructive.map((row, index) =>
      index === 0 && keeping.length > 0 ? { ...row, separatorBefore: true } : row,
    ),
  ];

  return options.afterOtherRows === true
    ? rows.map((row, index) => (index === 0 ? { ...row, separatorBefore: true } : row))
    : rows;
};

const PostDetailProps = Schema.Struct({
  locale: LocaleSchema,
  postId: Schema.String,
  workspaceId: Schema.String,
});

/** The first line of a post's text, for its heading. */
export const firstLineOf = (text: string): string =>
  (text.split("\n").find((line) => line.trim() !== "") ?? "").trim();

/**
 * The post's first line after its code in the location header's `h1`
 * (`small` at weight `500`, truncating first). Its own query reads the same
 * `Details` the page does.
 */
export const PostDetailTitle = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PostDetailTitle",
  props: PostDetailProps,
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.Details,
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const line = Option.match(AsyncResult.value(h.queries.details), {
      onNone: () => "",
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => "",
          onSome: (post) =>
            post._tag === "Created" ? firstLineOf(post.content.parts[0]?.text ?? "") : "",
        }),
    });

    return h.span
      .attr("data-slot", "post-detail-title")
      .class("min-w-0 truncate text-ui font-medium text-foreground")
      .children(line);
  },
});

const PostDetailMenuMsg = UiSchema.TaggedEnum({
  ChoseAction: { value: Schema.String },
  ClosedConfirm: {},
  ClosedMenu: {},
  ClosedTooltip: {},
  ConfirmedCancel: {},
  ConfirmedDelete: {},
  OpenedMenu: {},
  OpenedTooltip: {},
});

/**
 * The post page's ⋯ menu in the location header (`28×28`, "More actions"),
 * with the confirms its destructive actions open (DESIGN.md, Dialogs:
 * destructive actions ask first). It sends each request to `PostActions`.
 */
export const PostDetailMenu = Html.component({
  message: PostDetailMenuMsg,
  model: Schema.Struct({
    /** The confirm a row of the menu opened last, which gives focus back to ⋯. */
    lastConfirm: Schema.NullOr(Schema.Literals(["cancel", "delete"])),
    menuOpen: Schema.Boolean,
    tooltipOpen: Schema.Boolean,
  }),
  name: "PostDetailMenu",
  props: PostDetailProps,
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.Details,
    },
  },
  reads: {
    actions: { optional: true, owner: PostActions, report: (_model, props) => props.postId },
  },
  restore: false,
}).make({
  init: () => ({ lastConfirm: null, menuOpen: false, tooltipOpen: false }),
  update: {
    ChoseAction: ($, { value }) => {
      const postId = $.props.postId;

      switch (value) {
        case "duplicate": {
          return $.send(PostActions, PostActionsMsg.RequestedCopy({ postId })).evolve({
            menuOpen: false,
          });
        }

        case "publishNow": {
          return $.send(PostActions, PostActionsMsg.RequestedPublishNow({ postId })).evolve({
            menuOpen: false,
          });
        }

        case "unschedule": {
          return $.send(PostActions, PostActionsMsg.RequestedUnschedule({ postId })).evolve({
            menuOpen: false,
          });
        }

        case "cancel": {
          return $.send(PostActions, PostActionsMsg.RequestedCancel({ postId })).evolve({
            lastConfirm: "cancel" as const,
            menuOpen: false,
          });
        }

        case "delete": {
          return $.send(PostActions, PostActionsMsg.RequestedDelete({ postId })).evolve({
            lastConfirm: "delete" as const,
            menuOpen: false,
          });
        }

        default: {
          return $.evolve({ menuOpen: false });
        }
      }
    },
    ClosedConfirm: ($) => $.send(PostActions, PostActionsMsg.ClosedConfirm()),
    ClosedMenu: ($) => $.evolve({ menuOpen: false }),
    ClosedTooltip: ($) => $.evolve({ tooltipOpen: false }),
    ConfirmedCancel: ($) => $.send(PostActions, PostActionsMsg.ConfirmedCancel()),
    ConfirmedDelete: ($) => $.send(PostActions, PostActionsMsg.ConfirmedDelete()),
    // Opening the menu closes the tooltip, so it doesn't come back over the
    // trigger when the menu closes.
    OpenedMenu: ($) => $.evolve({ menuOpen: true, tooltipOpen: false }),
    OpenedTooltip: ($) => $.evolve({ tooltipOpen: true }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const actions = h.reads.actions;
    const mine = actions !== undefined && actions.postId === h.props.postId;
    const status = Option.match(AsyncResult.value(h.queries.details), {
      onNone: () => null,
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => null,
          onSome: (post) => (post._tag === "Created" ? post.status._tag : null),
        }),
    });
    const cancelConfirmId = h.id("cancel-confirm");
    const deleteConfirmId = h.id("delete-confirm");
    const items =
      status === null
        ? []
        : postActionItems(tr, detailActionChoices(status), {
            disabled: actions?.submitting === true,
          });

    return h.span
      .attr("data-slot", "post-detail-menu")
      .class("inline-flex shrink-0")
      .children(
        items.length > 0 &&
          uiIconMenu(h, {
            ...(model.lastConfirm === null
              ? {}
              : {
                  finalFocusFor: model.lastConfirm === "cancel" ? cancelConfirmId : deleteConfirmId,
                }),
            icon: icon(h, Ellipsis, "size-3.5"),
            items,
            key: "post-detail-actions",
            label: tr.t("PostDetail.moreActions"),
            onClose: () => PostDetailMenuMsg.ClosedMenu(),
            onOpen: () => PostDetailMenuMsg.OpenedMenu(),
            onSelect: (value) => PostDetailMenuMsg.ChoseAction({ value }),
            onTooltipClose: () => PostDetailMenuMsg.ClosedTooltip(),
            onTooltipOpen: () => PostDetailMenuMsg.OpenedTooltip(),
            open: model.menuOpen,
            tooltipOpen: model.tooltipOpen,
          }),
        uiAlertDialog(h, {
          cancelLabel: tr.t("Posts.Composer.keepDraft"),
          confirmLabel: tr.t("Posts.Composer.confirmDiscard"),
          description: tr.t("Posts.Composer.discardDescription"),
          destructive: true,
          id: deleteConfirmId,
          key: "post-detail-delete-confirm",
          onCancel: () => PostDetailMenuMsg.ClosedConfirm(),
          onConfirm: () => PostDetailMenuMsg.ConfirmedDelete(),
          open: mine && actions.confirm === "delete",
          title: tr.t("Posts.Composer.discardTitle"),
        }),
        uiAlertDialog(h, {
          cancelLabel: tr.t("Posts.Composer.keepDraft"),
          confirmLabel: tr.t("Posts.Composer.confirmCancel"),
          description: tr.t("Posts.Composer.cancelDescription"),
          destructive: true,
          id: cancelConfirmId,
          key: "post-detail-cancel-confirm",
          onCancel: () => PostDetailMenuMsg.ClosedConfirm(),
          onConfirm: () => PostDetailMenuMsg.ConfirmedCancel(),
          open: mine && actions.confirm === "cancel",
          title: tr.t("Posts.Composer.cancelTitle"),
        }),
      );
  },
});
