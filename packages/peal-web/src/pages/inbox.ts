import { Duration, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { reviewKeptFor } from "peal-domain-inbox/Review/ExpireReview.command";
import { conversationsKeptForDays } from "peal-domain-inbox/SocialAccount/Mailbox";
import { uiTabs } from "peal-ui/effect/overlays";
import {
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { InboxUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const InboxTab = Schema.Literals(["comments", "messages", "reviews"]);

const InboxMsg = UiSchema.TaggedEnum({
  ChangedTab: { tab: Schema.String },
  ClickedLoadMore: { tab: InboxTab },
  ClickedRetry: { tab: InboxTab },
});

const retryInboxCmd = Command.make(
  "Inbox/Retry",
  { args: Schema.Struct({ tab: InboxTab }) },
  ({ tab }) => {
    if (tab === "reviews") {
      return InboxUI.Reviews.invalidate({ input: {} });
    }

    if (tab === "messages") {
      return InboxUI.Conversations.invalidate({ input: {} });
    }

    return InboxUI.Threads.invalidate({ input: {} });
  },
);

export const InboxPage = Html.component({
  message: InboxMsg,
  model: Schema.Struct({
    tab: Schema.String,
  }),
  name: "InboxPage",
  props: Schema.Struct({
    activeId: Schema.NullOr(Schema.String),
    activeKind: Schema.Literals(["comment", "message", "none", "review"]),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    conversations: {
      args: () => ({ input: {} }),
      query: InboxUI.Conversations,
    },
    reviews: {
      args: () => ({ input: {} }),
      query: InboxUI.Reviews,
    },
    threads: {
      args: () => ({ input: {} }),
      query: InboxUI.Threads,
    },
  },
}).make({
  init: ($) => ({
    tab:
      $.props.activeKind === "review"
        ? "reviews"
        : $.props.activeKind === "message"
          ? "messages"
          : "comments",
  }),
  update: {
    ChangedTab: ($, { tab }) => $.evolve({ tab }),
    ClickedLoadMore: ($, { tab }) => {
      if (tab === "reviews") {
        return $.loadMore("reviews");
      }

      if (tab === "messages") {
        return $.loadMore("conversations");
      }

      return $.loadMore("threads");
    },
    ClickedRetry: ($, { tab }) => $.run(retryInboxCmd.make({ tab }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;

    return h.div.class("grid h-full grid-cols-1 md:grid-cols-[320px_1fr]").children(
      // Left list pane
      h.div.class("border-r border-border p-4 overflow-y-auto").children(
        uiTabs(h, {
          key: "inbox-tabs",
          onChange: (tab) => InboxMsg.ChangedTab({ tab }),
          panel: (active) => {
            if (active === "reviews") {
              const failure = readFailureOf(h.queries.reviews);

              return Option.match(AsyncResult.value(h.queries.reviews), {
                onNone: () =>
                  AsyncResult.isFailure(h.queries.reviews)
                    ? readFailureAlert(h, failure, {
                        fallbackKey: "InboxReviews.loadFailed",
                        locale: h.props.locale,
                        onRetry: InboxMsg.ClickedRetry({ tab: "reviews" }),
                        tr,
                        workspaceId: ws,
                      })
                    : uiSkeleton(h, "h-24 w-full"),
                onSome: (page) =>
                  h.div.class("flex flex-col gap-3").children(
                    AsyncResult.isFailure(h.queries.reviews) &&
                      readFailureAlert(h, failure, {
                        fallbackKey: "InboxReviews.loadFailed",
                        locale: h.props.locale,
                        onRetry: InboxMsg.ClickedRetry({ tab: "reviews" }),
                        tr,
                        workspaceId: ws,
                      }),
                    page.items.length === 0
                      ? uiEmptyState(h, {
                          description: tr.t("InboxList.reviewsKept", {
                            days: Math.round(Duration.toDays(reviewKeptFor)),
                          }),
                          title: tr.t("InboxList.noReviews"),
                        })
                      : uiListFrame(
                          h,
                          ...page.items.map((rev) =>
                            h.a
                              .key(rev.reviewId)
                              .attr(
                                "href",
                                localizePath(
                                  `/${ws}/inbox/reviews/${rev.reviewId}`,
                                  h.props.locale,
                                ),
                              )
                              .class("flex flex-col gap-1 px-3 py-2.5 text-sm hover:bg-muted/40")
                              .children(
                                h.span.class("font-medium").children(rev.reviewer ?? rev.reviewId),
                                rev.stars !== null &&
                                  h.p
                                    .class("text-xs text-muted-foreground")
                                    .children(`${String(rev.stars)} / 5`),
                              ),
                          ),
                        ),
                    page.more._tag === "Available" &&
                      uiButton(h, {
                        disabled: h.queries.reviews.waiting,
                        onPress: InboxMsg.ClickedLoadMore({ tab: "reviews" }),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("InboxList.showMore")),
                  ),
              });
            }

            if (active === "messages") {
              const failure = readFailureOf(h.queries.conversations);

              return Option.match(AsyncResult.value(h.queries.conversations), {
                onNone: () =>
                  AsyncResult.isFailure(h.queries.conversations)
                    ? readFailureAlert(h, failure, {
                        fallbackKey: "InboxMessages.loadFailed",
                        locale: h.props.locale,
                        onRetry: InboxMsg.ClickedRetry({ tab: "messages" }),
                        tr,
                        workspaceId: ws,
                      })
                    : uiSkeleton(h, "h-24 w-full"),
                onSome: (page) =>
                  h.div.class("flex flex-col gap-3").children(
                    AsyncResult.isFailure(h.queries.conversations) &&
                      readFailureAlert(h, failure, {
                        fallbackKey: "InboxMessages.loadFailed",
                        locale: h.props.locale,
                        onRetry: InboxMsg.ClickedRetry({ tab: "messages" }),
                        tr,
                        workspaceId: ws,
                      }),
                    page.items.length === 0
                      ? uiEmptyState(h, {
                          description: tr.t("InboxList.messagesKept", {
                            days: conversationsKeptForDays,
                          }),
                          title: tr.t("InboxList.noMessages"),
                        })
                      : uiListFrame(
                          h,
                          ...page.items.map((conv) =>
                            h.a
                              .key(conv.conversationId)
                              .attr(
                                "href",
                                localizePath(
                                  `/${ws}/inbox/messages/${conv.conversationId}`,
                                  h.props.locale,
                                ),
                              )
                              .class(
                                "flex items-center justify-between px-3 py-2.5 text-sm hover:bg-muted/40",
                              )
                              .children(
                                h.span.class("truncate font-medium").children(conv.conversationId),
                                conv.unread && uiBadge(h, "1", "default"),
                              ),
                          ),
                        ),
                    page.more._tag === "Available" &&
                      uiButton(h, {
                        disabled: h.queries.conversations.waiting,
                        onPress: InboxMsg.ClickedLoadMore({ tab: "messages" }),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("InboxList.showMore")),
                  ),
              });
            }

            const failure = readFailureOf(h.queries.threads);

            return Option.match(AsyncResult.value(h.queries.threads), {
              onNone: () =>
                AsyncResult.isFailure(h.queries.threads)
                  ? readFailureAlert(h, failure, {
                      fallbackKey: "InboxList.loadFailed",
                      locale: h.props.locale,
                      onRetry: InboxMsg.ClickedRetry({ tab: "comments" }),
                      tr,
                      workspaceId: ws,
                    })
                  : uiSkeleton(h, "h-24 w-full"),
              onSome: (page) =>
                h.div.class("flex flex-col gap-3").children(
                  AsyncResult.isFailure(h.queries.threads) &&
                    readFailureAlert(h, failure, {
                      fallbackKey: "InboxList.loadFailed",
                      locale: h.props.locale,
                      onRetry: InboxMsg.ClickedRetry({ tab: "comments" }),
                      tr,
                      workspaceId: ws,
                    }),
                  page.items.length === 0
                    ? uiEmptyState(h, { title: tr.t("InboxList.noComments") })
                    : uiListFrame(
                        h,
                        ...page.items.map((thread) =>
                          h.a
                            .key(thread.threadId)
                            .attr(
                              "href",
                              localizePath(`/${ws}/inbox/${thread.threadId}`, h.props.locale),
                            )
                            .class(
                              "flex items-center justify-between px-3 py-2.5 text-sm hover:bg-muted/40",
                            )
                            .children(
                              h.span.class("truncate font-medium").children(thread.threadId),
                              uiBadge(h, thread.platform, "secondary"),
                            ),
                        ),
                      ),
                  page.more._tag === "Available" &&
                    uiButton(h, {
                      disabled: h.queries.threads.waiting,
                      onPress: InboxMsg.ClickedLoadMore({ tab: "comments" }),
                      size: "sm",
                      variant: "outline",
                    }).children(tr.t("InboxList.showMore")),
                ),
            });
          },
          tabs: [
            { label: tr.t("InboxList.comments"), value: "comments" },
            { label: tr.t("InboxList.reviews"), value: "reviews" },
            { label: tr.t("InboxList.messages"), value: "messages" },
          ],
          value: model.tab,
        }),
      ),
      // Right detail pane
      h.div.class("flex flex-col p-6 overflow-y-auto").children(
        h.props.activeId === null
          ? uiEmptyState(h, {
              description: tr.t("InboxList.nothingOpenHint"),
              title: tr.t("InboxList.nothingOpen"),
            })
          : h.div
              .class("flex flex-col gap-3")
              .children(
                h.h2.class("text-base font-semibold").children(h.props.activeId),
                h.p.class("text-xs text-muted-foreground").children(h.props.activeKind),
              ),
      ),
    );
  },
});
