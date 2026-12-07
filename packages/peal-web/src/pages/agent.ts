import { DateTime, Effect, Option, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bot, Check, Maximize2, Pencil, Plus, RefreshCw, Send, Star, Trash2, X } from "lucide";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { deskId } from "peal-domain-agent/Desk.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiInput,
  uiLinkButton,
  uiNativeSelect,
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
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";

const AgentStep = Schema.Literals([
  "approve",
  "delete",
  "reject",
  "rename",
  "send",
  "star",
  "start",
]);

const AgentCommandError = Schema.Union([
  AgentUI.StartConversation.error,
  AgentUI.SendMessage.error,
  AgentUI.ApproveChange.error,
  AgentUI.RejectChange.error,
  AgentUI.RenameConversation.error,
  AgentUI.StarConversation.error,
  AgentUI.DeleteConversation.error,
]);

const AgentMsg = UiSchema.TaggedEnum({
  AllocatedConversation: { conversationId: Schema.String },
  AllocatedMessage: { conversationId: Schema.String, messageId: Schema.String },
  ApprovalSettled: {},
  CanceledRename: {},
  ChangedPrompt: { value: Schema.String },
  ChangedRenameTitle: { value: Schema.String },
  ClickedApprove: { approvalId: Schema.String, digest: Schema.String },
  ClickedDecline: { approvalId: Schema.String },
  ClickedDeleteConfirm: { conversationId: Schema.String },
  ClickedNewLocalChat: {},
  ClickedRefreshTranscript: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryHistory: {},
  ClickedSelectLocalChat: { chatId: Schema.NullOr(Schema.String) },
  ClickedStar: { conversationId: Schema.String, starred: Schema.Boolean },
  ClosedDeleteConfirm: {},
  ConversationDeleted: { conversationId: Schema.String },
  ConversationUpdated: {},
  Failed: { failure: AgentCommandError, step: AgentStep },
  OpenedDeleteConfirm: { conversationId: Schema.String },
  OpenedRename: { conversationId: Schema.String, currentTitle: Schema.String },
  Sent: { chatId: Schema.String },
  Started: { conversationId: Schema.String },
  Submitted: {},
  SubmittedRename: {},
  TranscriptFailed: {},
  TranscriptLoaded: { nowEpochMs: Schema.Number, transcript: TranscriptSchema },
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
    Effect.gen(function* loadTranscriptEffect() {
      const now = yield* DateTime.now;
      const nowEpochMs = DateTime.toEpochMillis(now);

      if (typeof globalThis.location === "undefined") {
        return AgentMsg.TranscriptLoaded({ nowEpochMs, transcript: noTranscript });
      }

      return yield* readTranscript(workspaceId, conversationId).pipe(
        Effect.match({
          onFailure: () => AgentMsg.TranscriptFailed(),
          onSuccess: (transcript) => AgentMsg.TranscriptLoaded({ nowEpochMs, transcript }),
        }),
      );
    }),
);

const formatEntryTime = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(DateTime.toDateUtc(at));

const activeChatIdOf = (
  props: { readonly chatId: string | null; readonly compact?: boolean | undefined },
  model: { readonly localChatId: string | null },
): string | null => (props.compact === true ? model.localChatId : props.chatId);

export const AgentPage = Html.component({
  message: AgentMsg,
  model: Schema.Struct({
    approvingId: Schema.NullOr(Schema.String),
    confirmDeleteId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(
      Schema.Struct({
        error: AgentCommandError,
        step: AgentStep,
      }),
    ),
    localChatId: Schema.NullOr(Schema.String),
    nowEpochMs: Schema.Number,
    pendingApprovalDigest: Schema.NullOr(Schema.String),
    pendingApprovalId: Schema.NullOr(Schema.String),
    pendingConversationId: Schema.NullOr(Schema.String),
    pendingMessageId: Schema.NullOr(Schema.String),
    pendingText: Schema.NullOr(Schema.String),
    prompt: Schema.String,
    renamingId: Schema.NullOr(Schema.String),
    renamingTitle: Schema.String,
    sending: Schema.Boolean,
    transcript: TranscriptSchema,
    transcriptError: Schema.Boolean,
  }),
  name: "AgentPage",
  props: Schema.Struct({
    chatId: Schema.NullOr(Schema.String),
    compact: Schema.optionalKey(Schema.Boolean),
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ model, props }) => {
        const chatId = activeChatIdOf(props, model);

        return chatId === null ? undefined : { key: ConversationId.make(chatId) };
      },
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
  init: ($) => ({
    approvingId: null,
    confirmDeleteId: null,
    failure: null,
    localChatId: $.props.chatId,
    nowEpochMs: 0,
    pendingApprovalDigest: null,
    pendingApprovalId: null,
    pendingConversationId: null,
    pendingMessageId: null,
    pendingText: null,
    prompt: "",
    renamingId: null,
    renamingTitle: "",
    sending: false,
    transcript: noTranscript,
    transcriptError: false,
  }),
  subscriptions: ({ model, props }) => {
    const chatId = activeChatIdOf(props, model);

    return [
      chatId !== null &&
        Subscription.make("agent-transcript-load", `${props.workspaceId}:${chatId}`, () =>
          Stream.succeed(AgentMsg.ClickedRefreshTranscript()),
        ),
    ];
  },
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
    ApprovalSettled: ($) =>
      $.evolve({
        approvingId: null,
        failure: null,
        pendingApprovalDigest: null,
        pendingApprovalId: null,
      }),
    CanceledRename: ($) => $.evolve({ renamingId: null, renamingTitle: "" }),
    ChangedPrompt: ($, { value }) => $.evolve({ failure: null, prompt: value }),
    ChangedRenameTitle: ($, { value }) => $.evolve({ renamingTitle: value }),
    ClickedApprove: ($, { approvalId, digest }) => {
      const chatId = activeChatIdOf($.props, $.model);

      if (chatId === null || $.model.approvingId !== null) {
        return $.model;
      }

      return $.evolve({
        approvingId: approvalId,
        failure: null,
        pendingApprovalDigest: digest,
        pendingApprovalId: approvalId,
      }).run(
        AgentUI.ApproveChange.make({
          input: {
            approvalId: ApprovalId.make(approvalId),
            conversationId: ConversationId.make(chatId),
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
      const chatId = activeChatIdOf($.props, $.model);

      if (chatId === null || $.model.approvingId !== null) {
        return $.model;
      }

      return $.evolve({
        approvingId: approvalId,
        failure: null,
        pendingApprovalDigest: null,
        pendingApprovalId: approvalId,
      }).run(
        AgentUI.RejectChange.make({
          input: {
            approvalId: ApprovalId.make(approvalId),
            conversationId: ConversationId.make(chatId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "reject" }),
            onSuccess: () => AgentMsg.ApprovalSettled(),
          }),
        ),
      );
    },
    ClickedDeleteConfirm: ($, { conversationId }) =>
      $.evolve({ confirmDeleteId: null, failure: null }).run(
        AgentUI.DeleteConversation.make({
          input: { conversationId: ConversationId.make(conversationId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "delete" }),
            onSuccess: () => AgentMsg.ConversationDeleted({ conversationId }),
          }),
        ),
      ),
    ClickedNewLocalChat: ($) =>
      $.evolve({
        failure: null,
        localChatId: null,
        transcript: noTranscript,
        transcriptError: false,
      }),
    ClickedRefreshTranscript: ($) => {
      const chatId = activeChatIdOf($.props, $.model);

      return chatId === null
        ? $.evolve({ transcript: noTranscript, transcriptError: false })
        : $.evolve({ transcriptError: false }).run(
            loadTranscriptCmd.make({
              conversationId: chatId,
              workspaceId: $.props.workspaceId,
            }),
          );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.sending || $.model.approvingId !== null || $.model.failure === null) {
        return $.model;
      }

      const chatId = activeChatIdOf($.props, $.model);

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

      if (
        $.model.failure.step === "approve" &&
        chatId !== null &&
        $.model.pendingApprovalId !== null &&
        $.model.pendingApprovalDigest !== null
      ) {
        const approvalId = $.model.pendingApprovalId;
        const digest = $.model.pendingApprovalDigest;

        return $.evolve({ approvingId: approvalId, failure: null }).run(
          AgentUI.ApproveChange.make({
            commandId,
            input: {
              approvalId: ApprovalId.make(approvalId),
              conversationId: ConversationId.make(chatId),
              digest,
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => AgentMsg.Failed({ failure, step: "approve" }),
              onSuccess: () => AgentMsg.ApprovalSettled(),
            }),
          ),
        );
      }

      if (
        $.model.failure.step === "reject" &&
        chatId !== null &&
        $.model.pendingApprovalId !== null
      ) {
        const approvalId = $.model.pendingApprovalId;

        return $.evolve({ approvingId: approvalId, failure: null }).run(
          AgentUI.RejectChange.make({
            commandId,
            input: {
              approvalId: ApprovalId.make(approvalId),
              conversationId: ConversationId.make(chatId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => AgentMsg.Failed({ failure, step: "reject" }),
              onSuccess: () => AgentMsg.ApprovalSettled(),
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
    ClickedSelectLocalChat: ($, { chatId }) =>
      chatId === null
        ? $.evolve({
            failure: null,
            localChatId: null,
            transcript: noTranscript,
            transcriptError: false,
          })
        : $.evolve({
            failure: null,
            localChatId: chatId,
            transcript: noTranscript,
            transcriptError: false,
          }).run(
            loadTranscriptCmd.make({
              conversationId: chatId,
              workspaceId: $.props.workspaceId,
            }),
          ),
    ClickedStar: ($, { conversationId, starred }) =>
      $.evolve({ failure: null }).run(
        AgentUI.StarConversation.make({
          input: {
            conversationId: ConversationId.make(conversationId),
            starred,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "star" }),
            onSuccess: () => AgentMsg.ConversationUpdated(),
          }),
        ),
      ),
    ClosedDeleteConfirm: ($) => $.evolve({ confirmDeleteId: null }),
    ConversationDeleted: ($, { conversationId }) => {
      const currentChatId = activeChatIdOf($.props, $.model);
      const deletedActive = currentChatId === conversationId;

      if ($.props.compact === true) {
        return $.evolve({
          confirmDeleteId: null,
          failure: null,
          ...(deletedActive
            ? { localChatId: null, transcript: noTranscript, transcriptError: false }
            : {}),
        });
      }

      const next = $.evolve({ confirmDeleteId: null, failure: null });

      return deletedActive
        ? next.run(
            Router.push(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspaceAgent({
                  params: { workspaceId: $.props.workspaceId },
                }),
                $.props.locale,
              ),
            ).pipe(Command.asNoop),
          )
        : next;
    },
    ConversationUpdated: ($) => $.evolve({ failure: null, renamingId: null, renamingTitle: "" }),
    Failed: ($, { failure, step }) =>
      $.evolve({ approvingId: null, failure: { error: failure, step }, sending: false }),
    OpenedDeleteConfirm: ($, { conversationId }) => $.evolve({ confirmDeleteId: conversationId }),
    OpenedRename: ($, { conversationId, currentTitle }) =>
      $.evolve({ renamingId: conversationId, renamingTitle: currentTitle }),
    Sent: ($, { chatId }) => {
      const base = $.evolve({
        failure: null,
        localChatId: $.props.compact === true ? chatId : $.model.localChatId,
        pendingConversationId: null,
        pendingMessageId: null,
        pendingText: null,
        prompt: "",
        sending: false,
      });

      const refreshCmd = loadTranscriptCmd.make({
        conversationId: chatId,
        workspaceId: $.props.workspaceId,
      });

      return $.props.compact === true
        ? base.run(refreshCmd)
        : base.run(
            Router.push(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspaceAgentChat({
                  params: { chatId, workspaceId: $.props.workspaceId },
                }),
                $.props.locale,
              ),
            ).pipe(Command.asNoop),
            refreshCmd,
          );
    },
    Started: ($, { conversationId }) =>
      $.run(
        AllocateIdCommand.make({ prefix: "msg" }).pipe(
          Command.map((messageId) => AgentMsg.AllocatedMessage({ conversationId, messageId })),
        ),
      ),
    Submitted: ($) => {
      const text = $.model.prompt.trim();
      const chatId = activeChatIdOf($.props, $.model);

      if (text === "" || $.model.sending) {
        return $.model;
      }

      if (chatId === null) {
        return $.evolve({ failure: null, pendingText: text, sending: true }).run(
          AllocateIdCommand.make({ prefix: "conv" }).pipe(
            Command.map((conversationId) => AgentMsg.AllocatedConversation({ conversationId })),
          ),
        );
      }

      return $.evolve({
        failure: null,
        pendingConversationId: chatId,
        pendingText: text,
        sending: true,
      }).run(
        AllocateIdCommand.make({ prefix: "msg" }).pipe(
          Command.map((messageId) =>
            AgentMsg.AllocatedMessage({ conversationId: chatId, messageId }),
          ),
        ),
      );
    },
    SubmittedRename: ($) => {
      const conversationId = $.model.renamingId;
      const title = $.model.renamingTitle.replace(/[\r\n]+/gu, " ").trim();

      if (conversationId === null || title === "") {
        return $.evolve({ renamingId: null, renamingTitle: "" });
      }

      return $.evolve({ failure: null }).run(
        AgentUI.RenameConversation.make({
          input: {
            conversationId: ConversationId.make(conversationId),
            title,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentMsg.Failed({ failure, step: "rename" }),
            onSuccess: () => AgentMsg.ConversationUpdated(),
          }),
        ),
      );
    },
    TranscriptFailed: ($) => $.evolve({ transcriptError: true }),
    TranscriptLoaded: ($, { nowEpochMs, transcript }) =>
      $.evolve({ nowEpochMs, transcript, transcriptError: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const isCompact = h.props.compact === true;
    const activeChatId = activeChatIdOf(h.props, model);
    const historyFailure = readFailureOf(h.queries.history);

    const historyItems = Option.match(AsyncResult.value(h.queries.history), {
      onNone: () => [],
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => [],
          onSome: (s) => s.listed,
        }),
    });

    const detailsState = Option.flatMap(
      AsyncResult.value(h.queries.details),
      (snapshot) => snapshot.state,
    );
    const details = Option.getOrNull(detailsState);
    const activeTitle = details?.title ?? null;

    const timeline =
      activeChatId !== null
        ? timelineOf(details, model.transcript, DateTime.makeUnsafe(model.nowEpochMs))
        : null;

    const composerForm = h.form
      .on("submit", () => AgentMsg.Submitted(), { preventDefault: true })
      .class(
        isCompact
          ? "hairline rounded-card flex w-full items-center gap-2 bg-surface-2/60 p-1.5 pl-3 shadow-card transition-colors duration-150 focus-within:border-brand-focus"
          : "hairline rounded-card mx-auto flex w-full max-w-178 items-center gap-2 bg-surface-2/60 p-2 pl-3.5 shadow-card transition-colors duration-150 focus-within:border-brand-focus",
      )
      .children(
        uiInput(h, {
          ariaLabel: tr.t("Agent.composerLabel"),
          className:
            "h-8 flex-1 border-0 bg-transparent px-0 text-[13px] shadow-none focus-visible:ring-0",
          onUpdate: (value) => AgentMsg.ChangedPrompt({ value }),
          placeholder: isCompact ? tr.t("Agent.panelPlaceholder") : tr.t("Agent.placeholder"),
          type: "text",
          value: model.prompt,
        }),
        uiButton(h, {
          ariaLabel: tr.t("Agent.send"),
          className: "size-6 shrink-0 p-0",
          corners: "round",
          disabled: model.sending || model.prompt.trim() === "",
          size: "icon-xs",
          type: "submit",
          variant: "brand",
        }).children(icon(h, Send, "size-3")),
      );

    const renderTranscriptAndApprovals = () =>
      h.div
        .class(
          isCompact ? "flex w-full flex-col gap-3" : "mx-auto flex w-full max-w-178 flex-col gap-4",
        )
        .children(
          h.div.class("hairline-b flex items-center justify-between gap-2 pb-2.5").children(
            h.div.class("flex min-w-0 items-center gap-2").children(
              uiStatusDot(h, timeline?.working === true ? "brand" : "success", {
                className: "size-1.5",
              }),
              h.h2
                .class("truncate text-[13px] font-medium text-foreground")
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
            uiAlert(h, { description: tr.t("Agent.transcriptUnread"), variant: "destructive" }),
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
                        ? "hairline rounded-card ml-auto flex max-w-xl flex-col gap-1.5 bg-surface-2/70 px-3.5 py-2.5 text-ui"
                        : "hairline rounded-card mr-auto flex max-w-xl flex-col gap-1.5 bg-surface-1 px-3.5 py-2.5 text-ui",
                    )
                    .children(
                      h.div
                        .class("flex items-center justify-between gap-3 text-xs text-ink-tertiary")
                        .children(
                          h.span
                            .class("inline-flex items-center gap-1.5 font-medium")
                            .children(
                              entry._tag === "agent" && icon(h, Bot, "size-3 text-brand"),
                              entry._tag === "agent"
                                ? tr.t("WorkspaceShell.pages.agent")
                                : tr.t("Agent.you"),
                            ),
                          h.span
                            .class("font-mono tabular-nums")
                            .children(formatEntryTime(entry.at, h.props.locale)),
                        ),
                      h.p.class("whitespace-pre-wrap text-ui text-foreground").children(entry.text),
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
          // Explicit user-approval cards (STRICT COMPLIANCE: AI suggestions are NEVER auto-applied)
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

                  return uiCard(h, "gap-2.5 p-3.5")
                    .key(approval.approvalId)
                    .children(
                      h.div
                        .class("flex flex-wrap items-center justify-between gap-2")
                        .children(
                          h.span
                            .class("text-xs font-semibold text-foreground")
                            .children(tr.t("Agent.approval.title", { kind: approval.change._tag })),
                          uiBadge(
                            h,
                            tr.t("Agent.approval.state", { state: approval.state }),
                            approval.state === "waiting"
                              ? "default"
                              : approval.state === "refused" || approval.state === "declined"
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
                          }).children(icon(h, Check, "size-3"), tr.t("Agent.approval.approve")),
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
        );

    const starterExamples = h.section
      .attrs({
        "aria-label": tr.t("Agent.examples.title"),
        role: "region",
      })
      .class(
        isCompact ? "flex w-full flex-col gap-2" : "grid w-full max-w-178 gap-2.5 sm:grid-cols-3",
      )
      .children(
        ...(["plan", "draft", "comments"] as const).map((key) =>
          uiButton(h, {
            className:
              "hairline h-auto flex-col items-start justify-start gap-1 rounded-lg bg-transparent p-3.5 text-left whitespace-normal hover:bg-surface-2/55",
            onPress: AgentMsg.ChangedPrompt({
              value: tr.t(`Agent.examples.${key}.prompt`),
            }),
            variant: "ghost",
          })
            .key(key)
            .children(
              h.span
                .class("text-[13px] font-medium text-foreground")
                .children(tr.t(`Agent.examples.${key}.title`)),
              h.span
                .class("text-xs leading-relaxed text-ink-tertiary")
                .children(tr.t(`Agent.examples.${key}.line`)),
            ),
        ),
      );

    // Embeddable compact mode for the ⌘J floating Agent drawer
    if (isCompact) {
      const fullPageHref =
        activeChatId !== null
          ? localizePath(`/${ws}/agent/${activeChatId}`, h.props.locale)
          : localizePath(`/${ws}/agent`, h.props.locale);

      return h.div
        .attr("data-slot", "agent-compact")
        .class("flex min-h-0 flex-1 flex-col overflow-hidden")
        .children(
          h.div
            .class("hairline-b flex h-9 shrink-0 items-center justify-between gap-1.5 px-2.5")
            .children(
              h.div.class("flex min-w-0 flex-1 items-center gap-1.5").children(
                uiButton(h, {
                  ariaLabel: tr.t("Agent.newChat"),
                  onPress: AgentMsg.ClickedNewLocalChat(),
                  size: "icon-xs",
                  variant: "ghost",
                }).children(icon(h, Plus, "size-3.5")),
                historyItems.length > 0 &&
                  uiNativeSelect(h, {
                    ariaLabel: tr.t("Agent.menu.switch"),
                    className: "h-6 max-w-48 truncate text-xs",
                    onChange: (value) =>
                      AgentMsg.ClickedSelectLocalChat({
                        chatId: value === "" ? null : value,
                      }),
                    options: [
                      { label: tr.t("Agent.newChat"), value: "" },
                      ...historyItems.map((c) => ({
                        label: c.title || tr.t("Agent.newChat"),
                        value: c.conversationId,
                      })),
                    ],
                    value: activeChatId ?? "",
                  }),
              ),
              uiLinkButton(h, {
                ariaLabel: tr.t("Agent.panel.fullPage"),
                href: fullPageHref,
                size: "icon-xs",
                variant: "ghost",
              }).children(icon(h, Maximize2, "size-3.5")),
            ),
          h.div.class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3").children(
            model.failure !== null &&
              commandFailureAlert(h, model.failure.error, {
                locale: h.props.locale,
                onRetry: (commandId) => AgentMsg.ClickedRetryCommand({ commandId }),
                tr,
                workspaceId: ws,
              }),
            activeChatId === null
              ? h.div
                  .class("flex flex-col gap-3 py-2")
                  .children(
                    h.div
                      .class("flex flex-col gap-1")
                      .children(
                        h.h2
                          .class("text-[15px] font-medium tracking-[-0.01em] text-foreground")
                          .children(tr.t("Agent.welcome")),
                        h.p.class("text-xs text-ink-tertiary").children(tr.t("Agent.welcomeLine")),
                      ),
                    starterExamples,
                  )
              : renderTranscriptAndApprovals(),
          ),
          h.div.class("hairline-t shrink-0 p-2.5").children(composerForm),
        );
    }

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiSplitPane(h, {
        className: "h-full",
        detail: h.div.class("flex min-h-0 flex-1 flex-col justify-between px-6 py-5").children(
          h.div
            .class(
              activeChatId === null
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
              activeChatId === null
                ? h.div
                    .class("flex w-full max-w-178 flex-col gap-6")
                    .children(
                      h.div
                        .class("flex flex-col items-center gap-1.5 text-center")
                        .children(
                          h.div
                            .class(
                              "hairline rounded-card mb-1 inline-grid size-9 place-items-center bg-surface-2/70 shadow-card",
                            )
                            .children(icon(h, Bot, "size-4 text-brand")),
                          h.h2
                            .class(
                              "text-[20px] leading-snug font-medium tracking-[-0.16px] text-foreground",
                            )
                            .children(tr.t("Agent.welcome")),
                          h.p
                            .class("text-[13px] text-ink-tertiary")
                            .children(tr.t("Agent.welcomeLine")),
                        ),
                      composerForm,
                      starterExamples,
                    )
                : renderTranscriptAndApprovals(),
            ),
          activeChatId !== null && h.div.class("pt-3").children(composerForm),
        ),
        listClassName: "md:w-64",
        list: h.div.class("flex flex-col gap-1.5 p-2.5").children(
          uiSidebarItem(h, {
            active: activeChatId === null,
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
            onSome: () =>
              h.div.class("flex flex-col gap-0.5").children(
                AsyncResult.isFailure(h.queries.history) &&
                  readFailureAlert(h, historyFailure, {
                    locale: h.props.locale,
                    onRetry: AgentMsg.ClickedRetryHistory(),
                    tr,
                    workspaceId: ws,
                  }),
                ...historyItems.map((c) => {
                  const title = c.title || tr.t("Agent.newChat");

                  if (model.renamingId === c.conversationId) {
                    return h.form
                      .key(`rename-${c.conversationId}`)
                      .on("submit", () => AgentMsg.SubmittedRename(), { preventDefault: true })
                      .class("flex items-center gap-1 px-1 py-0.5")
                      .children(
                        uiInput(h, {
                          ariaLabel: tr.t("Agent.menu.titleLabel"),
                          className: "h-7 flex-1 text-xs",
                          onUpdate: (value) => AgentMsg.ChangedRenameTitle({ value }),
                          value: model.renamingTitle,
                        }),
                        uiButton(h, {
                          ariaLabel: tr.t("Agent.menu.save"),
                          size: "icon-xs",
                          type: "submit",
                          variant: "brand",
                        }).children(icon(h, Check, "size-3")),
                        uiButton(h, {
                          ariaLabel: tr.t("Agent.menu.cancel"),
                          onPress: AgentMsg.CanceledRename(),
                          size: "icon-xs",
                          variant: "ghost",
                        }).children(icon(h, X, "size-3")),
                      );
                  }

                  return h.div
                    .key(c.conversationId)
                    .class("group/chat relative flex items-center")
                    .children(
                      h.div.class("min-w-0 flex-1").children(
                        uiSidebarItem(h, {
                          active: activeChatId === c.conversationId,
                          href: localizePath(`/${ws}/agent/${c.conversationId}`, h.props.locale),
                          ...(c.starred ? { icon: Star } : {}),
                          label: title,
                        }),
                      ),
                      h.div
                        .class(
                          "flex shrink-0 items-center gap-0.5 pl-1 opacity-0 transition-opacity duration-150 group-hover/chat:opacity-100 group-focus-within/chat:opacity-100",
                        )
                        .children(
                          uiButton(h, {
                            ariaLabel: tr.t("Agent.menu.star"),
                            className: "size-6",
                            onPress: AgentMsg.ClickedStar({
                              conversationId: c.conversationId,
                              starred: !c.starred,
                            }),
                            size: "icon-xs",
                            variant: "ghost",
                          }).children(
                            icon(
                              h,
                              Star,
                              c.starred ? "size-3 text-warning" : "size-3 text-ink-tertiary",
                            ),
                          ),
                          uiButton(h, {
                            ariaLabel: tr.t("Agent.menu.rename"),
                            className: "size-6",
                            onPress: AgentMsg.OpenedRename({
                              conversationId: c.conversationId,
                              currentTitle: title,
                            }),
                            size: "icon-xs",
                            variant: "ghost",
                          }).children(icon(h, Pencil, "size-3 text-ink-tertiary")),
                          uiButton(h, {
                            ariaLabel: tr.t("Agent.menu.delete"),
                            className: "size-6",
                            onPress: AgentMsg.OpenedDeleteConfirm({
                              conversationId: c.conversationId,
                            }),
                            size: "icon-xs",
                            variant: "ghost",
                          }).children(icon(h, Trash2, "size-3 text-ink-tertiary")),
                        ),
                    );
                }),
              ),
          }),
        ),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Agent.menu.cancel"),
        confirmLabel: tr.t("Agent.menu.deleteConfirm"),
        description: tr.t("Agent.menu.deleteLine"),
        destructive: true,
        key: "agent-delete-chat-confirm",
        onCancel: () => AgentMsg.ClosedDeleteConfirm(),
        onConfirm: () =>
          model.confirmDeleteId !== null
            ? AgentMsg.ClickedDeleteConfirm({ conversationId: model.confirmDeleteId })
            : AgentMsg.ClosedDeleteConfirm(),
        open: model.confirmDeleteId !== null,
        title: tr.t("Agent.menu.deleteTitle"),
      }),
    );
  },
});
