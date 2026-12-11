import { DateTime, Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Trash2 } from "lucide";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import { uiAlert, uiAvatar, uiBadge, uiButton, uiTextarea } from "peal-ui/effect/primitives";
import { uiCommentComposer, uiDetailSection } from "peal-ui/effect/workspace/detail-page";
import { PublishingUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { MadeLinkSchema, reviewLinkPath } from "#review/make-link.ts";
import { shownThreadOf, stillSays } from "#review/threads.ts";
import { localizePath } from "#routes.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const AccessSchema = Schema.Literals(["approve", "comment", "view"]);

/** Up to two letters of a name, for an avatar without a picture. */
const initialsOf = (name: string): string =>
  name
    .split(/\s+/u)
    .filter((word) => word !== "")
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

/** When a comment was written: its date and time, as the Posts list shows a post's. */
const commentTimeOf = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).format(DateTime.toDateUtc(at));

const ThreadActionError = Schema.Union([
  PublishingUI.AddComment.error,
  PublishingUI.ResolveThread.error,
]);

const ThreadCardMsg = UiSchema.TaggedEnum({
  ActionDone: {},
  ActionFailed: { error: ThreadActionError },
  ChangedReply: { value: Schema.String },
  ClickedToggleResolve: { resolved: Schema.Boolean },
  SubmittedReply: {},
});

const ReviewThreadCard = Html.component({
  message: ThreadCardMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(ThreadActionError),
    reply: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "ReviewThreadCard",
  props: Schema.Struct({
    channelTexts: Schema.Record(Schema.String, Schema.String),
    locale: LocaleSchema,
    postId: Schema.String,
    threadId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    discussion: {
      args: ({ props }) => ({ key: ThreadId.make(props.threadId) }),
      query: PublishingUI.Discussion,
    },
  },
}).make({
  init: () => ({ failure: null, reply: "", submitting: false }),
  update: {
    ActionDone: ($) => $.evolve({ failure: null, reply: "", submitting: false }),
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ChangedReply: ($, { value }) => $.evolve({ failure: null, reply: value }),
    ClickedToggleResolve: ($, { resolved }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            PublishingUI.ResolveThread.make({
              input: {
                resolved,
                threadId: ThreadId.make($.props.threadId),
              },
            }).pipe(
              Command.match({
                onFailure: (error) => ThreadCardMsg.ActionFailed({ error }),
                onSuccess: () => ThreadCardMsg.ActionDone(),
              }),
            ),
          ),
    SubmittedReply: ($) => {
      const text = $.model.reply.trim();

      if ($.model.submitting || text === "") {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.AddComment.make({
          input: {
            anchor: null,
            postId: PostId.make($.props.postId),
            text,
            threadId: ThreadId.make($.props.threadId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ThreadCardMsg.ActionFailed({ error }),
            onSuccess: () => ThreadCardMsg.ActionDone(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.discussion), {
      onNone: () => h.div.class("hidden"),
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (state) => {
            if (state._tag !== "Open") {
              return h.div.class("hidden");
            }

            const shown = shownThreadOf(h.props.threadId, state);
            const anchor = shown.anchor;
            const quoteMatches =
              anchor !== null && stillSays(anchor, (channelId) => h.props.channelTexts[channelId]);

            return h.li
              .attr("data-slot", "review-thread")
              .class("flex flex-col gap-3 py-2")
              .children(
                model.failure !== null &&
                  commandFailureAlert(h, model.failure, {
                    locale: h.props.locale,
                    tr,
                    workspaceId: h.props.workspaceId,
                  }),
                (anchor !== null || shown.resolved) &&
                  h.div
                    .class("flex flex-wrap items-center gap-1.5 text-ui-xs text-ink-muted")
                    .children(
                      anchor !== null &&
                        h.span.children(
                          anchor.selection === null
                            ? tr.t("Review.thread.aboutChannel", {
                                channel: anchor.socialAccountId,
                              })
                            : quoteMatches
                              ? tr.t("Review.thread.aboutWords", {
                                  channel: anchor.socialAccountId,
                                })
                              : tr.t("Review.thread.aboutWordsGone", {
                                  channel: anchor.socialAccountId,
                                }),
                        ),
                      shown.resolved && uiBadge(h, tr.t("Review.thread.resolved"), "outline"),
                    ),
                anchor?.selection !== null &&
                  anchor?.selection !== undefined &&
                  h.blockquote
                    .class("border-s-2 border-border ps-2 text-ui italic text-ink-muted")
                    .children(anchor.selection.quote),
                h.ol.class("flex flex-col gap-3").children(
                  ...shown.comments.map((comment, idx) => {
                    const author =
                      comment.author._tag === "Visitor"
                        ? comment.author.name
                        : (comment.author.userId ?? tr.t("Review.reviewer.formerMember"));

                    return h.li
                      .key(`c-${String(idx)}`)
                      .attr("data-slot", "review-comment")
                      .class("flex flex-col gap-1")
                      .children(
                        h.div.class("flex min-w-0 items-center gap-2").children(
                          uiAvatar(h, {
                            alt: "",
                            fallback: initialsOf(author),
                            key: `avatar-${String(idx)}`,
                            size: "xs",
                          }),
                          h.span
                            .class("min-w-0 truncate text-ui font-medium text-foreground")
                            .children(author),
                          comment.author._tag === "Visitor" &&
                            uiBadge(h, tr.t("Review.reviewer.visitorBadge"), "secondary"),
                          h.time
                            .attr("datetime", DateTime.formatIso(comment.at))
                            .class("shrink-0 text-ui-xs text-ink-muted tabular-nums")
                            .children(commentTimeOf(comment.at, h.props.locale)),
                        ),
                        h.p
                          .class(
                            "ps-6.5 text-ui leading-copy break-words whitespace-pre-wrap text-foreground",
                          )
                          .children(comment.text),
                      );
                  }),
                ),
                h.form
                  .on("submit", () => ThreadCardMsg.SubmittedReply(), { preventDefault: true })
                  .class("flex items-end gap-2 ps-6.5")
                  .children(
                    h.div.class("flex-1").children(
                      uiTextarea(h, {
                        ariaLabel: tr.t("Review.form.answerLabel"),
                        onUpdate: (value) => ThreadCardMsg.ChangedReply({ value }),
                        placeholder: tr.t("Review.form.answerLabel"),
                        rows: 1,
                        value: model.reply,
                      }),
                    ),
                    uiButton(h, {
                      disabled: model.submitting || model.reply.trim() === "",
                      size: "xs",
                      type: "submit",
                      variant: "outline",
                    }).children(tr.t("Review.form.answer")),
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: ThreadCardMsg.ClickedToggleResolve({ resolved: !shown.resolved }),
                      size: "xs",
                      variant: "ghost",
                    }).children(
                      shown.resolved ? tr.t("Review.thread.reopen") : tr.t("Review.thread.resolve"),
                    ),
                  ),
              );
          },
        }),
    });
  },
});

const ReviewSectionError = Schema.Union([
  PublishingUI.AddComment.error,
  PublishingUI.RevokeLink.error,
]);

const PostReviewMsg = UiSchema.TaggedEnum({
  AllocatedThreadId: { threadId: Schema.String },
  ChangedAccess: { access: AccessSchema },
  ChangedLifetimeDays: { days: Schema.Int },
  ChangedNewComment: { value: Schema.String },
  ClickedCopyMadeLink: {},
  ClickedCreateLink: {},
  ClickedRevokeLink: { linkId: LinkId },
  ClosedAccess: {},
  ClosedLifetime: {},
  CommandDone: { toastKey: Schema.Literals(["comment", "revoked"]) },
  CommandFailed: { error: ReviewSectionError },
  LinkCreated: {
    access: AccessSchema,
    expiresAt: Schema.String,
    token: Schema.Redacted(Schema.String),
  },
  LinkFailed: { message: Schema.String },
  OpenedAccess: {},
  OpenedLifetime: {},
  SubmittedComment: {},
});

const reviewLinkOrigin = (): string =>
  typeof globalThis.location === "undefined" || globalThis.location.origin === "null"
    ? ""
    : globalThis.location.origin;

export const reviewLinkUrl = (
  locale: "en" | "fr",
  token: Redacted.Redacted<string>,
  origin = reviewLinkOrigin(),
): string => `${origin}${localizePath("/review", locale)}#${Redacted.value(token)}`;

export const createReviewLinkCmd = Command.make(
  "PostReview/CreateLink",
  {
    args: Schema.Struct({
      access: AccessSchema,
      lifetimeHours: Schema.Int,
      locale: LocaleSchema,
      postId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ access, lifetimeHours, locale, postId, workspaceId }) => {
    const tr = createTranslator(locale);

    return Effect.gen(function* makeLink() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(reviewLinkPath).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({ access, lifetimeHours, postId }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        return PostReviewMsg.LinkFailed({ message: tr.t("Review.links.createFailed") });
      }

      const decoded = yield* Schema.decodeUnknownEffect(MadeLinkSchema)(raw).pipe(Effect.option);

      return Option.match(decoded, {
        onNone: () => PostReviewMsg.LinkFailed({ message: tr.t("Review.links.createFailed") }),
        onSome: (made) =>
          PostReviewMsg.LinkCreated({
            access,
            expiresAt: DateTime.formatIso(made.expiresAt),
            token: Redacted.make(made.token),
          }),
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        PostReviewMsg.LinkFailed({ message: tr.t("Review.links.createFailed") }),
      ),
    );
  },
);

export const invalidateLinksCmd = Command.make(
  "PostReview/InvalidateLinks",
  { args: Schema.Struct({ postId: Schema.String }) },
  ({ postId }) => PublishingUI.PostLinkList.invalidate({ key: PostId.make(postId) }),
);

export const copyReviewUrlCmd = Command.make(
  "PostReview/CopyUrl",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      if (typeof globalThis.navigator !== "undefined" && globalThis.navigator.clipboard) {
        void globalThis.navigator.clipboard.writeText(url);
      }
    }),
);

export const PostReviewSection = Html.component({
  message: PostReviewMsg,
  model: Schema.Struct({
    access: AccessSchema,
    accessOpen: Schema.Boolean,
    commandFailure: Schema.NullOr(ReviewSectionError),
    creatingLink: Schema.Boolean,
    lifetimeDays: Schema.Int,
    lifetimeOpen: Schema.Boolean,
    linkError: Schema.NullOr(Schema.String),
    madeLink: Schema.NullOr(
      Schema.Struct({
        access: AccessSchema,
        expiresAt: Schema.String,
        token: Schema.Redacted(Schema.String),
      }),
    ),
    newComment: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "PostReviewSection",
  props: Schema.Struct({
    channelTexts: Schema.Record(Schema.String, Schema.String),
    locale: LocaleSchema,
    postId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    links: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.PostLinkList,
    },
    threads: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.ReviewThreads,
    },
  },
}).make({
  init: () => ({
    access: "comment" as const,
    accessOpen: false,
    commandFailure: null,
    creatingLink: false,
    lifetimeDays: 14,
    lifetimeOpen: false,
    linkError: null,
    madeLink: null,
    newComment: "",
    submitting: false,
  }),
  update: {
    AllocatedThreadId: ($, { threadId }) =>
      $.run(
        PublishingUI.AddComment.make({
          input: {
            anchor: null,
            postId: PostId.make($.props.postId),
            text: $.model.newComment.trim(),
            threadId: ThreadId.make(threadId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => PostReviewMsg.CommandFailed({ error }),
            onSuccess: () => PostReviewMsg.CommandDone({ toastKey: "comment" }),
          }),
        ),
      ),
    ChangedAccess: ($, { access }) => $.evolve({ access, accessOpen: false, linkError: null }),
    ChangedLifetimeDays: ($, { days }) =>
      $.evolve({ lifetimeDays: days, lifetimeOpen: false, linkError: null }),
    ChangedNewComment: ($, { value }) => $.evolve({ commandFailure: null, newComment: value }),
    ClickedCopyMadeLink: ($) => {
      if ($.model.madeLink === null) {
        return $.model;
      }

      const href = reviewLinkUrl($.props.locale, $.model.madeLink.token);

      return $.run(
        copyReviewUrlCmd.make({ url: href }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "review-link-copied",
          title: createTranslator($.props.locale).t("Review.links.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedCreateLink: ($) =>
      $.model.creatingLink
        ? $.model
        : $.evolve({ creatingLink: true, linkError: null }).run(
            createReviewLinkCmd.make({
              access: $.model.access,
              lifetimeHours: $.model.lifetimeDays * 24,
              locale: $.props.locale,
              postId: $.props.postId,
              workspaceId: $.props.workspaceId,
            }),
          ),
    ClickedRevokeLink: ($, { linkId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ commandFailure: null, submitting: true }).run(
            PublishingUI.RevokeLink.make({ input: { linkId } }).pipe(
              Command.match({
                onFailure: (error) => PostReviewMsg.CommandFailed({ error }),
                onSuccess: () => PostReviewMsg.CommandDone({ toastKey: "revoked" }),
              }),
            ),
          ),
    ClosedAccess: ($) => $.evolve({ accessOpen: false }),
    ClosedLifetime: ($) => $.evolve({ lifetimeOpen: false }),
    CommandDone: ($, { toastKey }) =>
      $.evolve({
        commandFailure: null,
        newComment: toastKey === "comment" ? "" : $.model.newComment,
        submitting: false,
      }).run(
        ...(toastKey === "revoked"
          ? [
              ShowToastCommand.make({
                id: "review-link-revoked",
                title: createTranslator($.props.locale).t("Review.links.revoked"),
                type: "success",
              }).pipe(Command.asNoop),
            ]
          : []),
      ),
    CommandFailed: ($, { error }) => $.evolve({ commandFailure: error, submitting: false }),
    LinkCreated: ($, { access, expiresAt, token }) =>
      $.evolve({
        creatingLink: false,
        linkError: null,
        madeLink: { access, expiresAt, token },
      }).run(invalidateLinksCmd.make({ postId: $.props.postId }).pipe(Command.asNoop)),
    LinkFailed: ($, { message }) => $.evolve({ creatingLink: false, linkError: message }),
    OpenedAccess: ($) => $.evolve({ accessOpen: true }),
    OpenedLifetime: ($) => $.evolve({ lifetimeOpen: true }),
    SubmittedComment: ($) => {
      if ($.model.submitting || $.model.newComment.trim() === "") {
        return $.model;
      }

      return $.evolve({ commandFailure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "thr" }).pipe(
          Command.map((threadId) => PostReviewMsg.AllocatedThreadId({ threadId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const links = Option.match(AsyncResult.value(h.queries.links), {
      onNone: () => [],
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => [],
          onSome: (s) => s.links,
        }),
    });
    const threadIds = Option.match(AsyncResult.value(h.queries.threads), {
      onNone: () => [],
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => [],
          onSome: (s) => s.threads,
        }),
    });

    const accessItems = (["view", "comment", "approve"] as const).map((access) => ({
      label: tr.t("Review.links.access", { access }),
      value: access,
    }));
    const dayItems = ([7, 14, 30] as const).map((days) => ({
      label: tr.t("Review.links.lifetime", { days }),
      value: String(days),
    }));

    return h.div.class("contents").children(
      model.commandFailure !== null &&
        commandFailureAlert(h, model.commandFailure, {
          locale: h.props.locale,
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiDetailSection(
        h,
        {
          description: tr.t("Review.links.description"),
          slot: "post-review-links",
          title: tr.t("Review.links.title"),
        },
        model.linkError !== null &&
          uiAlert(h, { description: model.linkError, variant: "destructive" }),
        model.madeLink !== null &&
          h.div
            .class("flex flex-col gap-2 rounded-lg border border-hairline p-3 text-ui-xs")
            .children(
              h.span
                .class("text-ui font-medium text-foreground")
                .children(tr.t("Review.links.madeTitle")),
              h.p.class("leading-copy text-ink-muted").children(
                tr.t("Review.links.madeDescription", {
                  access: model.madeLink.access,
                  until: model.madeLink.expiresAt,
                }),
              ),
              h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                h.code
                  .class("min-w-0 max-w-full truncate font-mono text-ui-xs text-foreground")
                  .children(reviewLinkUrl(h.props.locale, model.madeLink.token)),
                uiButton(h, {
                  onPress: PostReviewMsg.ClickedCopyMadeLink(),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("Review.links.copy")),
              ),
            ),
        h.div.class("flex flex-wrap items-end gap-x-3 gap-y-2").children(
          h.div.class("flex min-w-40 flex-col gap-1").children(
            h.span
              .attr("aria-hidden", "true")
              .class("px-2.5 text-ui-xs font-medium text-ink-muted")
              .children(tr.t("Review.links.accessLabel")),
            uiSelect(h, {
              ariaLabel: tr.t("Review.links.accessLabel"),
              items: accessItems,
              key: "review-link-access",
              onChange: (value) =>
                PostReviewMsg.ChangedAccess({
                  access: value === "approve" || value === "view" ? value : ("comment" as const),
                }),
              onClose: () => PostReviewMsg.ClosedAccess(),
              onOpen: () => PostReviewMsg.OpenedAccess(),
              open: model.accessOpen,
              size: "sm",
              value: model.access,
            }),
          ),
          h.div.class("flex min-w-28 flex-col gap-1").children(
            h.span
              .attr("aria-hidden", "true")
              .class("px-2.5 text-ui-xs font-medium text-ink-muted")
              .children(tr.t("Review.links.lifetimeLabel")),
            uiSelect(h, {
              ariaLabel: tr.t("Review.links.lifetimeLabel"),
              items: dayItems,
              key: "review-link-days",
              onChange: (value) =>
                PostReviewMsg.ChangedLifetimeDays({
                  days: value === "7" ? 7 : value === "30" ? 30 : 14,
                }),
              onClose: () => PostReviewMsg.ClosedLifetime(),
              onOpen: () => PostReviewMsg.OpenedLifetime(),
              open: model.lifetimeOpen,
              size: "sm",
              value: String(model.lifetimeDays),
            }),
          ),
          uiButton(h, {
            disabled: model.creatingLink,
            onPress: PostReviewMsg.ClickedCreateLink(),
            size: "sm",
            variant: "brand",
          }).children(
            model.creatingLink ? tr.t("Review.links.creating") : tr.t("Review.links.create"),
          ),
        ),
        links.length === 0
          ? h.p.class("text-ui-xs text-ink-muted").children(tr.t("Review.links.empty"))
          : h.ul.class("flex flex-col").children(
              ...links.map((entry) => {
                const status = entry.closed ?? "active";

                return h.li
                  .key(entry.linkId)
                  .class("flex min-h-8 flex-wrap items-center justify-between gap-2 text-ui-xs")
                  .children(
                    h.div.class("flex flex-wrap items-center gap-2").children(
                      uiBadge(
                        h,
                        tr.t("Review.links.status", { status }),
                        status === "active" ? "secondary" : "outline",
                      ),
                      h.span
                        .class("text-ui font-medium text-foreground")
                        .children(tr.t("Review.links.access", { access: entry.access })),
                      h.span.class("text-ink-muted tabular-nums").children(
                        tr.t("Review.links.until", {
                          until: DateTime.formatIso(entry.expiresAt),
                        }),
                      ),
                    ),
                    status === "active" &&
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: PostReviewMsg.ClickedRevokeLink({ linkId: entry.linkId }),
                        size: "xs",
                        variant: "ghost",
                      }).children(icon(h, Trash2, "size-3.5"), tr.t("Review.links.revoke")),
                  );
              }),
            ),
      ),
      uiDetailSection(
        h,
        { slot: "post-review-comments", title: tr.t("Review.thread.title") },
        threadIds.length === 0
          ? h.p.class("text-ui-xs text-ink-muted").children(tr.t("Review.thread.empty"))
          : h.ul.class("flex flex-col gap-2").children(
              ...threadIds.map((threadId) =>
                ReviewThreadCard(h, {
                  key: threadId,
                  props: {
                    channelTexts: h.props.channelTexts,
                    locale: h.props.locale,
                    postId: h.props.postId,
                    threadId,
                    workspaceId: h.props.workspaceId,
                  },
                }),
              ),
            ),
        uiCommentComposer(h, {
          busy: model.submitting,
          label: tr.t("Review.form.commentLabel"),
          onSubmit: PostReviewMsg.SubmittedComment(),
          onUpdate: (value) => PostReviewMsg.ChangedNewComment({ value }),
          sendLabel: model.submitting ? tr.t("Review.form.sending") : tr.t("Review.form.comment"),
          value: model.newComment,
        }),
      ),
    );
  },
});
