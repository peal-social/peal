import { DateTime, Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Link2, MessageSquare, Trash2 } from "lucide";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import { PostId } from "peal-domain-shared/Post.id";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiListFrame,
  uiNativeSelect,
  uiTextarea,
} from "peal-ui/effect/primitives";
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

            return h.div.class("flex flex-col gap-2 px-4 py-3 text-ui-xs").children(
              model.failure !== null &&
                commandFailureAlert(h, model.failure, {
                  locale: h.props.locale,
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                h.div.class("flex flex-wrap items-center gap-1.5").children(
                  anchor !== null &&
                    h.span.class("text-ink-muted").children(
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
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: ThreadCardMsg.ClickedToggleResolve({ resolved: !shown.resolved }),
                  size: "xs",
                  variant: "ghost",
                }).children(
                  shown.resolved ? tr.t("Review.thread.reopen") : tr.t("Review.thread.resolve"),
                ),
              ),
              anchor?.selection !== null &&
                anchor?.selection !== undefined &&
                h.blockquote
                  .class("border-l-2 border-border pl-2 italic text-ink-muted")
                  .children(anchor.selection.quote),
              ...shown.comments.map((comment, idx) =>
                h.div
                  .key(`c-${String(idx)}`)
                  .class("flex flex-wrap items-baseline gap-1.5 text-foreground")
                  .children(
                    h.span
                      .class("font-medium")
                      .children(
                        comment.author._tag === "Visitor"
                          ? comment.author.name
                          : (comment.author.userId ?? tr.t("Review.reviewer.formerMember")),
                      ),
                    comment.author._tag === "Visitor" &&
                      uiBadge(h, tr.t("Review.reviewer.visitorBadge"), "secondary"),
                    h.span.children(comment.text),
                  ),
              ),
              h.form
                .on("submit", () => ThreadCardMsg.SubmittedReply(), { preventDefault: true })
                .class("mt-1 flex items-end gap-2")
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
  CommandDone: { toastKey: Schema.Literals(["comment", "revoked"]) },
  CommandFailed: { error: ReviewSectionError },
  LinkCreated: {
    access: AccessSchema,
    expiresAt: Schema.String,
    token: Schema.Redacted(Schema.String),
  },
  LinkFailed: { message: Schema.String },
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
    commandFailure: Schema.NullOr(ReviewSectionError),
    creatingLink: Schema.Boolean,
    lifetimeDays: Schema.Int,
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
    commandFailure: null,
    creatingLink: false,
    lifetimeDays: 14,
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
    ChangedAccess: ($, { access }) => $.evolve({ access, linkError: null }),
    ChangedLifetimeDays: ($, { days }) => $.evolve({ lifetimeDays: days, linkError: null }),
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

    return h.div.class("flex flex-col gap-4").children(
      model.commandFailure !== null &&
        commandFailureAlert(h, model.commandFailure, {
          locale: h.props.locale,
          tr,
          workspaceId: h.props.workspaceId,
        }),
      // Review Links card
      uiCard(h).children(
        h.div.class("flex flex-col gap-3").children(
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              h.h2
                .class("inline-flex items-center gap-2 text-sm font-medium text-foreground")
                .children(icon(h, Link2, "size-4"), tr.t("Review.links.title")),
              h.p.class("text-ui-xs text-ink-muted").children(tr.t("Review.links.description")),
            ),
          model.linkError !== null &&
            uiAlert(h, { description: model.linkError, variant: "destructive" }),
          model.madeLink !== null &&
            h.div
              .class("hairline rounded-card flex flex-col gap-2 bg-surface-2/60 p-3 text-ui-xs")
              .children(
                h.span
                  .class("font-medium text-foreground")
                  .children(tr.t("Review.links.madeTitle")),
                h.p.class("text-ink-muted").children(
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
          h.div.class("flex flex-wrap items-end gap-2").children(
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attr("for", "review-link-access")
                .class(labelClasses)
                .children(tr.t("Review.links.accessLabel")),
              uiNativeSelect(h, {
                id: "review-link-access",
                onChange: (value) =>
                  PostReviewMsg.ChangedAccess({
                    access: value === "approve" || value === "view" ? value : ("comment" as const),
                  }),
                options: [
                  { label: tr.t("Review.links.access", { access: "view" }), value: "view" },
                  { label: tr.t("Review.links.access", { access: "comment" }), value: "comment" },
                  { label: tr.t("Review.links.access", { access: "approve" }), value: "approve" },
                ],
                value: model.access,
              }),
            ),
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attr("for", "review-link-days")
                .class(labelClasses)
                .children(tr.t("Review.links.lifetimeLabel")),
              uiNativeSelect(h, {
                id: "review-link-days",
                onChange: (value) =>
                  PostReviewMsg.ChangedLifetimeDays({
                    days: value === "7" ? 7 : value === "30" ? 30 : 14,
                  }),
                options: [
                  { label: tr.t("Review.links.lifetime", { days: 7 }), value: "7" },
                  { label: tr.t("Review.links.lifetime", { days: 14 }), value: "14" },
                  { label: tr.t("Review.links.lifetime", { days: 30 }), value: "30" },
                ],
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
            : uiListFrame(
                h,
                ...links.map((entry) => {
                  const status = entry.closed ?? "active";

                  return h.div
                    .key(entry.linkId)
                    .class("flex items-center justify-between gap-2 px-3 py-2 text-ui-xs")
                    .children(
                      h.div.class("flex flex-wrap items-center gap-2").children(
                        uiBadge(
                          h,
                          tr.t("Review.links.status", { status }),
                          status === "active" ? "secondary" : "outline",
                        ),
                        h.span
                          .class("text-foreground")
                          .children(tr.t("Review.links.access", { access: entry.access })),
                        h.span.class("font-mono text-ink-muted").children(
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
      ),
      // Review Comments card
      uiCard(h).children(
        h.div.class("flex flex-col gap-3").children(
          h.h2
            .class("inline-flex items-center gap-2 text-sm font-medium text-foreground")
            .children(icon(h, MessageSquare, "size-4"), tr.t("Review.thread.title")),
          threadIds.length === 0
            ? h.p.class("text-ui-xs text-ink-muted").children(tr.t("Review.thread.empty"))
            : uiListFrame(
                h,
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
          h.form
            .on("submit", () => PostReviewMsg.SubmittedComment(), { preventDefault: true })
            .class("flex flex-col gap-2")
            .children(
              uiTextarea(h, {
                ariaLabel: tr.t("Review.form.commentLabel"),
                onUpdate: (value) => PostReviewMsg.ChangedNewComment({ value }),
                placeholder: tr.t("Review.form.commentLabel"),
                rows: 2,
                value: model.newComment,
              }),
              h.div.class("flex justify-end").children(
                uiButton(h, {
                  disabled: model.submitting || model.newComment.trim() === "",
                  size: "xs",
                  type: "submit",
                  variant: "secondary",
                }).children(
                  model.submitting ? tr.t("Review.form.sending") : tr.t("Review.form.comment"),
                ),
              ),
            ),
        ),
      ),
    );
  },
});
