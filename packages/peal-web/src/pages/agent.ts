import { DateTime, Effect, Option, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import {
  ArrowUp,
  Check,
  Ellipsis,
  Maximize2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  SquarePen,
  Star,
  Trash2,
  X,
} from "lucide";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { deskId } from "peal-domain-agent/Desk.id";
import { SkillId } from "peal-domain-agent/Skill/Skill";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiIconMenu, uiSelect } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCopyButton,
  uiInput,
  uiLinkButton,
  uiSkeleton,
  uiStatusDot,
} from "peal-ui/effect/primitives";
import {
  uiAgentComposer,
  uiAgentComposerPill,
  uiAgentNewChat,
  uiAgentPersonMessage,
  uiAgentReply,
  uiAgentSuggestion,
  uiAgentSuggestions,
  uiAgentThread,
  uiAgentWidgetCard,
} from "peal-ui/effect/workspace/agent-page";
import { uiContextCompose, uiContextList } from "peal-ui/effect/workspace/rail";
import { uiSidebarItem } from "peal-ui/effect/workspace/sidebar";
import { emptyDraft, messageIdFor, refusedFrom, sendingFrom, sentFrom } from "#agent/drafts.ts";
import { ageOf, dayGroupsOf } from "#agent/history.ts";
import { parseMarkdown } from "#agent/markdown.ts";
import type { Block, Inline } from "#agent/markdown.ts";
import {
  offeredSkills,
  pickSkill,
  sentTextOf,
  slashSkillsOf,
  writtenTextOf,
} from "#agent/skill-picker.ts";
import { agentSuggestionsOf } from "#agent/suggestions.ts";
import { markdownOf, timelineOf } from "#agent/timeline.ts";
import { noTranscript, readTranscript, TranscriptSchema } from "#agent/transcript.ts";
import { AgentUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { AssistantQuotaIndicator } from "#assistant/quota-exhausted-dialog.ts";
import { selectTextOf, writeClipboard } from "#browser/clipboard-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { AgentNewChat, AgentNewChatMsg, narrowedBelowSidebarStream } from "#shell/context-lists.ts";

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

const PickedSkillSchema = Schema.Struct({
  name: Schema.String,
  skillId: Schema.String,
});

const AgentEvent = UiSchema.TaggedEnum({
  StartedChat: { chatId: Schema.String },
});

const AgentMsg = UiSchema.TaggedEnum({
  AllocatedConversation: { conversationId: Schema.String },
  AllocatedMessage: { conversationId: Schema.String, messageId: Schema.String },
  ApprovalSettled: {},
  ChangedPrompt: { value: Schema.String },
  ClickedApprove: { approvalId: Schema.String, digest: Schema.String },
  ClickedCopyMarkdown: { text: Schema.String },
  ClickedDecline: { approvalId: Schema.String },
  ClickedNewLocalChat: {},
  ClickedPickSkill: { name: Schema.String, skillId: Schema.String },
  ClickedRefreshTranscript: {},
  ClickedRemoveSkill: { skillId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedSelectLocalChat: { chatId: Schema.NullOr(Schema.String) },
  ClosedChatSwitcher: {},
  CopiedMarkdown: {},
  CopyMarkdownFailed: {},
  Failed: { failure: AgentCommandError, step: AgentStep },
  HeardNewChat: {},
  OpenedChatSwitcher: {},
  Sent: { chatId: Schema.String },
  Started: { conversationId: Schema.String },
  Submitted: {},
  TranscriptFailed: {},
  TranscriptLoaded: { nowEpochMs: Schema.Finite, transcript: TranscriptSchema },
});

const copyMarkdownCmd = Command.make(
  "Agent/CopyMarkdown",
  { args: Schema.Struct({ text: Schema.String }) },
  ({ text }) =>
    writeClipboard(text).pipe(
      Effect.map((copied) => (copied ? AgentMsg.CopiedMarkdown() : AgentMsg.CopyMarkdownFailed())),
    ),
);

/** Selects the transcript's text, to copy it by hand. */
const selectTranscriptCmd = Command.make(
  "Agent/SelectTranscript",
  { args: Schema.Struct({ id: Schema.String }) },
  ({ id }) => selectTextOf(id),
);

const transcriptIdOf = (props: {
  readonly compact?: boolean | undefined;
  readonly workspaceId: string;
}) => `agent-transcript-${props.compact === true ? "panel" : "page"}-${props.workspaceId}`;

const renderInlines = <Msg>(
  h: Html.H<Msg>,
  inlines: readonly Inline[],
  locale: "en" | "fr",
  keyPrefix: string,
): readonly View.Input<Msg, never>[] =>
  inlines.map((node, index) => {
    const key = `${keyPrefix}-${String(index)}`;

    switch (node._tag) {
      case "text":
        return h.span.key(key).children(node.text);
      case "break":
        return h.br.key(key);
      case "code":
        return h.code
          .key(key)
          .class("rounded bg-surface-2 px-1 py-0.5 font-mono text-[12px] text-code-foreground")
          .children(node.text);
      case "strong":
        return h.strong
          .key(key)
          .class("font-semibold")
          .children(...renderInlines(h, node.children, locale, key));
      case "em":
        return h.em
          .key(key)
          .class("italic")
          .children(...renderInlines(h, node.children, locale, key));
      case "link":
        return h.a
          .key(key)
          .attr("href", localizePath(node.href, locale))
          .class("font-medium text-brand underline underline-offset-2")
          .children(...renderInlines(h, node.children, locale, key));
    }
  });

/**
 * The agent's text: on the page, `regular` on a detail page's `25.5px` body
 * line (DESIGN.md, Agent); in the ⌘J panel, `small`.
 */
const replyTextClass = (compact: boolean) =>
  compact
    ? "text-ui leading-relaxed text-foreground"
    : "text-regular leading-[25.5px] text-foreground";

const renderMarkdownBlocks = <Msg>(
  h: Html.H<Msg>,
  source: string,
  locale: "en" | "fr",
  compact: boolean,
): readonly View.Input<Msg, never>[] => {
  const blocks: readonly Block[] = parseMarkdown(source);
  const textClass = replyTextClass(compact);

  return blocks.map((block, index) => {
    const key = `md-${String(index)}`;

    if (block._tag === "paragraph") {
      return h.p
        .key(key)
        .class(textClass)
        .children(...renderInlines(h, block.children, locale, key));
    }

    const listTag = block.ordered ? h.ol : h.ul;

    return listTag
      .key(key)
      .class(
        `flex flex-col gap-1 pl-5 ${block.ordered ? "list-decimal" : "list-disc"} ${textClass}`,
      )
      .children(
        ...block.items.map((item, itemIdx) =>
          h.li
            .key(`${key}-li-${String(itemIdx)}`)
            .children(...renderInlines(h, item, locale, `${key}-li-${String(itemIdx)}`)),
        ),
      );
  });
};

const localTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

const formatRelativeAge = (
  then: DateTime.Utc,
  now: DateTime.Utc,
  locale: "en" | "fr",
  justNowLabel: string,
): string => {
  const age = ageOf(then, now);

  if (age.unit === "now") {
    return justNowLabel;
  }

  return new Intl.RelativeTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    numeric: "auto",
    style: "narrow",
  }).format(age.value, age.unit);
};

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
  events: AgentEvent,
  message: AgentMsg,
  model: Schema.Struct({
    approvingId: Schema.NullOr(Schema.String),
    /** The compact panel's chat switcher select list is open. */
    chatSwitcherOpen: Schema.Boolean,
    copiedMarkdown: Schema.Boolean,
    failure: Schema.NullOr(
      Schema.Struct({
        error: AgentCommandError,
        step: AgentStep,
      }),
    ),
    localChatId: Schema.NullOr(Schema.String),
    nowEpochMs: Schema.Finite,
    pendingApprovalDigest: Schema.NullOr(Schema.String),
    pendingApprovalId: Schema.NullOr(Schema.String),
    pendingConversationId: Schema.NullOr(Schema.String),
    pendingMessageId: Schema.NullOr(Schema.String),
    pendingSkills: Schema.Array(PickedSkillSchema),
    pendingText: Schema.NullOr(Schema.String),
    pickedSkills: Schema.Array(PickedSkillSchema),
    prompt: Schema.String,
    retryMessageId: Schema.NullOr(Schema.String),
    retryText: Schema.NullOr(Schema.String),
    sending: Schema.Boolean,
    transcript: TranscriptSchema,
    /** The chat the transcript was read for: its log announces only what comes after. */
    transcriptChatId: Schema.NullOr(Schema.String),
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
    personalSkills: {
      args: ({ props }) => ({
        key: deskId(WorkspaceId.make(props.workspaceId), UserId.make(props.userId)),
      }),
      query: AgentUI.PersonalSkills,
    },
    workspaceSkills: {
      args: ({ props }) => ({
        key: WorkspaceId.make(props.workspaceId),
      }),
      query: AgentUI.WorkspaceSkills,
    },
  },
  reads: {
    // "New chat" in the chat list, which is in the contextual sidebar.
    newChat: { onChange: () => AgentMsg.HeardNewChat(), optional: true, owner: AgentNewChat },
  },
  restore: (model) => ({ ...model, chatSwitcherOpen: false }),
}).make({
  init: ($) => ({
    approvingId: null,
    chatSwitcherOpen: false,
    copiedMarkdown: false,
    failure: null,
    localChatId: $.props.chatId,
    nowEpochMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
    pendingApprovalDigest: null,
    pendingApprovalId: null,
    pendingConversationId: null,
    pendingMessageId: null,
    pendingSkills: [],
    pendingText: null,
    pickedSkills: [],
    prompt: "",
    retryMessageId: null,
    retryText: null,
    sending: false,
    transcript: noTranscript,
    transcriptChatId: null,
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
      const skills = $.model.pendingSkills;
      const text = $.model.pendingText ?? sentTextOf($.model.prompt, skills);

      if (text === "") {
        return $.evolve({ sending: false });
      }

      const resolvedMessageId = messageIdFor(
        {
          ...emptyDraft,
          retry:
            $.model.retryMessageId !== null && $.model.retryText !== null
              ? { messageId: $.model.retryMessageId, text: $.model.retryText }
              : null,
          skills,
          text,
        },
        text,
        () => messageId,
      );

      return $.evolve({
        pendingConversationId: conversationId,
        pendingMessageId: resolvedMessageId,
      }).run(
        AgentUI.SendMessage.make({
          input: {
            conversationId: ConversationId.make(conversationId),
            files: [],
            messageId: MessageId.make(resolvedMessageId),
            skillIds: skills.map((s) => SkillId.make(s.skillId)),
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
    ChangedPrompt: ($, { value }) => $.evolve({ failure: null, prompt: value }),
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
    ClickedCopyMarkdown: ($, { text }) => $.run(copyMarkdownCmd.make({ text })),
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
    ClickedNewLocalChat: ($) =>
      $.evolve({
        copiedMarkdown: false,
        failure: null,
        localChatId: null,
        pickedSkills: [],
        transcript: noTranscript,
        transcriptError: false,
      }),
    ClickedPickSkill: ($, { name, skillId }) => {
      const nextSkills = pickSkill($.model.pickedSkills, { name, skillId });
      const nextPrompt = $.model.prompt.startsWith("/") ? "" : $.model.prompt;

      return $.evolve({ pickedSkills: [...nextSkills], prompt: nextPrompt });
    },
    ClickedRemoveSkill: ($, { skillId }) =>
      $.evolve({
        pickedSkills: $.model.pickedSkills.filter((s) => s.skillId !== skillId),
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
    ClickedSelectLocalChat: ($, { chatId }) =>
      chatId === null
        ? $.evolve({
            chatSwitcherOpen: false,
            failure: null,
            localChatId: null,
            transcript: noTranscript,
            transcriptError: false,
          })
        : $.evolve({
            chatSwitcherOpen: false,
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
    ClosedChatSwitcher: ($) => $.evolve({ chatSwitcherOpen: false }),
    CopiedMarkdown: ($) =>
      $.evolve({ copiedMarkdown: true }).run(
        ShowToastCommand.make({
          id: "agent-copy-markdown",
          title: createTranslator($.props.locale).t("Agent.menu.copiedMarkdown"),
          type: "success",
        }).pipe(Command.asNoop),
      ),
    // Never "Copied" when it wasn't: say so, and select the transcript so the
    // person can copy it by hand.
    CopyMarkdownFailed: ($) =>
      $.evolve({ copiedMarkdown: false }).run(
        ShowToastCommand.make({
          id: "agent-copy-markdown",
          title: createTranslator($.props.locale).t("Agent.menu.copyMarkdownFailed"),
          type: "error",
        }).pipe(Command.asNoop),
        selectTranscriptCmd.make({ id: transcriptIdOf($.props) }).pipe(Command.asNoop),
      ),
    Failed: ($, { failure, step }) => {
      if (step === "send" && $.model.pendingMessageId !== null && $.model.pendingText !== null) {
        const refusal =
          failure._tag === "Unknown" || failure._tag === "TimedOut"
            ? ({ _tag: "Unknown", commandId: $.model.pendingMessageId } as const)
            : ({ _tag: "Refused", key: "generic" } as const);
        const nextDraft = refusedFrom(
          {
            ...emptyDraft,
            sending: $.model.sending,
            skills: $.model.pickedSkills,
            text: $.model.prompt,
          },
          { skills: $.model.pendingSkills, text: $.model.pendingText },
          refusal,
          $.model.pendingMessageId,
        );

        return $.evolve({
          approvingId: null,
          failure: { error: failure, step },
          pickedSkills: [...nextDraft.skills],
          prompt: nextDraft.text,
          retryMessageId: nextDraft.retry?.messageId ?? null,
          retryText: nextDraft.retry?.text ?? null,
          sending: nextDraft.sending,
        });
      }

      return $.evolve({ approvingId: null, failure: { error: failure, step }, sending: false });
    },
    // "New chat" in the chat list (the contextual sidebar's, the drawer's)
    // starts over: the draft goes with the chat it was written in, unless a
    // message is on its way. The ⌘J panel keeps its own.
    HeardNewChat: ($) =>
      $.props.compact === true || $.model.sending
        ? $.model
        : $.evolve({
            copiedMarkdown: false,
            failure: null,
            pickedSkills: [],
            prompt: "",
            retryMessageId: null,
            retryText: null,
          }),
    OpenedChatSwitcher: ($) => $.evolve({ chatSwitcherOpen: true }),
    Sent: ($, { chatId }) => {
      const nextDraft = sentFrom({
        ...emptyDraft,
        sending: $.model.sending,
        skills: $.model.pickedSkills,
        text: $.model.prompt,
      });
      const base = $.evolve({
        copiedMarkdown: false,
        failure: null,
        localChatId: $.props.compact === true ? chatId : $.model.localChatId,
        pendingConversationId: null,
        pendingMessageId: null,
        pendingSkills: [],
        pendingText: null,
        pickedSkills: [...nextDraft.skills],
        prompt: nextDraft.text,
        retryMessageId: null,
        retryText: null,
        sending: nextDraft.sending,
      });

      const refreshCmd = loadTranscriptCmd.make({
        conversationId: chatId,
        workspaceId: $.props.workspaceId,
      });

      return $.props.compact === true
        ? base.emit(AgentEvent.StartedChat({ chatId })).run(refreshCmd)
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
      const skills = $.model.pickedSkills;
      const text = sentTextOf($.model.prompt, skills);
      const chatId = activeChatIdOf($.props, $.model);

      if (text === "" || $.model.sending) {
        return $.model;
      }

      const nextDraft = sendingFrom({
        ...emptyDraft,
        sending: $.model.sending,
        skills,
        text: $.model.prompt,
      });

      if (chatId === null) {
        return $.evolve({
          failure: null,
          pendingSkills: [...skills],
          pendingText: text,
          pickedSkills: [...nextDraft.skills],
          prompt: nextDraft.text,
          sending: nextDraft.sending,
        }).run(
          AllocateIdCommand.make({ prefix: "conv" }).pipe(
            Command.map((conversationId) => AgentMsg.AllocatedConversation({ conversationId })),
          ),
        );
      }

      return $.evolve({
        failure: null,
        pendingConversationId: chatId,
        pendingSkills: [...skills],
        pendingText: text,
        pickedSkills: [...nextDraft.skills],
        prompt: nextDraft.text,
        sending: nextDraft.sending,
      }).run(
        AllocateIdCommand.make({ prefix: "msg" }).pipe(
          Command.map((messageId) =>
            AgentMsg.AllocatedMessage({ conversationId: chatId, messageId }),
          ),
        ),
      );
    },
    TranscriptFailed: ($) => $.evolve({ transcriptError: true }),
    TranscriptLoaded: ($, { nowEpochMs, transcript }) =>
      $.evolve({
        nowEpochMs,
        transcript,
        transcriptChatId: activeChatIdOf($.props, $.model),
        transcriptError: false,
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const isCompact = h.props.compact === true;
    const activeChatId = activeChatIdOf(h.props, model);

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

    const transcriptReady = activeChatId !== null && model.transcriptChatId === activeChatId;

    const timeline =
      activeChatId !== null
        ? timelineOf(details, model.transcript, DateTime.makeUnsafe(model.nowEpochMs))
        : null;

    const allSkills = [
      ...Option.match(AsyncResult.value(h.queries.personalSkills), {
        onNone: () => [],
        onSome: (snapshot) =>
          Option.match(snapshot.state, {
            onNone: () => [],
            onSome: (s) => s.skills,
          }),
      }),
      ...Option.match(AsyncResult.value(h.queries.workspaceSkills), {
        onNone: () => [],
        onSome: (snapshot) =>
          Option.match(snapshot.state, {
            onNone: () => [],
            onSome: (s) => s.skills,
          }),
      }),
    ];
    const availableSkills = offeredSkills(allSkills, model.pickedSkills);
    const slashQuery = model.prompt.startsWith("/") ? model.prompt.slice(1) : null;
    const slashMenuSkills = slashQuery === null ? null : slashSkillsOf(slashQuery, availableSkills);
    const canSubmit = sentTextOf(model.prompt, model.pickedSkills) !== "";

    const pickedSkillChips =
      model.pickedSkills.length > 0 &&
      h.div
        .attrs({ "aria-label": tr.t("Agent.add.skills"), role: "group" })
        .class("flex flex-wrap items-center gap-1")
        .children(
          ...model.pickedSkills.map((skill) =>
            h.span
              .key(skill.skillId)
              .class(
                "hairline inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xs text-foreground",
              )
              .children(
                icon(h, Sparkles, "size-3 text-brand"),
                skill.name,
                uiButton(h, {
                  ariaLabel: tr.t("Agent.add.remove", { name: skill.name }),
                  className: "size-4 p-0",
                  onPress: AgentMsg.ClickedRemoveSkill({ skillId: skill.skillId }),
                  size: "icon-xs",
                  variant: "ghost",
                }).children(icon(h, X, "size-2.5")),
              ),
          ),
        );

    // On the page the skills menu opens over the content, 6px above the
    // composer card, so the card doesn't move (DESIGN.md, Agent).
    const slashMenu =
      slashMenuSkills !== null &&
      h.div
        .class(
          isCompact
            ? "hairline rounded-card flex max-h-44 flex-col gap-0.5 overflow-y-auto bg-popover p-1 shadow-card"
            : "hairline rounded-card absolute inset-x-0 bottom-full z-10 mb-1.5 flex max-h-44 flex-col gap-0.5 overflow-y-auto bg-popover p-1 shadow-card",
        )
        .children(
          ...slashMenuSkills.map((skill) =>
            uiButton(h, {
              className: "justify-start gap-2 text-xs",
              onPress: AgentMsg.ClickedPickSkill({
                name: skill.name,
                skillId: skill.skillId,
              }),
              size: "xs",
              variant: "ghost",
            })
              .key(skill.skillId)
              .children(icon(h, Sparkles, "size-3 text-brand"), skill.name),
          ),
          uiLinkButton(h, {
            className: "justify-start text-xs text-ink-tertiary",
            href: localizePath(`/${ws}/settings/agent`, h.props.locale),
            size: "xs",
            variant: "ghost",
          }).children(tr.t("Agent.add.createSkill")),
        );

    // The ⌘J panel keeps its one-line composer; the page draws the composer
    // card (DESIGN.md, Agent), its picked skills as pills in its toolbar.
    const composerForm = isCompact
      ? h.div.class("flex w-full flex-col gap-1.5").children(
          pickedSkillChips,
          slashMenu,
          h.form
            .on("submit", () => AgentMsg.Submitted(), { preventDefault: true })
            .class(
              "hairline rounded-card flex w-full items-center gap-2 bg-surface-2/60 p-1.5 pl-3 shadow-card transition-colors duration-150 focus-within:border-brand-focus",
            )
            .children(
              uiInput(h, {
                ariaLabel: tr.t("Agent.composerLabel"),
                className: "h-8 flex-1 text-ui",
                onUpdate: (value) => AgentMsg.ChangedPrompt({ value }),
                placeholder: tr.t("Agent.panelPlaceholder"),
                type: "text",
                value: model.prompt,
                variant: "plain",
              }),
              uiButton(h, {
                ariaLabel: tr.t("Agent.send"),
                className: "shrink-0",
                corners: "round",
                disabled: model.sending || !canSubmit,
                size: "icon-xs",
                type: "submit",
                variant: "brand",
              }).children(icon(h, ArrowUp, "size-3.5")),
            ),
        )
      : h.div.class("relative w-full").children(
          slashMenu,
          uiAgentComposer(h, {
            busy: model.sending,
            canSend: canSubmit,
            id: `agent-composer-${ws}`,
            label: tr.t("Agent.composerLabel"),
            onSubmit: AgentMsg.Submitted(),
            onUpdate: (value) => AgentMsg.ChangedPrompt({ value }),
            placeholder: tr.t("Agent.placeholder"),
            sendLabel: tr.t("Agent.send"),
            tools: [
              ...(model.pickedSkills.length > 0
                ? [
                    h.span
                      .attrs({ "aria-label": tr.t("Agent.add.skills"), role: "group" })
                      .class("flex min-w-0 flex-wrap items-center gap-1")
                      .children(
                        ...model.pickedSkills.map((skill) =>
                          uiAgentComposerPill(h, {
                            icon: Sparkles,
                            label: skill.name,
                            onRemove: AgentMsg.ClickedRemoveSkill({ skillId: skill.skillId }),
                            removeLabel: tr.t("Agent.add.removeSkill", { name: skill.name }),
                          }).key(skill.skillId),
                        ),
                      ),
                  ]
                : []),
              AssistantQuotaIndicator(h, {
                key: `agent-ai-quota-${ws}`,
                props: {
                  locale: h.props.locale,
                  meter: "assistantRequests",
                  workspaceId: ws,
                },
              }),
            ],
            value: model.prompt,
          }),
        );

    const chatMarkdown =
      timeline !== null
        ? markdownOf(timeline.entries, {
            agent: tr.t("WorkspaceShell.pages.agent"),
            person: tr.t("Agent.you"),
            title: activeTitle ?? tr.t("Agent.newChat"),
          })
        : null;

    const renderTranscriptAndApprovals = () =>
      h.div
        .class(isCompact ? "flex w-full flex-col gap-3" : "flex w-full min-w-0 flex-col gap-4")
        .children(
          h.div.class("hairline-b flex items-center justify-between gap-2 pb-2.5").children(
            h.div.class("flex min-w-0 items-center gap-2").children(
              uiStatusDot(h, timeline?.working === true ? "brand" : "success", {
                className: "size-1.5",
              }),
              h.h2
                .class("truncate text-ui font-medium text-foreground")
                .children(activeTitle ?? tr.t("Agent.newChat")),
            ),
            h.div.class("flex shrink-0 items-center gap-1").children(
              chatMarkdown !== null &&
                timeline !== null &&
                timeline.entries.length > 0 &&
                uiCopyButton(h, {
                  copied: model.copiedMarkdown,
                  copiedLabel: tr.t("Agent.menu.copiedMarkdown"),
                  label: tr.t("Agent.menu.copyMarkdown"),
                  onCopy: AgentMsg.ClickedCopyMarkdown({ text: chatMarkdown }),
                }),
              uiButton(h, {
                ariaLabel: tr.t("ChannelsPage.retry"),
                onPress: AgentMsg.ClickedRefreshTranscript(),
                size: "icon-xs",
                variant: "ghost",
              }).children(icon(h, RefreshCw, "size-3.5")),
            ),
          ),
          model.transcriptError &&
            uiAlert(h, { description: tr.t("Agent.transcriptUnread"), variant: "destructive" }),
          // Conversation transcript messages: the person's in bubbles at the
          // end of the line, the agent's as plain text (DESIGN.md, Agent).
          timeline !== null &&
            h.div
              // A log, so what the chat adds is read out; it takes the role
              // once the chat's transcript is read, so opening a chat doesn't
              // read out its history.
              .key(transcriptReady ? `agent-log-${activeChatId ?? ""}` : "agent-log-loading")
              .attrs({
                "data-slot": "agent-transcript",
                id: transcriptIdOf(h.props),
                ...(transcriptReady ? { "aria-live": "polite", role: "log" } : {}),
              })
              .class(isCompact ? "flex flex-col gap-3" : "flex flex-col gap-4")
              .children(
                ...timeline.entries.map((entry) => {
                  const time = formatEntryTime(entry.at, h.props.locale);

                  if (entry._tag === "agent") {
                    return uiAgentReply(
                      h,
                      {
                        meta: [
                          h.span.class("font-medium").children(tr.t("WorkspaceShell.pages.agent")),
                          h.span.children(time),
                        ],
                      },
                      ...renderMarkdownBlocks(h, entry.text, h.props.locale, isCompact),
                    ).key(entry.key);
                  }

                  const shownPersonText = writtenTextOf({ skills: entry.skills, text: entry.text });

                  return uiAgentPersonMessage(
                    h,
                    { meta: `${tr.t("Agent.you")} · ${time}` },
                    shownPersonText !== "" &&
                      h.p
                        .class(`whitespace-pre-wrap wrap-break-word ${replyTextClass(isCompact)}`)
                        .children(shownPersonText),
                    entry.skills.length > 0 &&
                      h.div
                        .class("flex flex-wrap gap-1")
                        .children(
                          ...entry.skills.map((skill) =>
                            uiBadge(h, skill.name, "outline").key(skill.skillId),
                          ),
                        ),
                  ).key(entry.key);
                }),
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

                  return uiAgentWidgetCard(
                    h,
                    h.div
                      .class("flex flex-wrap items-center justify-between gap-2")
                      .children(
                        h.span
                          .class("text-ui font-medium text-foreground")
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
                        .class("whitespace-pre-wrap text-ui-xs leading-copy text-ink-muted")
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
                  ).key(approval.approvalId);
                }),
              ),
        );

    // Suggestions fill the composer; they never send (DESIGN.md, Agent).
    const starterExamples = uiAgentSuggestions(
      h,
      { label: tr.t("Agent.examples.title") },
      ...agentSuggestionsOf(tr).map((suggestion) =>
        uiAgentSuggestion(h, {
          description: suggestion.description,
          icon: suggestion.icon,
          onPress: AgentMsg.ChangedPrompt({ value: suggestion.prompt }),
          title: suggestion.title,
        }).key(suggestion.key),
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
                  uiSelect(h, {
                    ariaLabel: tr.t("Agent.menu.switch"),
                    className: "max-w-48",
                    items: [
                      { label: tr.t("Agent.newChat"), value: "" },
                      ...historyItems.map((c) => ({
                        label: c.title || tr.t("Agent.newChat"),
                        value: c.conversationId,
                      })),
                    ],
                    key: "agent-compact-chat-switch",
                    onChange: (value) =>
                      AgentMsg.ClickedSelectLocalChat({
                        chatId: value === "" ? null : value,
                      }),
                    onClose: () => AgentMsg.ClosedChatSwitcher(),
                    onOpen: () => AgentMsg.OpenedChatSwitcher(),
                    open: model.chatSwitcherOpen,
                    size: "xs",
                    text: "mini",
                    value: activeChatId ?? "",
                    width: "fit",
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

    const failureAlert =
      model.failure !== null &&
      commandFailureAlert(h, model.failure.error, {
        locale: h.props.locale,
        onRetry: (commandId) => AgentMsg.ClickedRetryCommand({ commandId }),
        tr,
        workspaceId: ws,
      });

    // The chat list is `AgentChatList`'s, in the contextual sidebar
    // (DESIGN.md, Agent): the panel holds the chat or the new chat.
    return h.div
      .attr("data-slot", "agent-detail")
      .class("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto")
      .children(
        activeChatId === null
          ? uiAgentNewChat(h, {
              alert: failureAlert,
              composer: composerForm,
              description: tr.t("Agent.welcomeLine"),
              suggestions: starterExamples,
              title: tr.t("Agent.welcome"),
            })
          : uiAgentThread(
              h,
              { alert: failureAlert, composer: composerForm },
              renderTranscriptAndApprovals(),
            ),
      );
  },
});

const AgentChatRowLink = Html.ref("AgentChatRowLink", "a");
const AgentChatMenuButton = Html.ref("AgentChatMenuButton", "button");
const AgentNewChatButton = Html.ref("AgentNewChatButton", "button");

const AgentChatRowAction = Schema.Literals(["delete", "rename", "star"]);

const AgentChatListMsg = UiSchema.TaggedEnum({
  CanceledRename: {},
  ChangedRenameTitle: { value: Schema.String },
  ChoseRowAction: {
    action: AgentChatRowAction,
    conversationId: Schema.String,
    currentTitle: Schema.String,
    starred: Schema.Boolean,
  },
  ClickedDeleteConfirm: { conversationId: Schema.String },
  ClickedNewChat: {},
  ClickedRetryHistory: {},
  ClosedDeleteConfirm: {},
  ClosedNewChatTooltip: {},
  ClosedRowMenu: {},
  ClosedRowTooltip: {},
  ClosedSidebarOverlays: {},
  ConversationDeleted: {
    conversationId: Schema.String,
    focusAfter: Schema.NullOr(Schema.String),
  },
  ConversationUpdated: {},
  Failed: { failure: AgentCommandError, step: AgentStep },
  FollowedRow: {},
  OpenedNewChatTooltip: {},
  OpenedRowMenu: { conversationId: Schema.String },
  OpenedRowTooltip: { conversationId: Schema.String },
  SubmittedRename: {},
});

/** A chat or "New chat" was chosen: the drawer that holds the list closes. */
export const AgentChatListEvents = UiSchema.TaggedEnum({ Followed: {} });

const agentHomeRoute = (props: { readonly locale: "en" | "fr"; readonly workspaceId: string }) =>
  Router.push(
    AppRoute,
    localizedRouteOf(
      AppRoute.WorkspaceAgent({ params: { workspaceId: props.workspaceId } }),
      props.locale,
    ),
  ).pipe(Command.asNoop);

const focusChatAfterDelete = (orderedIds: readonly string[], deletedId: string): string | null => {
  const index = orderedIds.indexOf(deletedId);

  if (index === -1) {
    return orderedIds[0] ?? null;
  }

  return orderedIds[index + 1] ?? orderedIds[index - 1] ?? null;
};

/**
 * The agent's chat list in the contextual sidebar (`surface: "sidebar"`) or
 * the drawer (`"drawer"`), DESIGN.md, Agent: "New chat" (the header's compose
 * button in the sidebar, the first row in the drawer), then the chats by day,
 * each a full-width sidebar row with its age and a compact `⋯` menu for
 * Favourite, Rename, and Delete.
 * The `menu` slot is the context's ⋯ menu, which the sidebar's header holds.
 * "New chat" goes to the new chat and tells `AgentNewChat`, so the page
 * starts over with an empty composer.
 */
export const AgentChatList = Html.component({
  events: AgentChatListEvents,
  message: AgentChatListMsg,
  model: Schema.Struct({
    confirmDeleteId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(Schema.Struct({ error: AgentCommandError, step: AgentStep })),
    /** The row whose `⋯` menu opened the delete confirm, so Cancel returns focus there. */
    lastDeleteChatId: Schema.NullOr(Schema.String),
    /** The row whose `⋯` menu is open. */
    menuChatId: Schema.NullOr(Schema.String),
    newChatTooltipOpen: Schema.Boolean,
    nowEpochMs: Schema.Finite,
    renamingId: Schema.NullOr(Schema.String),
    renamingTitle: Schema.String,
    /** The row whose `⋯` tooltip is open. */
    tooltipChatId: Schema.NullOr(Schema.String),
  }),
  name: "AgentChatList",
  props: Schema.Struct({
    chatId: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    /** Whether the contextual sidebar (`surface === "sidebar"`) is collapsed. */
    sidebarCollapsed: Schema.optionalKey(Schema.Boolean),
    surface: Schema.Literals(["drawer", "sidebar"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    history: {
      args: ({ props }) => ({
        key: deskId(WorkspaceId.make(props.workspaceId), UserId.make(props.userId)),
      }),
      query: AgentUI.History,
    },
  },
  restore: (model) => ({
    ...model,
    confirmDeleteId: null,
    lastDeleteChatId: null,
    menuChatId: null,
    newChatTooltipOpen: false,
    renamingId: null,
    renamingTitle: "",
    tooltipChatId: null,
  }),
  slots: ["menu"],
}).make({
  init: () => ({
    confirmDeleteId: null,
    failure: null,
    lastDeleteChatId: null,
    menuChatId: null,
    newChatTooltipOpen: false,
    nowEpochMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
    renamingId: null,
    renamingTitle: "",
    tooltipChatId: null,
  }),
  subscriptions: ({ model, props }) => {
    const hasOpenOverlay =
      props.surface === "sidebar" && (model.confirmDeleteId !== null || model.menuChatId !== null);

    return [
      hasOpenOverlay &&
        Subscription.make("agent-sidebar-narrowed", "open", () =>
          narrowedBelowSidebarStream.pipe(Stream.as(AgentChatListMsg.ClosedSidebarOverlays())),
        ),
      hasOpenOverlay &&
        props.sidebarCollapsed === true &&
        Subscription.make("agent-sidebar-collapsed", "collapsed", () =>
          Stream.succeed(AgentChatListMsg.ClosedSidebarOverlays()),
        ),
    ];
  },
  update: {
    CanceledRename: ($) => $.evolve({ renamingId: null, renamingTitle: "" }),
    ChangedRenameTitle: ($, { value }) => $.evolve({ renamingTitle: value }),
    ChoseRowAction: ($, { action, conversationId, currentTitle, starred }) => {
      const closed = { menuChatId: null, tooltipChatId: null };

      switch (action) {
        case "delete": {
          return $.evolve({
            ...closed,
            confirmDeleteId: conversationId,
            lastDeleteChatId: conversationId,
          });
        }

        case "rename": {
          return $.evolve({
            ...closed,
            renamingId: conversationId,
            renamingTitle: currentTitle,
          });
        }

        case "star": {
          return $.evolve({ ...closed, failure: null }).run(
            AgentUI.StarConversation.make({
              input: { conversationId: ConversationId.make(conversationId), starred: !starred },
            }).pipe(
              Command.match({
                onFailure: (failure) => AgentChatListMsg.Failed({ failure, step: "star" }),
                onSuccess: () => AgentChatListMsg.ConversationUpdated(),
              }),
            ),
          );
        }
      }
    },
    ClickedDeleteConfirm: ($, { conversationId }) => {
      const historyItems = Option.match(AsyncResult.value($.queries.history), {
        onNone: () => [],
        onSome: (snapshot) =>
          Option.match(snapshot.state, {
            onNone: () => [],
            onSome: (s) => s.listed,
          }),
      });
      const orderedIds = dayGroupsOf(
        historyItems,
        DateTime.makeUnsafe($.model.nowEpochMs),
        localTimeZone(),
      ).flatMap((group) => group.chats.map((chat) => chat.conversationId));
      const focusAfter = focusChatAfterDelete(orderedIds, conversationId);

      return $.evolve({ confirmDeleteId: null, failure: null }).run(
        AgentUI.DeleteConversation.make({
          input: { conversationId: ConversationId.make(conversationId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentChatListMsg.Failed({ failure, step: "delete" }),
            onSuccess: () => AgentChatListMsg.ConversationDeleted({ conversationId, focusAfter }),
          }),
        ),
      );
    },
    ClickedNewChat: ($) => {
      const told =
        $.props.surface === "drawer"
          ? $.send(AgentNewChat, AgentNewChatMsg.Requested()).emit(AgentChatListEvents.Followed())
          : $.send(AgentNewChat, AgentNewChatMsg.Requested());

      return $.props.chatId === null ? told : told.run(agentHomeRoute($.props));
    },
    ClickedRetryHistory: ($) =>
      $.run(
        retryAgentHistoryCmd
          .make({ userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      ),
    ClosedDeleteConfirm: ($) => $.evolve({ confirmDeleteId: null }),
    ClosedNewChatTooltip: ($) => $.evolve({ newChatTooltipOpen: false }),
    ClosedRowMenu: ($) => $.evolve({ menuChatId: null }),
    ClosedRowTooltip: ($) => $.evolve({ tooltipChatId: null }),
    ClosedSidebarOverlays: ($) =>
      $.evolve({
        confirmDeleteId: null,
        lastDeleteChatId: null,
        menuChatId: null,
        newChatTooltipOpen: false,
        tooltipChatId: null,
      }),
    // Deleting the open chat starts over on the new chat (clearing any unsent
    // draft in AgentPage, and closing the drawer when on narrow viewports);
    // otherwise focus moves to the next remaining chat row, previous row, or
    // New chat when the list is empty.
    ConversationDeleted: ($, { conversationId, focusAfter }) => {
      const deletingCurrent = $.props.chatId === conversationId;
      const closingDrawer = deletingCurrent && $.props.surface === "drawer";
      const base = $.evolve({ confirmDeleteId: null, failure: null, lastDeleteChatId: null });
      const withReset = deletingCurrent
        ? base.send(AgentNewChat, AgentNewChatMsg.Requested())
        : base;
      const withEvent = closingDrawer ? withReset.emit(AgentChatListEvents.Followed()) : withReset;
      const focusCmd =
        focusAfter !== null
          ? HtmlCommand.focus(AgentChatRowLink.at(focusAfter), (found) => found).pipe(
              Command.asNoop,
            )
          : HtmlCommand.focus(AgentNewChatButton, (found) => found).pipe(Command.asNoop);

      if (deletingCurrent && closingDrawer) {
        return withEvent.run(agentHomeRoute($.props));
      }

      if (deletingCurrent) {
        return withEvent.run(agentHomeRoute($.props), focusCmd);
      }

      return withEvent.run(focusCmd);
    },
    ConversationUpdated: ($) => $.evolve({ failure: null, renamingId: null, renamingTitle: "" }),
    Failed: ($, { failure, step }) => $.evolve({ failure: { error: failure, step } }),
    FollowedRow: ($) => $.emit(AgentChatListEvents.Followed()),
    OpenedNewChatTooltip: ($) => $.evolve({ newChatTooltipOpen: true }),
    OpenedRowMenu: ($, { conversationId }) =>
      $.evolve({ menuChatId: conversationId, tooltipChatId: null }),
    OpenedRowTooltip: ($, { conversationId }) => $.evolve({ tooltipChatId: conversationId }),
    SubmittedRename: ($) => {
      const conversationId = $.model.renamingId;
      const title = $.model.renamingTitle.replace(/[\r\n]+/gu, " ").trim();

      if (conversationId === null || title === "") {
        return $.evolve({ renamingId: null, renamingTitle: "" });
      }

      return $.evolve({ failure: null }).run(
        AgentUI.RenameConversation.make({
          input: { conversationId: ConversationId.make(conversationId), title },
        }).pipe(
          Command.match({
            onFailure: (failure) => AgentChatListMsg.Failed({ failure, step: "rename" }),
            onSuccess: () => AgentChatListMsg.ConversationUpdated(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const isSidebar = h.props.surface === "sidebar";
    const sidebarHidden = isSidebar && h.props.sidebarCollapsed === true;
    const activeChatId = h.props.chatId;
    const historyFailure = readFailureOf(h.queries.history);
    const newChatLabel = tr.t("Agent.newChat");
    const deleteConfirmId = h.id("agent-delete-chat-confirm");
    const historyItems = Option.match(AsyncResult.value(h.queries.history), {
      onNone: () => [],
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => [],
          onSome: (s) => s.listed,
        }),
    });
    // In the drawer a chosen chat closes it; in the sidebar it stays.
    const follow = isSidebar ? {} : { onPress: AgentChatListMsg.FollowedRow() };

    const chats = Option.match(AsyncResult.value(h.queries.history), {
      onNone: () =>
        AsyncResult.isFailure(h.queries.history)
          ? readFailureAlert(h, historyFailure, {
              locale: h.props.locale,
              onRetry: AgentChatListMsg.ClickedRetryHistory(),
              tr,
              workspaceId: ws,
            })
          : uiSkeleton(h, "h-20 w-full"),
      onSome: () => {
        const nowUtc = DateTime.makeUnsafe(model.nowEpochMs);
        const groups = dayGroupsOf(historyItems, nowUtc, localTimeZone());

        return h.div.class("flex flex-col gap-2").children(
          AsyncResult.isFailure(h.queries.history) &&
            readFailureAlert(h, historyFailure, {
              locale: h.props.locale,
              onRetry: AgentChatListMsg.ClickedRetryHistory(),
              tr,
              workspaceId: ws,
            }),
          ...groups.map((group) => {
            const groupHeading =
              group.day === "today"
                ? tr.t("Agent.dateLine", { day: "today", date: "", time: "" }).trim()
                : group.day === "yesterday"
                  ? tr.t("Agent.dateLine", { day: "yesterday", date: "", time: "" }).trim()
                  : new Intl.DateTimeFormat(h.props.locale === "fr" ? "fr-FR" : "en-US", {
                      dateStyle: "medium",
                    }).format(DateTime.toDateUtc(group.day));
            const headingId = `agent-chats-${h.props.surface}-${group.key}`;

            return h.div
              .key(group.key)
              .class("flex flex-col gap-px")
              .children(
                h.div
                  .attr("id", headingId)
                  .class("flex h-7 items-center px-1 text-ui-xs font-medium text-ink-muted")
                  .children(groupHeading),
                h.div
                  .attrs({ "aria-labelledby": headingId, role: "list" })
                  .class("flex flex-col gap-px")
                  .children(
                    ...group.chats.map((c) => {
                      const title = c.title || newChatLabel;

                      if (model.renamingId === c.conversationId) {
                        return h.form
                          .key(`rename-${c.conversationId}`)
                          .attr("role", "listitem")
                          .on("submit", () => AgentChatListMsg.SubmittedRename(), {
                            preventDefault: true,
                          })
                          .class("flex items-center gap-1 px-1 py-0.5")
                          .children(
                            uiInput(h, {
                              ariaLabel: tr.t("Agent.menu.titleLabel"),
                              className: "h-7 flex-1 text-xs",
                              onUpdate: (value) => AgentChatListMsg.ChangedRenameTitle({ value }),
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
                              onPress: AgentChatListMsg.CanceledRename(),
                              size: "icon-xs",
                              variant: "ghost",
                            }).children(icon(h, X, "size-3")),
                          );
                      }

                      return h.div
                        .key(c.conversationId)
                        .attrs({ "data-slot": "agent-chat-row", role: "listitem" })
                        .class("relative flex items-center")
                        .children(
                          uiSidebarItem(h, {
                            active: activeChatId === c.conversationId,
                            badge: formatRelativeAge(
                              c.lastMessageAt,
                              nowUtc,
                              h.props.locale,
                              tr.t("Agent.justNow"),
                            ),
                            href: localizePath(`/${ws}/agent/${c.conversationId}`, h.props.locale),
                            ...(c.starred ? { icon: Star } : {}),
                            label: title,
                            linkRef: AgentChatRowLink.at(c.conversationId),
                            ...follow,
                          }),
                          h.span
                            .attr("data-slot", "agent-chat-row-menu")
                            .class("absolute end-0.5 top-1/2 inline-flex -translate-y-1/2")
                            .children(
                              uiIconMenu(h, {
                                align: "end",
                                ariaLabel: tr.t("Agent.menu.moreActionsFor", { title }),
                                ...(model.lastDeleteChatId === c.conversationId
                                  ? { finalFocusFor: deleteConfirmId }
                                  : {}),
                                icon: icon(h, Ellipsis, "size-3.5"),
                                items: [
                                  {
                                    icon: Star,
                                    label: c.starred
                                      ? tr.t("Agent.menu.unstar")
                                      : tr.t("Agent.menu.star"),
                                    value: "star",
                                  },
                                  {
                                    icon: Pencil,
                                    label: tr.t("Agent.menu.rename"),
                                    value: "rename",
                                  },
                                  {
                                    destructive: true,
                                    icon: Trash2,
                                    label: tr.t("Agent.menu.delete"),
                                    separatorBefore: true,
                                    value: "delete",
                                  },
                                ],
                                key: `chat-menu-${c.conversationId}`,
                                label: tr.t("PostDetail.moreActions"),
                                onClose: () => AgentChatListMsg.ClosedRowMenu(),
                                onOpen: () =>
                                  AgentChatListMsg.OpenedRowMenu({
                                    conversationId: c.conversationId,
                                  }),
                                onSelect: (value) =>
                                  value === "star" || value === "rename" || value === "delete"
                                    ? AgentChatListMsg.ChoseRowAction({
                                        action: value,
                                        conversationId: c.conversationId,
                                        currentTitle: title,
                                        starred: c.starred,
                                      })
                                    : undefined,
                                onTooltipClose: () => AgentChatListMsg.ClosedRowTooltip(),
                                onTooltipOpen: () =>
                                  AgentChatListMsg.OpenedRowTooltip({
                                    conversationId: c.conversationId,
                                  }),
                                open: !sidebarHidden && model.menuChatId === c.conversationId,
                                ref: AgentChatMenuButton.at(c.conversationId),
                                tooltipOpen:
                                  !sidebarHidden && model.tooltipChatId === c.conversationId,
                                triggerClassName:
                                  "inline-grid size-6 cursor-pointer place-items-center rounded-full text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground aria-expanded:bg-control-pressed aria-expanded:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
                              }),
                            ),
                        );
                    }),
                  ),
              );
          }),
        );
      },
    });

    return h.div.class("contents").children(
      uiContextList(h, {
        ...(isSidebar
          ? {
              actions: uiContextCompose(h, {
                icon: SquarePen,
                key: "agent-new-chat",
                label: newChatLabel,
                onPress: AgentChatListMsg.ClickedNewChat(),
                onTooltipClose: () => AgentChatListMsg.ClosedNewChatTooltip(),
                onTooltipOpen: () => AgentChatListMsg.OpenedNewChatTooltip(),
                ref: AgentNewChatButton,
                tooltipOpen: !sidebarHidden && model.newChatTooltipOpen,
              }),
            }
          : {}),
        body: h.nav
          .attrs({ "aria-label": tr.t("Agent.recent"), "data-slot": "agent-chat-list" })
          .class("flex flex-col gap-2")
          .children(
            // The drawer has no header: "New chat" is its first row.
            !isSidebar &&
              uiSidebarItem(h, {
                active: activeChatId === null,
                buttonRef: AgentNewChatButton,
                icon: Plus,
                label: newChatLabel,
                onPress: AgentChatListMsg.ClickedNewChat(),
              }),
            model.failure !== null &&
              commandFailureAlert(h, model.failure.error, {
                locale: h.props.locale,
                tr,
                workspaceId: ws,
              }),
            chats,
          ),
        menu: h.slots.menu,
        surface: h.props.surface,
        title: tr.t("WorkspaceShell.pages.agent"),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Agent.menu.cancel"),
        confirmLabel: tr.t("Agent.menu.deleteConfirm"),
        description: tr.t("Agent.menu.deleteLine"),
        destructive: true,
        id: deleteConfirmId,
        key: "agent-delete-chat-confirm",
        onCancel: () => AgentChatListMsg.ClosedDeleteConfirm(),
        onConfirm: () =>
          model.confirmDeleteId !== null
            ? AgentChatListMsg.ClickedDeleteConfirm({ conversationId: model.confirmDeleteId })
            : AgentChatListMsg.ClosedDeleteConfirm(),
        open: !sidebarHidden && model.confirmDeleteId !== null,
        title: tr.t("Agent.menu.deleteTitle"),
      }),
    );
  },
});
