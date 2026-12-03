import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Send } from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  uiAlert,
  uiButton,
  uiEmptyState,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AgentUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";

const AgentMsg = UiSchema.TaggedEnum({
  ChangedPrompt: { value: Schema.String },
  Failed: { message: Schema.String },
  Sent: { chatId: Schema.String },
  Submitted: {},
});

const newConversationId = (): string =>
  `conv_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;

export const AgentPage = Html.component({
  message: AgentMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    prompt: Schema.String,
    sending: Schema.Boolean,
  }),
  name: "AgentPage",
  props: Schema.Struct({
    chatId: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    history: {
      args: ({ props }) => ({ key: props.workspaceId as never }),
      query: AgentUI.History,
    },
  },
}).make({
  init: () => ({ error: null, prompt: "", sending: false }),
  update: {
    ChangedPrompt: ($, { value }) => $.evolve({ error: null, prompt: value }),
    Failed: ($, { message }) => $.evolve({ error: message, sending: false }),
    Sent: ($, { chatId }) =>
      $.evolve({ prompt: "", sending: false }).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceAgentChat({
            params: { chatId, workspaceId: $.props.workspaceId },
          }),
        ).pipe(Command.asNoop),
      ),
    Submitted: ($) => {
      const text = $.model.prompt.trim();

      if (text === "" || $.model.sending) {
        return $.model;
      }

      if ($.props.chatId === null) {
        const conversationId = newConversationId();

        return $.evolve({ error: null, sending: true }).run(
          AgentUI.StartConversation.make({
            input: {
              conversationId,
              prompt: text,
              workspaceId: WorkspaceId.make($.props.workspaceId),
            } as never,
          }).pipe(
            Command.match({
              onFailure: (f) => AgentMsg.Failed({ message: f._tag }),
              onSuccess: () => AgentMsg.Sent({ chatId: conversationId }),
            }),
          ),
        );
      }

      const conversationId = $.props.chatId;

      return $.evolve({ error: null, sending: true }).run(
        AgentUI.SendMessage.make({
          input: {
            conversationId,
            text,
          } as never,
        }).pipe(
          Command.match({
            onFailure: (f) => AgentMsg.Failed({ message: f._tag }),
            onSuccess: () => AgentMsg.Sent({ chatId: conversationId }),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;

    return h.div.class("grid h-full grid-cols-1 md:grid-cols-[260px_1fr]").children(
      // Conversations sidebar
      h.div.class("flex flex-col gap-3 border-r border-border p-3 overflow-y-auto").children(
        h.a
          .attr("href", localizePath(`/${ws}/agent`, h.props.locale))
          .class(
            "inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted",
          )
          .children(icon(h, Plus, "size-3.5"), tr.t("Agent.newChat")),
        AsyncResult.match(h.queries.history, {
          onFailure: () => null,
          onInitial: () => uiSkeleton(h, "h-20 w-full"),
          onSuccess: ({ value }) => {
            const items = Option.match(value.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(
                  (
                    s as unknown as {
                      conversations?: Record<string, { title?: string | null }>;
                    }
                  ).conversations ?? {},
                ).map(([conversationId, info]) => ({
                  conversationId,
                  title: info?.title ?? null,
                })),
            });

            return h.div.class("flex flex-col gap-0.5").children(
              ...items.map((c) =>
                h.a
                  .key(c.conversationId)
                  .attr("href", localizePath(`/${ws}/agent/${c.conversationId}`, h.props.locale))
                  .class(
                    Html.classNames(
                      "truncate rounded-md px-2.5 py-1.5 text-xs",
                      h.props.chatId === c.conversationId
                        ? "bg-muted font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    ),
                  )
                  .children(c.title || tr.t("Agent.newChat")),
              ),
            );
          },
        }),
      ),
      // Active chat area
      h.div.class("flex flex-col justify-between p-6").children(
        h.div.class("flex-1 overflow-y-auto").children(
          model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
          h.props.chatId === null
            ? h.div.class("flex flex-col gap-6").children(
                uiEmptyState(h, {
                  description: tr.t("Agent.welcomeLine"),
                  title: tr.t("Agent.welcome"),
                }),
                h.section
                  .attrs({
                    "aria-label": tr.t("Agent.examples.title"),
                    role: "region",
                  })
                  .class("mx-auto grid w-full max-w-2xl gap-2 sm:grid-cols-3")
                  .children(
                    ...(["plan", "draft", "comments"] as const).map((key) =>
                      h.button
                        .key(key)
                        .attr("type", "button")
                        .on(
                          "click",
                          AgentMsg.ChangedPrompt({ value: tr.t(`Agent.examples.${key}.prompt`) }),
                        )
                        .class(
                          "flex flex-col gap-1 rounded-xl border border-border bg-card p-3 text-left text-xs transition-colors hover:bg-accent cursor-pointer",
                        )
                        .children(
                          h.span
                            .class("font-medium text-foreground")
                            .children(tr.t(`Agent.examples.${key}.title`)),
                          h.span
                            .class("text-muted-foreground")
                            .children(tr.t(`Agent.examples.${key}.line`)),
                        ),
                    ),
                  ),
              )
            : h.p.class("text-sm text-muted-foreground").children(h.props.chatId),
        ),
        h.form
          .on("submit", () => AgentMsg.Submitted(), { preventDefault: true })
          .class("mt-4 flex items-center gap-2")
          .children(
            h.input
              .attrs({
                "aria-label": tr.t("Agent.composerLabel"),
                placeholder: tr.t("Agent.placeholder"),
                type: "text",
              })
              .class(Html.classNames(inputClasses, "flex-1"))
              .value(model.prompt)
              .on("input", ({ value }) => AgentMsg.ChangedPrompt({ value })),
            uiButton(h, {
              disabled: model.sending || model.prompt.trim() === "",
              type: "submit",
            }).children(icon(h, Send, "size-3.5"), tr.t("Agent.send")),
          ),
      ),
    );
  },
});
