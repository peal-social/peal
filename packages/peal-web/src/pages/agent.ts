import { DateTime, Effect, Option, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bot, Check, Plus, RefreshCw, Send, X } from "lucide";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { deskId } from "peal-domain-agent/Desk.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiInput,
  uiSkeleton,
  uiStatusDot,
} from "peal-ui/effect/primitives";
import { uiSidebarItem } from "peal-ui/effect/workspace/sidebar";
import { uiSplitPane } from "peal-ui/effect/workspace/split-pane";
import { timelineOf } from "#agent/timeline.ts";
import { noTranscript, readTranscript, TranscriptSchema } from "#agent/transcript.ts";
import { AgentUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";

const AgentStep = Schema.Literals(["approve", "reject", "send", "start"]);

const AgentCommandError = Schema.Union([
  AgentUI.StartConversation.error,
  AgentUI.SendMessage.error,
  AgentUI.ApproveChange.error,
  AgentUI.RejectChange.error,
]);

const AgentMsg = UiSchema.TaggedEnum({
  AllocatedConversation: { conversationId: Schema.String },
  AllocatedMessage: { conversationId: Schema.String, messageId: Schema.String },
  ApprovalSettled: {},
  ChangedPrompt: { value: Schema.String },
  ClickedApprove: { approvalId: Schema.String, digest: Schema.String },
  ClickedDecline: { approvalId: Schema.String },
  ClickedRefreshTranscript: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryHistory: {},
  Failed: { failure: AgentCommandError, step: AgentStep },
  Sent: { chatId: Schema.String },
  Started: { conversationId: Schema.String },
  Submitted: {},
  TranscriptFailed: {},
  TranscriptLoaded: { transcript: TranscriptSchema },
});

const retryAgentHistoryCmd = Command.make(
  "Agent/RetryHistory",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) =>
    AgentUI.History.invalidate({
      key: deskId(WorkspaceId.make(workspaceId), UserId.make(userId)),
    }),
);

const loadTranscriptCmd = Command.make(
  "Agent/LoadTranscript",
  { args: Schema.Struct({ conversationId: Schema.String, workspaceId: Schema.String }) },
  ({ conversationId, workspaceId }) =>
    typeof globalThis.location === "undefined"
      ? Effect.succeed(AgentMsg.TranscriptLoaded({ transcript: noTranscript }))
      : readTranscript(workspaceId, conversationId).pipe(
          Effect.match({
            onFailure: () => AgentMsg.TranscriptFailed(),
            onSuccess: (transcript) => AgentMsg.TranscriptLoaded({ transcript }),
          }),
        ),
);

const formatEntryTime = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(DateTime.toDateUtc(at));

export const AgentPage = Html.component({
  message: AgentMsg,
  model: Schema.Struct({
    approvingId: Schema.NullOr(Schema.String),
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
    transcript: TranscriptSchema,
    transcriptError: Schema.Boolean,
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
    approvingId: null,
    failure: null,
    pendingConversationId: null,
    pendingMessageId: null,
    pendingText: null,
    prompt: "",
    sending: false,
    transcript: noTranscript,
    transcriptError: false,
  }),
  subscriptions: ({ props }) => [
    props.chatId !== null &&
      Subscription.make("agent-transcript-load", `${props.workspaceId}:${props.chatId}`, () =>
        Stream.succeed(AgentMsg.ClickedRefreshTranscript()),
      ),
  ],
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
    ApprovalSettled: ($) => $.evolve({ approvingId: null, failure: null }),
    ChangedPrompt: ($, { value }) => $.evolve({ failure: null, prompt: value }),
    ClickedApprove: ($, { approvalId, digest }) => {
      if ($.props.chatId === null || $.model.approvingId !== null) {
        return $.model;
      }

      return $.evolve({ approvingId: approvalId, failure: null }).run(
        AgentUI.ApproveChange.make({
          input: {
            approvalId: ApprovalId.make(approvalId),
            conversationId: ConversationId.make($.props.chatId),
            digest,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "approve" }),
            onSuccess: () => AgentMsg.ApprovalSettled(),
          }),
        ),
      );
    },
    ClickedDecline: ($, { approvalId }) => {
      if ($.props.chatId === null || $.model.approvingId !== null) {
        return $.model;
      }

      return $.evolve({ approvingId: approvalId, failure: null }).run(
        AgentUI.RejectChange.make({
          input: {
            approvalId: ApprovalId.make(approvalId),
            conversationId: ConversationId.make($.props.chatId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "reject" }),
            onSuccess: () => AgentMsg.ApprovalSettled(),
          }),
        ),
      );
    },
    ClickedRefreshTranscript: ($) =>
      $.props.chatId === null
        ? $.evolve({ transcript: noTranscript, transcriptError: false })
        : $.evolve({ transcriptError: false }).run(
            loadTranscriptCmd.make({
              conversationId: $.props.chatId,
              workspaceId: $.props.workspaceId,
            }),
          ),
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
      $.evolve({ approvingId: null, failure: { error: failure, step }, sending: false }),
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
        loadTranscriptCmd.make({
          conversationId: chatId,
          workspaceId: $.props.workspaceId,
        }),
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
    TranscriptFailed: ($) => $.evolve({ transcriptError: true }),
    TranscriptLoaded: ($, { transcript }) => $.evolve({ transcript, transcriptError: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const historyFailure = readFailureOf(h.queries.history);

    const detailsState = Option.flatMap(
      AsyncResult.value(h.queries.details),
      (snapshot) => snapshot.state,
    );
    const details = Option.getOrNull(detailsState);
    const activeTitle = details?.title ?? null;

    const timeline =
      h.props.chatId !== null ? timelineOf(details, model.transcript, DateTime.nowUnsafe()) : null;

    const composerForm = h.form
      .on("submit", () => AgentMsg.Submitted(), { preventDefault: true })
      .class(
        "mx-auto flex w-full max-w-2xl items-center gap-2 rounded-xl border border-border bg-surface-2/70 p-2 pl-3 shadow-card transition-colors focus-within:border-hairline-strong",
      )
      .children(
        uiInput(h, {
          ariaLabel: tr.t("Agent.composerLabel"),
          className:
            "h-8 flex-1 border-0 bg-transparent px-0 text-[13px] shadow-none focus-visible:ring-0",
          onUpdate: (value) => AgentMsg.ChangedPrompt({ value }),
          placeholder: tr.t("Agent.placeholder"),
          type: "text",
          value: model.prompt,
        }),
        uiButton(h, {
          ariaLabel: tr.t("Agent.send"),
          className: "size-7 shrink-0 p-0",
          corners: "round",
          disabled: model.sending || model.prompt.trim() === "",
          size: "icon-xs",
          type: "submit",
          variant: "brand",
        }).children(icon(h, Send, "size-3.5")),
      );

    return uiSplitPane(h, {
      className: "h-full",
      detail: h.div.class("flex min-h-0 flex-1 flex-col justify-between px-6 py-5").children(
        h.div
          .class(
            h.props.chatId === null
              ? "flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto py-8"
              : "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1",
          )
          .children(
            model.failure !== null &&
              commandFailureAlert(h, model.failure.error, {
                locale: h.props.locale,
                onRetry: (commandId) => AgentMsg.ClickedRetryCommand({ commandId }),
                tr,
                workspaceId: ws,
              }),
            h.props.chatId === null
              ? h.div.class("flex w-full max-w-2xl flex-col gap-6").children(
                  h.div
                    .class("flex flex-col items-center gap-1.5 text-center")
                    .children(
                      h.div
                        .class(
                          "mb-1 inline-grid size-9 place-items-center rounded-xl border border-border bg-surface-2 shadow-card",
                        )
                        .children(icon(h, Bot, "size-4 text-brand")),
                      h.h2
                        .class("text-xl font-medium tracking-tight text-foreground")
                        .children(tr.t("Agent.welcome")),
                      h.p
                        .class("text-[13px] text-ink-tertiary")
                        .children(tr.t("Agent.welcomeLine")),
                    ),
                  composerForm,
                  h.section
                    .attrs({
                      "aria-label": tr.t("Agent.examples.title"),
                      role: "region",
                    })
                    .class("grid w-full gap-2.5 sm:grid-cols-3")
                    .children(
                      ...(["plan", "draft", "comments"] as const).map((key) =>
                        h.button
                          .key(key)
                          .attr("type", "button")
                          .class(
                            "flex cursor-pointer flex-col items-start justify-start gap-1.5 rounded-xl border border-border bg-surface-2/60 p-3.5 text-left shadow-card transition-colors outline-none hover:border-hairline-strong hover:bg-surface-3/70 focus-visible:ring-2 focus-visible:ring-ring/50",
                          )
                          .on("click", () =>
                            AgentMsg.ChangedPrompt({
                              value: tr.t(`Agent.examples.${key}.prompt`),
                            }),
                          )
                          .children(
                            h.span
                              .class("text-[13px] font-medium text-foreground")
                              .children(tr.t(`Agent.examples.${key}.title`)),
                            h.span
                              .class("text-xs leading-relaxed text-ink-tertiary")
                              .children(tr.t(`Agent.examples.${key}.line`)),
                          ),
                      ),
                    ),
                )
              : h.div.class("mx-auto flex w-full max-w-2xl flex-col gap-4").children(
                  h.div
                    .class(
                      "flex items-center justify-between gap-2 border-b border-hairline-tertiary pb-2.5",
                    )
                    .children(
                      h.div
                        .class("flex min-w-0 items-center gap-2")
                        .children(
                          uiStatusDot(h, timeline?.working === true ? "brand" : "success"),
                          h.h2
                            .class("truncate text-sm font-semibold text-foreground")
                            .children(activeTitle ?? tr.t("Agent.newChat")),
                        ),
                      uiButton(h, {
                        ariaLabel: tr.t("ChannelsPage.retry"),
                        onPress: AgentMsg.ClickedRefreshTranscript(),
                        size: "icon-xs",
                        variant: "ghost",
                      }).children(icon(h, RefreshCw, "size-3.5")),
                    ),
                  model.transcriptError &&
                    uiAlert(h, { description: tr.t("Refusals.unknown"), variant: "destructive" }),
                  // Conversation transcript messages
                  timeline !== null &&
                    h.div
                      .attr("data-slot", "agent-transcript")
                      .class("flex flex-col gap-3")
                      .children(
                        ...timeline.entries.map((entry) =>
                          h.div
                            .key(entry.key)
                            .class(
                              entry._tag === "person"
                                ? "ml-auto flex max-w-xl flex-col gap-1.5 rounded-xl border border-border bg-surface-2 px-3.5 py-2.5 text-sm"
                                : "mr-auto flex max-w-xl flex-col gap-1.5 rounded-xl border border-hairline bg-surface-1 px-3.5 py-2.5 text-sm",
                            )
                            .children(
                              h.div
                                .class(
                                  "flex items-center justify-between gap-3 text-xs text-ink-tertiary",
                                )
                                .children(
                                  h.span
                                    .class("inline-flex items-center gap-1.5 font-medium")
                                    .children(
                                      entry._tag === "agent" && icon(h, Bot, "size-3 text-brand"),
                                      entry._tag === "agent"
                                        ? tr.t("WorkspaceShell.pages.agent")
                                        : tr.t("WorkspaceShell.pages.account"),
                                    ),
                                  h.span
                                    .class("font-mono tabular-nums")
                                    .children(formatEntryTime(entry.at, h.props.locale)),
                                ),
                              h.p
                                .class("whitespace-pre-wrap text-sm text-foreground")
                                .children(entry.text),
                              entry._tag === "person" &&
                                entry.skills.length > 0 &&
                                h.div
                                  .class("flex flex-wrap gap-1")
                                  .children(
                                    ...entry.skills.map((skill) =>
                                      uiBadge(h, skill.name, "outline").key(skill.skillId),
                                    ),
                                  ),
                            ),
                        ),
                      ),
                  // Explicit user-approval cards (AI suggestions are NEVER auto-applied)
                  timeline !== null &&
                    timeline.approvals.length > 0 &&
                    h.div
                      .attr("data-slot", "agent-approvals")
                      .class("flex flex-col gap-2.5")
                      .children(
                        ...timeline.approvals.map((approval) => {
                          const canDecide =
                            approval.state === "waiting" &&
                            approval.digest !== null &&
                            model.approvingId === null;

                          return uiCard(
                            h,
                            "gap-2.5 border-border bg-surface-2/60 p-3.5 shadow-card",
                          )
                            .key(approval.approvalId)
                            .children(
                              h.div
                                .class("flex flex-wrap items-center justify-between gap-2")
                                .children(
                                  h.span
                                    .class("text-xs font-semibold text-foreground")
                                    .children(
                                      tr.t("Agent.approval.title", { kind: approval.change._tag }),
                                    ),
                                  uiBadge(
                                    h,
                                    tr.t("Agent.approval.state", { state: approval.state }),
                                    approval.state === "waiting"
                                      ? "default"
                                      : approval.state === "refused" ||
                                          approval.state === "declined"
                                        ? "destructive"
                                        : "secondary",
                                  ),
                                ),
                              approval.summary !== null &&
                                h.p
                                  .class("whitespace-pre-wrap text-xs text-ink-muted")
                                  .children(approval.summary),
                              approval.reason !== null &&
                                uiAlert(h, {
                                  description: approval.reason,
                                  variant: "destructive",
                                }),
                              approval.state === "waiting" &&
                                approval.digest !== null &&
                                h.div.class("flex flex-wrap items-center gap-2 pt-1").children(
                                  uiButton(h, {
                                    disabled: !canDecide,
                                    onPress: AgentMsg.ClickedApprove({
                                      approvalId: approval.approvalId,
                                      digest: approval.digest,
                                    }),
                                    size: "xs",
                                    variant: "brand",
                                  }).children(
                                    icon(h, Check, "size-3"),
                                    tr.t("Agent.approval.approve"),
                                  ),
                                  uiButton(h, {
                                    disabled: !canDecide,
                                    onPress: AgentMsg.ClickedDecline({
                                      approvalId: approval.approvalId,
                                    }),
                                    size: "xs",
                                    variant: "outline",
                                  }).children(icon(h, X, "size-3"), tr.t("Agent.approval.decline")),
                                ),
                            );
                        }),
                      ),
                ),
          ),
        h.props.chatId !== null && h.div.class("pt-3").children(composerForm),
      ),
      listClassName: "md:w-64",
      list: h.div.class("flex flex-col gap-1.5 p-2.5").children(
        uiSidebarItem(h, {
          active: h.props.chatId === null,
          href: localizePath(`/${ws}/agent`, h.props.locale),
          icon: Plus,
          label: tr.t("Agent.newChat"),
        }),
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

            return h.div.class("flex flex-col gap-1").children(
              AsyncResult.isFailure(h.queries.history) &&
                readFailureAlert(h, historyFailure, {
                  locale: h.props.locale,
                  onRetry: AgentMsg.ClickedRetryHistory(),
                  tr,
                  workspaceId: ws,
                }),
              ...items.map((c) =>
                uiSidebarItem(h, {
                  active: h.props.chatId === c.conversationId,
                  href: localizePath(`/${ws}/agent/${c.conversationId}`, h.props.locale),
                  label: c.title || tr.t("Agent.newChat"),
                }),
              ),
            );
          },
        }),
      ),
    });
  },
});
