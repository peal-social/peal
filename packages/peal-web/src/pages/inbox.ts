import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { uiTabs } from "peal-ui/effect/overlays";
import { uiAlert, uiBadge, uiEmptyState, uiListFrame, uiSkeleton } from "peal-ui/effect/primitives";
import { InboxUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const InboxMsg = UiSchema.TaggedEnum({
  ChangedTab: { tab: Schema.String },
});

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
      args: ({ props }) => ({
        input: { workspaceId: WorkspaceId.make(props.workspaceId) } as never,
      }),
      query: InboxUI.Conversations,
    },
    reviews: {
      args: ({ props }) => ({
        input: { workspaceId: WorkspaceId.make(props.workspaceId) } as never,
      }),
      query: InboxUI.Reviews,
    },
    threads: {
      args: ({ props }) => ({
        input: { workspaceId: WorkspaceId.make(props.workspaceId) } as never,
      }),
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
              return AsyncResult.match(h.queries.reviews, {
                onFailure: () =>
                  uiAlert(h, {
                    description: tr.t("InboxReviews.loadFailed"),
                    variant: "destructive",
                  }),
                onInitial: () => uiSkeleton(h, "h-24 w-full"),
                onSuccess: ({ value }) => {
                  const { items } = value;

                  return items.length === 0
                    ? uiEmptyState(h, {
                        description: tr.t("InboxList.reviewsKept"),
                        title: tr.t("InboxList.noReviews"),
                      })
                    : uiListFrame(
                        h,
                        ...items.map((rev) =>
                          h.a
                            .key(rev.reviewId)
                            .attr(
                              "href",
                              localizePath(`/${ws}/inbox/reviews/${rev.reviewId}`, h.props.locale),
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
                      );
                },
              });
            }

            if (active === "messages") {
              return AsyncResult.match(h.queries.conversations, {
                onFailure: () =>
                  uiAlert(h, {
                    description: tr.t("InboxMessages.loadFailed"),
                    variant: "destructive",
                  }),
                onInitial: () => uiSkeleton(h, "h-24 w-full"),
                onSuccess: ({ value }) => {
                  const { items } = value;

                  return items.length === 0
                    ? uiEmptyState(h, {
                        description: tr.t("InboxList.messagesKept"),
                        title: tr.t("InboxList.noMessages"),
                      })
                    : uiListFrame(
                        h,
                        ...items.map((conv) =>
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
                      );
                },
              });
            }

            return AsyncResult.match(h.queries.threads, {
              onFailure: () =>
                uiAlert(h, {
                  description: tr.t("InboxList.loadFailed"),
                  variant: "destructive",
                }),
              onInitial: () => uiSkeleton(h, "h-24 w-full"),
              onSuccess: ({ value }) => {
                const { items } = value;

                return items.length === 0
                  ? uiEmptyState(h, { title: tr.t("InboxList.noComments") })
                  : uiListFrame(
                      h,
                      ...items.map((thread) =>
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
                    );
              },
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
