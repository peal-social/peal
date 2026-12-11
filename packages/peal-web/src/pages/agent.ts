import { DateTime, Effect, Option, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowUp,
  Check,
  Maximize2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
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
import { uiAlertDialog } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCopyButton,
  uiInput,
  uiLinkButton,
  uiNativeSelect,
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
import { uiSidebarItem } from "peal-ui/effect/workspace/sidebar";
import { uiSplitPane } from "peal-ui/effect/workspace/split-pane";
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
import { selectTextOf, writeClipboard } from "#browser/clipboard-commands.ts";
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
  CanceledRename: {},
  ChangedPrompt: { value: Schema.String },
  ChangedRenameTitle: { value: Schema.String },
  ClickedApprove: { approvalId: Schema.String, digest: Schema.String },
  ClickedCopyMarkdown: { text: Schema.String },
  ClickedDecline: { approvalId: Schema.String },
  ClickedDeleteConfirm: { conversationId: Schema.String },
  ClickedNewChat: {},
  ClickedNewLocalChat: {},
  ClickedPickSkill: { name: Schema.String, skillId: Schema.String },
  ClickedRefreshTranscript: {},
  ClickedRemoveSkill: { skillId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryHistory: {},
  ClickedSelectLocalChat: { chatId: Schema.NullOr(Schema.String) },
  ClickedStar: { conversationId: Schema.String, starred: Schema.Boolean },
  ClosedDeleteConfirm: {},
  ConversationDeleted: { conversationId: Schema.String },
  ConversationUpdated: {},
  CopiedMarkdown: {},
  CopyMarkdownFailed: {},
  Failed: { failure: AgentCommandError, step: AgentStep },
  OpenedDeleteConfirm: { conversationId: Schema.String },
  OpenedRename: { conversationId: Schema.String, currentTitle: Schema.String },
  Sent: { chatId: Schema.String },
  Started: { conversationId: Schema.String },
  Submitted: {},
  SubmittedRename: {},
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
    confirmDeleteId: Schema.NullOr(Schema.String),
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
    renamingId: Schema.NullOr(Schema.String),
    renamingTitle: Schema.String,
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
}).make({
  init: ($) => ({
    approvingId: null,
    confirmDeleteId: null,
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
    renamingId: null,
    renamingTitle: "",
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
    // "New chat" on the page starts over: the draft goes with the chat it was
    // written in, unless a message is on its way.
    ClickedNewChat: ($) =>
      $.model.sending
        ? $.model
        : $.evolve({
            copiedMarkdown: false,
            failure: null,
            pickedSkills: [],
            prompt: "",
            retryMessageId: null,
            retryText: null,
          }),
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
    OpenedDeleteConfirm: ($, { conversationId }) => $.evolve({ confirmDeleteId: conversationId }),
    OpenedRename: ($, { conversationId, currentTitle }) =>
      $.evolve({ renamingId: conversationId, renamingTitle: currentTitle }),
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
            tools:
              model.pickedSkills.length > 0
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
                : [],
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

    const failureAlert =
      model.failure !== null &&
      commandFailureAlert(h, model.failure.error, {
        locale: h.props.locale,
        onRetry: (commandId) => AgentMsg.ClickedRetryCommand({ commandId }),
        tr,
        workspaceId: ws,
      });

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiSplitPane(h, {
        className: "h-full",
        detail:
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
        // The chat list takes the sidebar's width and its rows' metrics:
        // `28px` rows `1px` apart, a `29px` pitch (DESIGN.md, Agent).
        listClassName: "md:w-(--workspace-rail-width)",
        list: h.div.class("flex flex-col gap-2 p-2").children(
          uiSidebarItem(h, {
            active: activeChatId === null,
            href: localizePath(`/${ws}/agent`, h.props.locale),
            icon: Plus,
            label: tr.t("Agent.newChat"),
            onPress: AgentMsg.ClickedNewChat(),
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
            onSome: () => {
              const nowUtc = DateTime.makeUnsafe(model.nowEpochMs);
              const groups = dayGroupsOf(historyItems, nowUtc, localTimeZone());

              return h.div.class("flex flex-col gap-2").children(
                AsyncResult.isFailure(h.queries.history) &&
                  readFailureAlert(h, historyFailure, {
                    locale: h.props.locale,
                    onRetry: AgentMsg.ClickedRetryHistory(),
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

                  return h.div
                    .key(group.key)
                    .class("flex flex-col gap-px")
                    .children(
                      h.div
                        .class("flex h-7 items-center px-1 text-ui-xs font-medium text-ink-muted")
                        .children(groupHeading),
                      ...group.chats.map((c) => {
                        const title = c.title || tr.t("Agent.newChat");

                        if (model.renamingId === c.conversationId) {
                          return h.form
                            .key(`rename-${c.conversationId}`)
                            .on("submit", () => AgentMsg.SubmittedRename(), {
                              preventDefault: true,
                            })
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
                                badge: formatRelativeAge(
                                  c.lastMessageAt,
                                  nowUtc,
                                  h.props.locale,
                                  tr.t("Agent.justNow"),
                                ),
                                href: localizePath(
                                  `/${ws}/agent/${c.conversationId}`,
                                  h.props.locale,
                                ),
                                ...(c.starred ? { icon: Star } : {}),
                                label: title,
                              }),
                            ),
                            h.div
                              .class(
                                "flex shrink-0 items-center gap-0.5 pl-1 opacity-100 transition-opacity duration-150 sm:opacity-0 sm:group-hover/chat:opacity-100 group-focus-within/chat:opacity-100",
                              )
                              .children(
                                uiButton(h, {
                                  ariaLabel: tr.t("Agent.menu.star"),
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
                                  onPress: AgentMsg.OpenedRename({
                                    conversationId: c.conversationId,
                                    currentTitle: title,
                                  }),
                                  size: "icon-xs",
                                  variant: "ghost",
                                }).children(icon(h, Pencil, "size-3 text-ink-tertiary")),
                                uiButton(h, {
                                  ariaLabel: tr.t("Agent.menu.delete"),
                                  onPress: AgentMsg.OpenedDeleteConfirm({
                                    conversationId: c.conversationId,
                                  }),
                                  size: "icon-xs",
                                  variant: "ghost",
                                }).children(icon(h, Trash2, "size-3 text-ink-tertiary")),
                              ),
                          );
                      }),
                    );
                }),
              );
            },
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
