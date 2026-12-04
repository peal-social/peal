import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Send } from "lucide";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { deskId } from "peal-domain-agent/Desk.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { inputClasses, uiButton, uiEmptyState, uiSkeleton } from "peal-ui/effect/primitives";
import { AgentUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";

const AgentStep = Schema.Literals(["send", "start"]);

const AgentCommandError = Schema.Union([
  AgentUI.StartConversation.error,
  AgentUI.SendMessage.error,
]);

const AgentMsg = UiSchema.TaggedEnum({
  AllocatedConversation: { conversationId: Schema.String },
  AllocatedMessage: { conversationId: Schema.String, messageId: Schema.String },
  ChangedPrompt: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryHistory: {},
  Failed: { failure: AgentCommandError, step: AgentStep },
  Sent: { chatId: Schema.String },
  Started: { conversationId: Schema.String },
  Submitted: {},
});

const retryAgentHistoryCmd = Command.make(
  "Agent/RetryHistory",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) =>
    AgentUI.History.invalidate({
      key: deskId(WorkspaceId.make(workspaceId), UserId.make(userId)),
    }),
);

export const AgentPage = Html.component({
  message: AgentMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(
      Schema.Struct({
        error: AgentCommandError,
        step: AgentStep,
      }),
    ),
    pendingConversationId: Schema.NullOr(Schema.String),
    pendingMessageId: Schema.NullOr(Schema.String),
    pendingText: Schema.NullOr(Schema.String),
    prompt: Schema.String,
    sending: Schema.Boolean,
  }),
  name: "AgentPage",
  props: Schema.Struct({
    chatId: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) =>
        props.chatId === null ? undefined : { key: ConversationId.make(props.chatId) },
      query: AgentUI.Details,
    },
    history: {
      args: ({ props }) => ({
        key: deskId(WorkspaceId.make(props.workspaceId), UserId.make(props.userId)),
      }),
      query: AgentUI.History,
    },
  },
}).make({
  init: () => ({
    failure: null,
    pendingConversationId: null,
    pendingMessageId: null,
    pendingText: null,
    prompt: "",
    sending: false,
  }),
  update: {
    AllocatedConversation: ($, { conversationId }) =>
      $.evolve({ pendingConversationId: conversationId }).run(
        AgentUI.StartConversation.make({
          input: {
            conversationId: ConversationId.make(conversationId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "start" }),
            onSuccess: () => AgentMsg.Started({ conversationId }),
          }),
        ),
      ),
    AllocatedMessage: ($, { conversationId, messageId }) => {
      const text = $.model.pendingText ?? $.model.prompt.trim();

      if (text === "") {
        return $.evolve({ sending: false });
      }

      return $.evolve({ pendingConversationId: conversationId, pendingMessageId: messageId }).run(
        AgentUI.SendMessage.make({
          input: {
            conversationId: ConversationId.make(conversationId),
            files: [],
            messageId: MessageId.make(messageId),
            skillIds: [],
            text,
            userId: UserId.make($.props.userId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "send" }),
            onSuccess: () => AgentMsg.Sent({ chatId: conversationId }),
          }),
        ),
      );
    },
    ChangedPrompt: ($, { value }) => $.evolve({ failure: null, prompt: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.sending || $.model.failure === null) {
        return $.model;
      }

      if ($.model.failure.step === "start" && $.model.pendingConversationId !== null) {
        const conversationId = $.model.pendingConversationId;

        return $.evolve({ failure: null, sending: true }).run(
          AgentUI.StartConversation.make({
            commandId,
            input: {
              conversationId: ConversationId.make(conversationId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => AgentMsg.Failed({ failure, step: "start" }),
              onSuccess: () => AgentMsg.Started({ conversationId }),
            }),
          ),
        );
      }

      if (
        $.model.failure.step === "send" &&
        $.model.pendingConversationId !== null &&
        $.model.pendingMessageId !== null &&
        $.model.pendingText !== null
      ) {
        const conversationId = $.model.pendingConversationId;

        return $.evolve({ failure: null, sending: true }).run(
          AgentUI.SendMessage.make({
            commandId,
            input: {
              conversationId: ConversationId.make(conversationId),
              files: [],
              messageId: MessageId.make($.model.pendingMessageId),
              skillIds: [],
              text: $.model.pendingText,
              userId: UserId.make($.props.userId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => AgentMsg.Failed({ failure, step: "send" }),
              onSuccess: () => AgentMsg.Sent({ chatId: conversationId }),
            }),
          ),
        );
      }

      return $.model;
    },
    ClickedRetryHistory: ($) =>
      $.run(
        retryAgentHistoryCmd
          .make({ userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      ),
    Failed: ($, { failure, step }) =>
      $.evolve({ failure: { error: failure, step }, sending: false }),
    Sent: ($, { chatId }) =>
      $.evolve({
        failure: null,
        pendingConversationId: null,
        pendingMessageId: null,
        pendingText: null,
        prompt: "",
        sending: false,
      }).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceAgentChat({
            params: { chatId, workspaceId: $.props.workspaceId },
          }),
        ).pipe(Command.asNoop),
      ),
    Started: ($, { conversationId }) =>
      $.run(
        AllocateIdCommand.make({ prefix: "msg" }).pipe(
          Command.map((messageId) => AgentMsg.AllocatedMessage({ conversationId, messageId })),
        ),
      ),
    Submitted: ($) => {
      const text = $.model.prompt.trim();

      if (text === "" || $.model.sending) {
        return $.model;
      }

      if ($.props.chatId === null) {
        return $.evolve({ failure: null, pendingText: text, sending: true }).run(
          AllocateIdCommand.make({ prefix: "conv" }).pipe(
            Command.map((conversationId) => AgentMsg.AllocatedConversation({ conversationId })),
          ),
        );
      }

      const conversationId = $.props.chatId;

      return $.evolve({
        failure: null,
        pendingConversationId: conversationId,
        pendingText: text,
        sending: true,
      }).run(
        AllocateIdCommand.make({ prefix: "msg" }).pipe(
          Command.map((messageId) => AgentMsg.AllocatedMessage({ conversationId, messageId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const historyFailure = readFailureOf(h.queries.history);

    const activeTitle = Option.flatMap(AsyncResult.value(h.queries.details), (snapshot) =>
      Option.map(snapshot.state, (s) => s.title),
    );

    return h.div.class("grid h-full grid-cols-1 md:grid-cols-[260px_1fr]").children(
      // Conversations sidebar
      h.div.class("flex flex-col gap-3 border-r border-border p-3 overflow-y-auto").children(
        h.a
          .attr("href", localizePath(`/${ws}/agent`, h.props.locale))
          .class(
            "inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted",
          )
          .children(icon(h, Plus, "size-3.5"), tr.t("Agent.newChat")),
        Option.match(AsyncResult.value(h.queries.history), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.history)
              ? readFailureAlert(h, historyFailure, {
                  locale: h.props.locale,
                  onRetry: AgentMsg.ClickedRetryHistory(),
                  tr,
                  workspaceId: ws,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (snapshot) => {
            const items = Option.match(snapshot.state, {
              onNone: () => [],
              onSome: (s) => s.listed,
            });

            return h.div.class("flex flex-col gap-2").children(
              AsyncResult.isFailure(h.queries.history) &&
                readFailureAlert(h, historyFailure, {
                  locale: h.props.locale,
                  onRetry: AgentMsg.ClickedRetryHistory(),
                  tr,
                  workspaceId: ws,
                }),
              h.div.class("flex flex-col gap-0.5").children(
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
              ),
            );
          },
        }),
      ),
      // Active chat area
      h.div.class("flex flex-col justify-between p-6").children(
        h.div.class("flex-1 overflow-y-auto").children(
          model.failure !== null &&
            commandFailureAlert(h, model.failure.error, {
              locale: h.props.locale,
              onRetry: (commandId) => AgentMsg.ClickedRetryCommand({ commandId }),
              tr,
              workspaceId: ws,
            }),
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
            : h.div
                .class("flex flex-col gap-1")
                .children(
                  h.h2
                    .class("text-sm font-semibold text-foreground")
                    .children(Option.getOrNull(activeTitle) ?? tr.t("Agent.newChat")),
                  h.p.class("font-mono text-xs text-muted-foreground").children(h.props.chatId),
                ),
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
