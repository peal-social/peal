import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Drawer } from "effect/ui/kit";
import { Check, Orbit, PanelLeft, Pencil, Plus, Send, Star, Trash2, X } from "lucide";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import type { Approval, Change } from "peal-domain-agent/Approval/Change";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import type { DetailsState } from "peal-domain-agent/Conversation/Details.view";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { deskId } from "peal-domain-agent/Desk.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import { shortEntityCode } from "#lib/platforms";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import { AgentUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import {
  FetchAgentTranscriptCommand,
  TranscriptMessageSchema,
  type TranscriptMessage,
} from "#sync/rest";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import { DrawerBackdrop, DrawerPopup, DrawerTitle, DrawerViewport } from "#ui/drawer";
import { Empty } from "#ui/empty";
import { EmptyAgentIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";
import { Input } from "#ui/input";
import { ResizeHandle } from "#ui/resize-handle";

const NewConversationIdsCommand = Command.make("peal/agent/NewIds", {}, () =>
  Effect.sync(() => ({
    conversationId: ConversationId.make(SecureRandom.uuidV4Unsafe()),
    messageId: MessageId.make(SecureRandom.uuidV4Unsafe()),
  })),
);

const NewMessageIdCommand = Command.make("peal/agent/NewMessageId", {}, () =>
  Effect.sync(() => MessageId.make(SecureRandom.uuidV4Unsafe())),
);

const formatAgentDomainError = (failure: unknown): string => {
  if (extractDenialTagFromFailure(failure) === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (typeof failure !== "object" || failure === null || !("_tag" in failure)) {
    return t("agent.error.action");
  }
  const tagged = failure as {
    readonly _tag: unknown;
    readonly rejection?: { readonly _tag?: unknown } | undefined;
  };
  if (tagged._tag === "Denied") {
    return t("agent.error.permission");
  }
  if (tagged._tag === "Rejected") {
    switch (tagged.rejection?._tag) {
      case "MissingPermission":
        return t("agent.error.permission");
      case "PersonRequired":
        return t("agent.error.personRequired");
      case "DigestMismatch":
        return t("agent.error.digestMismatch");
      case "ApprovalNotPending":
        return t("agent.error.notPending");
      default:
        return t("agent.error.action");
    }
  }
  return t("agent.error.action");
};

const fallbackChangeSummary = (change: Change): string =>
  change._tag === "SchedulePost"
    ? t("agent.approval.scheduleSummary", {
        code: shortEntityCode(change.postId),
        date: formatDateTime(DateTime.toEpochMillis(change.at)),
      })
    : t("agent.approval.unscheduleSummary", {
        code: shortEntityCode(change.postId),
      });

const approvalStatusLabel = (status: Approval["status"]): string => {
  switch (status) {
    case "requested":
      return t("agent.approval.status.requested");
    case "asked":
      return t("agent.approval.status.asked");
    case "approved":
      return t("agent.approval.status.approved");
    case "settled":
      return t("agent.approval.status.settled");
    case "rejected":
      return t("agent.approval.status.rejected");
    case "expired":
      return t("agent.approval.status.expired");
    case "withdrawn":
      return t("agent.approval.status.withdrawn");
  }
};

const mergeTranscript = (
  existing: ReadonlyArray<TranscriptMessage>,
  incoming: ReadonlyArray<TranscriptMessage>,
): Array<TranscriptMessage> => {
  const bySeq = new Map<number, TranscriptMessage>();
  for (const item of existing) {
    bySeq.set(item.seq, item);
  }
  for (const item of incoming) {
    bySeq.set(item.seq, item);
  }
  return [...bySeq.values()].toSorted((a, b) => a.seq - b.seq);
};

interface TimelineEntry {
  readonly key: string;
  readonly role: "person" | "agent";
  readonly text: string;
  readonly atMs: number | null;
}

const interleaveTimeline = (
  personMessages: DetailsState["messages"],
  transcript: ReadonlyArray<TranscriptMessage>,
): ReadonlyArray<TimelineEntry> => {
  const entries: Array<TimelineEntry> = [];
  let personIdx = 0;

  for (const item of transcript) {
    if (item.role === "person") {
      const msg = personMessages[personIdx];
      if (msg !== undefined) {
        entries.push({
          key: `person-${msg.messageId}`,
          role: "person",
          text: msg.text,
          atMs: DateTime.toEpochMillis(msg.at),
        });
      }
      personIdx += 1;
    } else {
      entries.push({
        key: `agent-${item.seq}`,
        role: "agent",
        text: item.text,
        atMs: null,
      });
    }
  }

  for (let i = personIdx; i < personMessages.length; i += 1) {
    const msg = personMessages[i]!;
    entries.push({
      key: `person-${msg.messageId}`,
      role: "person",
      text: msg.text,
      atMs: DateTime.toEpochMillis(msg.at),
    });
  }

  return entries;
};

const MAX_IDLE_AWAIT_RETRIES = 10;

const maxSeqOf = (messages: ReadonlyArray<TranscriptMessage>): number => {
  let max = 0;
  for (const item of messages) {
    if (item.seq > max) {
      max = item.seq;
    }
  }
  return max;
};

const AgentConversationPanelProps = Schema.Struct({
  workspaceId: WorkspaceId,
  userId: UserId,
  conversationId: ConversationId,
  initialAwaitingReply: Schema.Boolean,
});

const AgentConversationPanelModel = Schema.Struct({
  transcript: Schema.Array(TranscriptMessageSchema),
  transcriptNext: Schema.NullOr(Schema.Int),
  transcriptStatus: Schema.Literals(["idle", "working"]),
  initialTranscriptLoaded: Schema.Boolean,
  awaitingReply: Schema.Boolean,
  replyAfterSeq: Schema.Int,
  pendingReplyAfterSeq: Schema.Int,
  idleAwaitRetries: Schema.Int,
  fetchingTranscript: Schema.Boolean,
  draft: Schema.String,
  sending: Schema.Boolean,
  renaming: Schema.Boolean,
  renameDraft: Schema.String,
  confirmDelete: Schema.Boolean,
  busyApprovalId: Schema.NullOr(Schema.String),
  busyApprovalAction: Schema.NullOr(Schema.Literals(["approve", "reject"])),
  errorBanner: Schema.NullOr(Schema.String),
});

const AgentConversationPanelMsg = UiSchema.TaggedEnum({
  PollTick: {},
  TranscriptFetched: {
    status: Schema.Literals(["idle", "working"]),
    messages: Schema.Array(TranscriptMessageSchema),
    next: Schema.NullOr(Schema.Int),
    nothingWritten: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DetailsDenial: { tag: DenialTagSchema },
  DraftChanged: { value: Schema.String },
  SubmitMessage: {},
  PreparedMessageId: { messageId: MessageId },
  SendSettled: {
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  ToggledStar: {},
  StartedRename: { currentTitle: Schema.String },
  RenameDraftChanged: { value: Schema.String },
  CancelledRename: {},
  SubmittedRename: {},
  RequestedDelete: {},
  CancelledDelete: {},
  ConfirmedDelete: {},
  ApprovedChange: { approvalId: ApprovalId, digest: Schema.String },
  RejectedChange: { approvalId: ApprovalId },
  MutationSettled: {
    kind: Schema.Literals(["approval", "action"]),
    ok: Schema.Boolean,
    deleted: Schema.Boolean,
    renamed: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedError: {},
});

const AgentConversationPanelEvents = UiSchema.TaggedEnum({
  DeletedConversation: { conversationId: ConversationId },
  DomainDenied: { tag: DenialTagSchema },
});

const fetchTranscriptCmd = (
  workspaceId: WorkspaceId,
  conversationId: ConversationId,
  after: number | null,
) =>
  FetchAgentTranscriptCommand.make({
    workspaceId,
    conversationId,
    after,
  }).pipe(
    Command.map((result) => {
      switch (result._tag) {
        case "Loaded":
          return AgentConversationPanelMsg.TranscriptFetched({
            status: result.status,
            messages: [...result.messages],
            next: result.next,
            nothingWritten: false,
            error: null,
            denial: null,
          });
        case "NothingWritten":
          return AgentConversationPanelMsg.TranscriptFetched({
            status: "idle",
            messages: [],
            next: after,
            nothingWritten: true,
            error: null,
            denial: null,
          });
        case "Error":
          return AgentConversationPanelMsg.TranscriptFetched({
            status: "idle",
            messages: [],
            next: after,
            nothingWritten: false,
            error: result.message,
            denial: result.denial,
          });
      }
    }),
  );

const AgentConversationPanel = Html.component({
  name: "AgentConversationPanel",
  restore: false,
  props: AgentConversationPanelProps,
  model: AgentConversationPanelModel,
  message: AgentConversationPanelMsg,
  events: AgentConversationPanelEvents,
  queries: {
    details: {
      query: AgentUI.Details,
      args: ({ props }) => ({ key: props.conversationId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null
          ? undefined
          : AgentConversationPanelMsg.DetailsDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ($) =>
    $.set({
      transcript: [],
      transcriptNext: null,
      transcriptStatus: "idle",
      initialTranscriptLoaded: false,
      awaitingReply: $.props.initialAwaitingReply,
      replyAfterSeq: 0,
      pendingReplyAfterSeq: 0,
      idleAwaitRetries: 0,
      fetchingTranscript: true,
      draft: "",
      sending: false,
      renaming: false,
      renameDraft: "",
      confirmDelete: false,
      busyApprovalId: null,
      busyApprovalAction: null,
      errorBanner: null,
    }).run(fetchTranscriptCmd($.props.workspaceId, $.props.conversationId, null)),
  subscriptions: ({ model, props }) =>
    model.transcriptStatus === "working" || model.awaitingReply
      ? [
          Subscription.make("agent-transcript-poll", props.conversationId, () =>
            Stream.tick("1500 millis").pipe(Stream.map(() => AgentConversationPanelMsg.PollTick())),
          ),
        ]
      : [],
  update: {
    PollTick: ($) => {
      if ($.model.fetchingTranscript) {
        return $.model;
      }
      return $.evolve({ fetchingTranscript: true }).run(
        fetchTranscriptCmd($.props.workspaceId, $.props.conversationId, $.model.transcriptNext),
      );
    },
    TranscriptFetched: ($, { status, messages, next, nothingWritten, error, denial }) => {
      if (denial !== null) {
        return $.evolve({
          initialTranscriptLoaded: true,
          fetchingTranscript: false,
          transcriptStatus: "idle",
          awaitingReply: false,
          errorBanner: denial === "SecondStepRequired" ? null : error,
        }).emit(AgentConversationPanelEvents.DomainDenied({ tag: denial }));
      }
      if (error !== null) {
        return $.evolve({
          initialTranscriptLoaded: true,
          fetchingTranscript: false,
          transcriptStatus: "idle",
          awaitingReply: false,
          errorBanner: error,
        });
      }
      if (nothingWritten) {
        const nextRetries = $.model.awaitingReply
          ? $.model.idleAwaitRetries + 1
          : $.model.idleAwaitRetries;
        const keepAwaiting = $.model.awaitingReply && nextRetries < MAX_IDLE_AWAIT_RETRIES;
        return $.evolve({
          initialTranscriptLoaded: true,
          fetchingTranscript: false,
          transcriptStatus: "idle",
          awaitingReply: keepAwaiting,
          idleAwaitRetries: nextRetries,
        });
      }
      const merged = mergeTranscript($.model.transcript, messages);
      const mergedMaxSeq = maxSeqOf(merged);
      const prevCursor = $.model.transcriptNext ?? 0;
      const nextCursor =
        next !== null
          ? Math.max(prevCursor, next, mergedMaxSeq)
          : mergedMaxSeq > 0
            ? Math.max(prevCursor, mergedMaxSeq)
            : $.model.transcriptNext;
      const hasNewAgentReply = merged.some(
        (item) => item.role === "agent" && item.seq > $.model.replyAfterSeq,
      );
      const shouldDrainNextPage = next !== null && next > prevCursor;
      let nextIdleRetries = 0;
      let stillAwaiting = false;
      if (status === "working") {
        nextIdleRetries = 0;
        stillAwaiting = true;
      } else if ($.model.awaitingReply && !hasNewAgentReply) {
        if (shouldDrainNextPage) {
          nextIdleRetries = $.model.idleAwaitRetries;
          stillAwaiting = true;
        } else {
          nextIdleRetries = $.model.idleAwaitRetries + 1;
          stillAwaiting = nextIdleRetries < MAX_IDLE_AWAIT_RETRIES;
        }
      }
      const evolved = $.evolve({
        transcript: merged,
        transcriptNext: nextCursor,
        transcriptStatus: status,
        initialTranscriptLoaded: true,
        awaitingReply: stillAwaiting,
        idleAwaitRetries: nextIdleRetries,
        fetchingTranscript: shouldDrainNextPage,
      });
      return shouldDrainNextPage
        ? evolved.run(fetchTranscriptCmd($.props.workspaceId, $.props.conversationId, nextCursor))
        : evolved;
    },
    DetailsDenial: ($, { tag }) => $.emit(AgentConversationPanelEvents.DomainDenied({ tag })),
    DraftChanged: ($, { value }) => $.evolve({ draft: value, errorBanner: null }),
    SubmitMessage: ($) => {
      if ($.model.sending || !$.model.initialTranscriptLoaded) {
        return $.model;
      }
      const trimmed = $.model.draft.trim();
      if (trimmed === "") {
        return $.evolve({ errorBanner: t("agent.error.emptyPrompt") });
      }
      const baselineSeq = Math.max($.model.transcriptNext ?? 0, maxSeqOf($.model.transcript));
      return $.evolve({
        sending: true,
        pendingReplyAfterSeq: baselineSeq,
        errorBanner: null,
      }).run(
        NewMessageIdCommand.make({}).pipe(
          Command.map((messageId) => AgentConversationPanelMsg.PreparedMessageId({ messageId })),
        ),
      );
    },
    PreparedMessageId: ($, { messageId }) => {
      const trimmed = $.model.draft.trim();
      return $.run(
        AgentUI.SendMessage.make({
          input: {
            conversationId: $.props.conversationId,
            workspaceId: $.props.workspaceId,
            userId: $.props.userId,
            messageId,
            text: trimmed,
            skillIds: [],
            files: [],
          },
        }).pipe(
          Command.match({
            onSuccess: () =>
              AgentConversationPanelMsg.SendSettled({ ok: true, error: null, denial: null }),
            onFailure: (failure) =>
              AgentConversationPanelMsg.SendSettled({
                ok: false,
                error: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },
    SendSettled: ($, { ok, error, denial }) => {
      if (!ok) {
        const base = $.evolve({
          sending: false,
          errorBanner: denial === "SecondStepRequired" ? null : error,
        });
        return denial === null
          ? base
          : base.emit(AgentConversationPanelEvents.DomainDenied({ tag: denial }));
      }
      const baselineSeq = $.model.pendingReplyAfterSeq;
      const alreadyReplied = $.model.transcript.some(
        (item) => item.role === "agent" && item.seq > baselineSeq,
      );
      if (alreadyReplied) {
        return $.evolve({
          draft: "",
          sending: false,
          awaitingReply: false,
          replyAfterSeq: baselineSeq,
          idleAwaitRetries: 0,
          errorBanner: null,
        });
      }
      if ($.model.fetchingTranscript) {
        return $.evolve({
          draft: "",
          sending: false,
          awaitingReply: true,
          replyAfterSeq: baselineSeq,
          idleAwaitRetries: 0,
          errorBanner: null,
        });
      }
      return $.evolve({
        draft: "",
        sending: false,
        awaitingReply: true,
        replyAfterSeq: baselineSeq,
        idleAwaitRetries: 0,
        fetchingTranscript: true,
        errorBanner: null,
      }).run(
        fetchTranscriptCmd($.props.workspaceId, $.props.conversationId, $.model.transcriptNext),
      );
    },
    ToggledStar: ($) => {
      const detailsVal = Option.getOrUndefined(AsyncResult.value($.queries.details));
      const state = detailsVal === undefined ? undefined : Option.getOrUndefined(detailsVal.state);
      const nextStarred = !(state?.starred ?? false);
      return $.run(
        AgentUI.StarConversation.make({
          input: { conversationId: $.props.conversationId, starred: nextStarred },
        }).pipe(
          Command.match({
            onSuccess: () =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "action",
                ok: true,
                deleted: false,
                renamed: false,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "action",
                ok: false,
                deleted: false,
                renamed: false,
                error: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },
    StartedRename: ($, { currentTitle }) =>
      $.evolve({ renaming: true, renameDraft: currentTitle, confirmDelete: false }),
    RenameDraftChanged: ($, { value }) => $.evolve({ renameDraft: value }),
    CancelledRename: ($) => $.evolve({ renaming: false, renameDraft: "" }),
    SubmittedRename: ($) => {
      const title = $.model.renameDraft
        .trim()
        .replaceAll(/[\n\r]+/gu, " ")
        .slice(0, 120);
      if (title === "") {
        return $.evolve({ renaming: false });
      }
      return $.run(
        AgentUI.RenameConversation.make({
          input: { conversationId: $.props.conversationId, title },
        }).pipe(
          Command.match({
            onSuccess: () =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "action",
                ok: true,
                deleted: false,
                renamed: true,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "action",
                ok: false,
                deleted: false,
                renamed: false,
                error: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },
    RequestedDelete: ($) => $.evolve({ confirmDelete: true, renaming: false }),
    CancelledDelete: ($) => $.evolve({ confirmDelete: false }),
    ConfirmedDelete: ($) =>
      $.evolve({ confirmDelete: false }).run(
        AgentUI.DeleteConversation.make({
          input: { conversationId: $.props.conversationId },
        }).pipe(
          Command.match({
            onSuccess: () =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "action",
                ok: true,
                deleted: true,
                renamed: false,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "action",
                ok: false,
                deleted: false,
                renamed: false,
                error: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      ),
    ApprovedChange: ($, { approvalId, digest }) => {
      if ($.model.busyApprovalId !== null) {
        return $.model;
      }
      return $.evolve({
        busyApprovalId: approvalId,
        busyApprovalAction: "approve",
        errorBanner: null,
      }).run(
        AgentUI.ApproveChange.make({
          input: { conversationId: $.props.conversationId, approvalId, digest },
        }).pipe(
          Command.match({
            onSuccess: () =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "approval",
                ok: true,
                deleted: false,
                renamed: false,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "approval",
                ok: false,
                deleted: false,
                renamed: false,
                error: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },
    RejectedChange: ($, { approvalId }) => {
      if ($.model.busyApprovalId !== null) {
        return $.model;
      }
      return $.evolve({
        busyApprovalId: approvalId,
        busyApprovalAction: "reject",
        errorBanner: null,
      }).run(
        AgentUI.RejectChange.make({
          input: { conversationId: $.props.conversationId, approvalId },
        }).pipe(
          Command.match({
            onSuccess: () =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "approval",
                ok: true,
                deleted: false,
                renamed: false,
                error: null,
                denial: null,
              }),
            onFailure: (failure) =>
              AgentConversationPanelMsg.MutationSettled({
                kind: "approval",
                ok: false,
                deleted: false,
                renamed: false,
                error: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },
    MutationSettled: ($, { kind, ok, deleted, renamed, error, denial }) => {
      const base = $.evolve({
        busyApprovalId: kind === "approval" ? null : $.model.busyApprovalId,
        busyApprovalAction: kind === "approval" ? null : $.model.busyApprovalAction,
        renaming: renamed ? false : $.model.renaming,
        errorBanner: ok || denial === "SecondStepRequired" ? null : error,
      });
      if (deleted && ok) {
        return base.emit(
          AgentConversationPanelEvents.DeletedConversation({
            conversationId: $.props.conversationId,
          }),
        );
      }
      return denial === null
        ? base
        : base.emit(AgentConversationPanelEvents.DomainDenied({ tag: denial }));
    },
    DismissedError: ($) => $.evolve({ errorBanner: null }),
  },
  view: (h, model) => {
    const detailsRes = h.queries.details;
    const detailsSnap = Option.getOrUndefined(AsyncResult.value(detailsRes));
    const state = detailsSnap === undefined ? undefined : Option.getOrUndefined(detailsSnap.state);
    const title = state?.title ?? t("agent.untitled");
    const starred = state?.starred ?? false;
    const timeline = interleaveTimeline(state?.messages ?? [], model.transcript);
    const approvals = Object.entries(state?.approvals ?? {});
    const isWorking = model.transcriptStatus === "working" || model.awaitingReply;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      h.div
        .class(
          "flex h-10 shrink-0 items-center justify-between gap-2 border-b-[0.5px] border-hairline px-3",
        )
        .children(
          model.renaming
            ? h.form
                .class("flex min-w-0 flex-1 items-center gap-1.5")
                .on("submit", AgentConversationPanelMsg.SubmittedRename(), {
                  preventDefault: true,
                })
                .children(
                  Input(h, {
                    element: h.input.attrs({
                      type: "text",
                      name: "agent-conversation-title",
                      "aria-label": t("agent.rename"),
                      placeholder: t("agent.renamePlaceholder"),
                    }),
                    props: { value: model.renameDraft },
                    onUpdate: ({ value }) =>
                      AgentConversationPanelMsg.RenameDraftChanged({ value }),
                  }),
                  Button(h, { variant: "pill", size: "pill", props: { type: "submit" } }).children(
                    t("common.save"),
                  ),
                  Button(h, {
                    variant: "pill-ghost",
                    size: "icon-xs",
                    onPress: AgentConversationPanelMsg.CancelledRename(),
                  })
                    .attr("aria-label", t("common.cancel"))
                    .children(icon(h, X, { class: "size-3.5" })),
                )
            : h.h2
                .class("m-0 min-w-0 truncate text-[13px] font-medium text-ink-primary")
                .children(title),
          h.div.class("flex shrink-0 items-center gap-1").children(
            Button(h, {
              variant: "pill-ghost",
              size: "icon-xs",
              onPress: AgentConversationPanelMsg.ToggledStar(),
            })
              .attrs({
                "aria-label": t("agent.star"),
                "aria-pressed": starred ? "true" : "false",
              })
              .children(
                icon(h, Star, {
                  class: cn("size-3.5", starred ? "fill-current text-warning-text" : undefined),
                }),
              ),
            Button(h, {
              variant: "pill-ghost",
              size: "icon-xs",
              onPress: AgentConversationPanelMsg.StartedRename({
                currentTitle: state?.title ?? "",
              }),
            })
              .attr("aria-label", t("agent.rename"))
              .children(icon(h, Pencil, { class: "size-3.5" })),
            model.confirmDelete
              ? h.div.class("flex items-center gap-1").children(
                  Button(h, {
                    variant: "destructive",
                    size: "pill-compact",
                    onPress: AgentConversationPanelMsg.ConfirmedDelete(),
                  }).children(t("agent.confirmDelete")),
                  Button(h, {
                    variant: "ghost",
                    size: "pill-compact",
                    onPress: AgentConversationPanelMsg.CancelledDelete(),
                  }).children(t("common.cancel")),
                )
              : Button(h, {
                  variant: "pill-ghost",
                  size: "icon-xs",
                  onPress: AgentConversationPanelMsg.RequestedDelete(),
                })
                  .attr("aria-label", t("agent.delete"))
                  .children(icon(h, Trash2, { class: "size-3.5" })),
          ),
        ),
      AlertBanner(h, {
        message: model.errorBanner,
        onDismiss: AgentConversationPanelMsg.DismissedError(),
      }),
      h.div.class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4").children(
        ...timeline.map((entry) =>
          h.article
            .key(entry.key)
            .class(
              cn(
                "flex flex-col gap-1 rounded-control px-3 py-2.5 text-[13px]",
                entry.role === "person"
                  ? "ml-auto max-w-[85%] bg-surface-control text-ink-primary"
                  : "mr-auto max-w-[90%] border-[0.5px] border-hairline bg-surface-subtle text-ink-primary",
              ),
            )
            .children(
              h.div
                .class("flex items-center justify-between gap-2 text-[11px] text-ink-tertiary")
                .children(
                  h.span
                    .class("font-medium")
                    .children(entry.role === "person" ? t("agent.you") : t("agent.assistant")),
                  entry.atMs === null
                    ? undefined
                    : h.span.class("tabular-nums").children(formatShortDate(entry.atMs)),
                ),
              h.p.class("m-0 whitespace-pre-wrap break-words leading-relaxed").children(entry.text),
            ),
        ),
        isWorking
          ? h.div
              .attrs({ role: "status", "aria-live": "polite" })
              .class(
                "inline-flex w-fit items-center gap-1.5 rounded-full bg-surface-subtle px-3 py-1 text-xs text-ink-tertiary",
              )
              .children(icon(h, Orbit, { class: "size-3 text-brand" }), t("agent.working"))
          : undefined,
        approvals.length === 0
          ? undefined
          : h.section
              .attr("aria-label", t("agent.approvalHeading"))
              .class("mt-1 flex flex-col gap-2")
              .children(
                h.h3
                  .class("m-0 text-xs font-medium text-ink-secondary")
                  .children(t("agent.approvalHeading")),
                ...approvals.map(([rawId, approval]) => {
                  const approvalId = ApprovalId.make(rawId);
                  const canDecide = approval.status === "asked" && approval.digest !== null;
                  const busy = model.busyApprovalId === rawId;
                  const outcomeText =
                    approval.outcome === null
                      ? null
                      : approval.outcome._tag === "Applied"
                        ? t("agent.approval.outcome.Applied")
                        : approval.outcome._tag === "Changed"
                          ? t("agent.approval.outcome.Changed")
                          : t("agent.approval.outcome.Refused", {
                              reason: approval.outcome.reason,
                            });
                  return h.div
                    .key(`approval-${rawId}`)
                    .class(
                      "flex flex-col gap-2 rounded-control border-[0.5px] border-subtle bg-canvas p-3",
                    )
                    .children(
                      h.div
                        .class("flex flex-wrap items-center justify-between gap-2")
                        .children(
                          h.span
                            .class("min-w-0 break-words text-[13px] font-medium text-ink-primary")
                            .children(approval.summary ?? fallbackChangeSummary(approval.change)),
                          Badge(h).children(outcomeText ?? approvalStatusLabel(approval.status)),
                        ),
                      canDecide
                        ? h.div.class("flex items-center gap-1.5").children(
                            Button(h, {
                              variant: "default",
                              size: "pill-compact",
                              loading: busy && model.busyApprovalAction === "approve",
                              props: { disabled: model.busyApprovalId !== null },
                              onPress: AgentConversationPanelMsg.ApprovedChange({
                                approvalId,
                                digest: approval.digest!,
                              }),
                            }).children(
                              icon(h, Check, { class: "size-3" }),
                              t("agent.approval.approve"),
                            ),
                            Button(h, {
                              variant: "outline",
                              size: "pill-compact",
                              loading: busy && model.busyApprovalAction === "reject",
                              props: { disabled: model.busyApprovalId !== null },
                              onPress: AgentConversationPanelMsg.RejectedChange({ approvalId }),
                            }).children(t("agent.approval.reject")),
                          )
                        : undefined,
                    );
                }),
              ),
      ),
      h.form
        .attrs({ novalidate: "" })
        .class(
          "shrink-0 border-t-[0.5px] border-hairline bg-canvas px-3 pt-2.5 " +
            "pb-[calc(5.25rem+env(safe-area-inset-bottom))] tablet:pb-3",
        )
        .on("submit", AgentConversationPanelMsg.SubmitMessage(), { preventDefault: true })
        .children(
          h.div.class("flex items-end gap-2").children(
            h.textarea
              .attrs({
                name: "agent-message-prompt",
                rows: "2",
                "aria-label": t("agent.promptLabel"),
                placeholder: t("agent.promptPlaceholder"),
                disabled: model.sending ? "" : undefined,
              })
              .props({ value: model.draft })
              .class(
                "min-w-0 flex-1 resize-none rounded-control border border-control bg-surface-subtle px-2.5 py-2 " +
                  "text-[13px] leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                  "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                  "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
                  "disabled:cursor-not-allowed disabled:opacity-50",
              )
              .on("input", (event) =>
                AgentConversationPanelMsg.DraftChanged({ value: event.value }),
              )
              .on(
                "keydown",
                ({ key, shift, composing }) =>
                  key === "Enter" && !shift && !composing
                    ? AgentConversationPanelMsg.SubmitMessage()
                    : undefined,
                { preventDefault: true },
              ),
            Button(h, {
              variant: "default",
              size: "sm",
              loading: model.sending,
              props: { type: "submit", disabled: !model.initialTranscriptLoaded },
            }).children(icon(h, Send, { class: "size-3.5" }), t("agent.send")),
          ),
        ),
    );
  },
});

const AgentScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  userId: UserId,
});

const AgentScreenModel = Schema.Struct({
  selectedConversationId: Schema.NullOr(ConversationId),
  newlyStartedConversationId: Schema.NullOr(ConversationId),
  historyDrawerOpen: Schema.Boolean,
  newDraft: Schema.String,
  starting: Schema.Boolean,
  startedConversationId: Schema.NullOr(ConversationId),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const AgentScreenMsg = UiSchema.TaggedEnum({
  SelectedConversation: { conversationId: ConversationId },
  StartedNewChat: {},
  ToggledHistoryDrawer: {},
  ClosedHistoryDrawer: {},
  NewDraftChanged: { value: Schema.String },
  SubmittedNewChat: {},
  PreparedNewIds: { conversationId: ConversationId, messageId: MessageId },
  ConversationCreated: { conversationId: ConversationId, messageId: MessageId },
  FirstMessageSent: { conversationId: ConversationId },
  StartFailed: { message: Schema.String, denial: Schema.NullOr(DenialTagSchema) },
  DeletedConversation: { conversationId: ConversationId },
  DetectedDenial: { tag: DenialTagSchema },
  HistoryRecovered: {},
  DismissedError: {},
});

const AgentScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

/**
 * Live workspace Agent screen (`AgentUI.History`, `AgentUI.Details`, approvals,
 * and incremental `/api/agent/conversations/:id/transcript` polling).
 * Strictly `restore: false` and non-persisted so personal prompts never hit IDB.
 */
export const AgentScreen = Html.component({
  name: "AgentScreen",
  restore: false,
  props: AgentScreenProps,
  model: AgentScreenModel,
  message: AgentScreenMsg,
  events: AgentScreenEvents,
  queries: {
    history: {
      query: AgentUI.History,
      args: ({ props }) => ({ key: deskId(props.workspaceId, props.userId) }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          if (denial !== null) {
            return AgentScreenMsg.DetectedDenial({ tag: denial });
          }
          if (isRejectionQueryCause(result.cause, "MissingPermission")) {
            return AgentScreenMsg.StartFailed({
              message: t("agent.error.permission"),
              denial: null,
            });
          }
          return undefined;
        }
        return AgentScreenMsg.HistoryRecovered();
      },
    },
  },
}).make({
  init: () => ({
    selectedConversationId: null,
    newlyStartedConversationId: null,
    historyDrawerOpen: false,
    newDraft: "",
    starting: false,
    startedConversationId: null,
    errorBanner: null,
    handledDenial: null,
  }),
  subscriptions: () => [
    HtmlSubscription.onMediaQuery("(width > 640px)", (isTablet) =>
      isTablet ? AgentScreenMsg.ClosedHistoryDrawer() : undefined,
    ),
  ],
  update: {
    SelectedConversation: ($, { conversationId }) =>
      $.evolve({
        selectedConversationId: conversationId,
        newlyStartedConversationId: null,
        historyDrawerOpen: false,
        errorBanner: null,
      }),
    StartedNewChat: ($) =>
      $.evolve({
        selectedConversationId: null,
        newlyStartedConversationId: null,
        startedConversationId: null,
        historyDrawerOpen: false,
        errorBanner: null,
      }),
    ToggledHistoryDrawer: ($) => $.evolve({ historyDrawerOpen: (v) => !v }),
    ClosedHistoryDrawer: ($) => $.evolve({ historyDrawerOpen: false }),
    NewDraftChanged: ($, { value }) => $.evolve({ newDraft: value, errorBanner: null }),
    SubmittedNewChat: ($) => {
      if ($.model.starting) {
        return $.model;
      }
      const trimmed = $.model.newDraft.trim();
      if (trimmed === "") {
        return $.evolve({ errorBanner: t("agent.error.emptyPrompt") });
      }
      if ($.model.startedConversationId !== null) {
        const existingId = $.model.startedConversationId;
        return $.evolve({ starting: true, errorBanner: null }).run(
          NewMessageIdCommand.make({}).pipe(
            Command.map((messageId) =>
              AgentScreenMsg.ConversationCreated({ conversationId: existingId, messageId }),
            ),
          ),
        );
      }
      return $.evolve({ starting: true, errorBanner: null }).run(
        NewConversationIdsCommand.make({}).pipe(
          Command.map(({ conversationId, messageId }) =>
            AgentScreenMsg.PreparedNewIds({ conversationId, messageId }),
          ),
        ),
      );
    },
    PreparedNewIds: ($, { conversationId, messageId }) =>
      $.run(
        AgentUI.StartConversation.make({
          input: { conversationId, workspaceId: $.props.workspaceId },
        }).pipe(
          Command.match({
            onSuccess: () => AgentScreenMsg.ConversationCreated({ conversationId, messageId }),
            onFailure: (failure) =>
              AgentScreenMsg.StartFailed({
                message: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      ),
    ConversationCreated: ($, { conversationId, messageId }) => {
      const trimmed = $.model.newDraft.trim();
      return $.evolve({ startedConversationId: conversationId }).run(
        AgentUI.SendMessage.make({
          input: {
            conversationId,
            workspaceId: $.props.workspaceId,
            userId: $.props.userId,
            messageId,
            text: trimmed,
            skillIds: [],
            files: [],
          },
        }).pipe(
          Command.match({
            onSuccess: () => AgentScreenMsg.FirstMessageSent({ conversationId }),
            onFailure: (failure) =>
              AgentScreenMsg.StartFailed({
                message: formatAgentDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },
    FirstMessageSent: ($, { conversationId }) =>
      $.evolve({
        selectedConversationId: conversationId,
        newlyStartedConversationId: conversationId,
        startedConversationId: null,
        newDraft: "",
        starting: false,
        errorBanner: null,
      }),
    StartFailed: ($, { message, denial }) => {
      const next = $.evolve({
        starting: false,
        errorBanner: denial === "SecondStepRequired" ? t("common.secondStepRequired") : message,
      });
      if (denial === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (denial === "WorkspaceNotFound") {
        return next.emit(AgentScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      return next;
    },
    DeletedConversation: ($, { conversationId }) =>
      $.evolve({
        selectedConversationId:
          $.model.selectedConversationId === conversationId ? null : $.model.selectedConversationId,
        newlyStartedConversationId:
          $.model.newlyStartedConversationId === conversationId
            ? null
            : $.model.newlyStartedConversationId,
      }),
    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.evolve({ errorBanner: t("common.secondStepRequired") });
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      return tag === "Unauthorized"
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next.emit(AgentScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },
    HistoryRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),
    DismissedError: ($) => $.evolve({ errorBanner: null }),
  },
  view: (h, model) => {
    const historyRes = h.queries.history;
    const historySnap = Option.getOrUndefined(AsyncResult.value(historyRes));
    const listed =
      historySnap === undefined
        ? []
        : Option.getOrElse(historySnap.state, () => ({ listed: [] })).listed;
    const sortedHistory = [...listed].toSorted((a, b) => {
      if (a.starred !== b.starred) {
        return a.starred ? -1 : 1;
      }
      return DateTime.toEpochMillis(b.lastMessageAt) - DateTime.toEpochMillis(a.lastMessageAt);
    });

    const historyFailed = AsyncResult.isFailure(historyRes) && historySnap === undefined;
    const alertText = model.errorBanner ?? (historyFailed ? t("agent.error.load") : null);

    const renderHistoryList = (mobile: boolean) =>
      h.nav
        .attr("aria-label", t("agent.historyHeading"))
        .class(
          cn(
            "flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2",
            mobile ? "pb-[calc(5.5rem+env(safe-area-inset-bottom))]" : undefined,
          ),
        )
        .children(
          sortedHistory.length === 0
            ? h.p.class("m-0 px-2 py-4 text-xs text-ink-tertiary").children(t("agent.historyEmpty"))
            : sortedHistory.map((item) => {
                const active = model.selectedConversationId === item.conversationId;
                return h.button
                  .key(`conv-${item.conversationId}`)
                  .attrs({
                    type: "button",
                    "aria-current": active ? "page" : undefined,
                  })
                  .class(
                    cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-row px-2.5 py-2 text-left text-xs transition-colors duration-120",
                      active
                        ? "bg-surface-active font-medium text-ink-primary"
                        : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
                    ),
                  )
                  .on(
                    "click",
                    AgentScreenMsg.SelectedConversation({ conversationId: item.conversationId }),
                  )
                  .children(
                    h.span
                      .class("min-w-0 flex-1 truncate")
                      .children(item.title ?? t("agent.untitled")),
                    item.starred
                      ? icon(h, Star, { class: "size-3 shrink-0 fill-current text-warning-text" })
                      : undefined,
                  );
              }),
        );

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      h.header
        .class(
          "flex h-[44px] shrink-0 items-center justify-between gap-2 border-b-[0.5px] border-hairline bg-canvas px-2",
        )
        .children(
          h.div.class("flex min-w-0 items-center gap-1.5").children(
            SidebarDrawerTrigger(h, {
              key: "agent-sidebar-trigger",
              props: { desktopCollapsible: false },
            }),
            Button(h, {
              variant: "pill-ghost",
              size: "icon-pill",
              class: "tablet:hidden",
              onPress: AgentScreenMsg.ToggledHistoryDrawer(),
            })
              .attrs({
                "aria-label": t("agent.historyHeading"),
                "aria-controls": "agent-history-drawer",
                "aria-expanded": model.historyDrawerOpen ? "true" : "false",
              })
              .children(icon(h, PanelLeft)),
            h.h1
              .class("m-0 truncate pl-1.5 text-[13px] font-medium text-ink-primary")
              .children(t("agent.title")),
          ),
          Button(h, {
            variant: "pill-ghost",
            size: "pill",
            onPress: AgentScreenMsg.StartedNewChat(),
          }).children(icon(h, Plus), h.span.children(t("agent.newChat"))),
        ),
      AlertBanner(h, {
        message: alertText,
        onDismiss: model.errorBanner === null ? undefined : AgentScreenMsg.DismissedError(),
        class: "mx-2 mt-1.5",
      }),
      h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
        h.aside
          .attr("data-resize-continuous", "")
          .class(
            "peal-motion-pane hidden w-[var(--peal-agent-sidebar-width,244px)] max-w-[45%] shrink-0 flex-col border-r-[0.5px] border-hairline bg-canvas tablet:flex",
          )
          .children(
            h.div
              .class("flex h-9 items-center justify-between border-b-[0.5px] border-hairline px-3")
              .children(
                h.span
                  .class("text-[11px] font-medium text-ink-tertiary")
                  .children(t("agent.historyHeading")),
                h.span
                  .class("text-[11px] text-ink-tertiary tabular-nums")
                  .children(String(sortedHistory.length)),
              ),
            renderHistoryList(false),
          ),
        ResizeHandle(h, {
          cssVar: "--peal-agent-sidebar-width",
          storageKey: "peal.agentSidebarWidth",
          minWidth: 200,
          maxWidth: 380,
          defaultWidth: 244,
          growDirection: "right",
          label: t("nav.resizeHistory"),
          class: "hidden tablet:flex -mx-[3px]",
        }),
        Drawer(h, {
          key: "agent-mobile-history-drawer",
          props: { open: model.historyDrawerOpen, swipeDirection: "left" },
          onEmit: {
            RequestedOpen: () => undefined,
            RequestedClose: () => AgentScreenMsg.ClosedHistoryDrawer(),
            Snapped: () => undefined,
            Settled: () => undefined,
          },
          view: (drawer) =>
            drawer.portal(h.div)?.children(
              DrawerBackdrop(h, drawer),
              DrawerViewport(h, drawer, { side: "left" }).children(
                DrawerPopup(h, drawer, {
                  side: "left",
                  class: "w-[min(280px,86vw)] bg-canvas",
                })
                  .id("agent-history-drawer")
                  .children(
                    h.div
                      .class(
                        "flex h-11 shrink-0 items-center justify-between border-b-[0.5px] border-hairline px-3",
                      )
                      .children(
                        h.div
                          .class("flex items-center gap-2")
                          .children(
                            DrawerTitle(h, drawer, { class: "text-[13px]" }).children(
                              t("agent.historyHeading"),
                            ),
                            h.span
                              .class("text-[11px] text-ink-tertiary tabular-nums")
                              .children(String(sortedHistory.length)),
                          ),
                        Button(h, {
                          variant: "pill-ghost",
                          size: "icon-xs",
                          onPress: AgentScreenMsg.ClosedHistoryDrawer(),
                        })
                          .attr("aria-label", t("common.close"))
                          .children(icon(h, X, { class: "size-3.5" })),
                      ),
                    renderHistoryList(true),
                  ),
              ),
            ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
        }),
        h.div.class("flex min-h-0 min-w-0 flex-1 flex-col bg-canvas").children(
          model.selectedConversationId !== null
            ? AgentConversationPanel(h, {
                key: `agent-conv-${h.props.workspaceId}-${model.selectedConversationId}`,
                props: {
                  workspaceId: h.props.workspaceId,
                  userId: h.props.userId,
                  conversationId: model.selectedConversationId,
                  initialAwaitingReply:
                    model.newlyStartedConversationId === model.selectedConversationId,
                },
                onEmit: {
                  DeletedConversation: ({ conversationId }) =>
                    AgentScreenMsg.DeletedConversation({ conversationId }),
                  DomainDenied: ({ tag }) => AgentScreenMsg.DetectedDenial({ tag }),
                },
              })
            : h.div.class("flex min-h-0 flex-1 flex-col").children(
                h.div
                  .class(
                    "flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4",
                  )
                  .children(
                    Empty(h, {
                      illustration: EmptyAgentIllustration(h),
                      title: t("agent.emptyTitle"),
                      description: t("agent.emptyDescription"),
                    }),
                  ),
                h.form
                  .attrs({ novalidate: "" })
                  .class(
                    "shrink-0 border-t-[0.5px] border-hairline bg-canvas px-3 pt-2.5 " +
                      "pb-[calc(5.25rem+env(safe-area-inset-bottom))] tablet:pb-3",
                  )
                  .on("submit", AgentScreenMsg.SubmittedNewChat(), { preventDefault: true })
                  .children(
                    h.div.class("mx-auto flex max-w-2xl items-end gap-2").children(
                      h.textarea
                        .attrs({
                          name: "agent-new-chat-prompt",
                          rows: "2",
                          "aria-label": t("agent.promptLabel"),
                          placeholder: t("agent.promptPlaceholder"),
                          disabled: model.starting ? "" : undefined,
                        })
                        .props({ value: model.newDraft })
                        .class(
                          "min-w-0 flex-1 resize-none rounded-control border border-control bg-surface-subtle px-2.5 py-2 " +
                            "text-[13px] leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                            "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                            "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
                            "disabled:cursor-not-allowed disabled:opacity-50",
                        )
                        .on("input", (event) =>
                          AgentScreenMsg.NewDraftChanged({ value: event.value }),
                        )
                        .on(
                          "keydown",
                          ({ key, shift, composing }) =>
                            key === "Enter" && !shift && !composing
                              ? AgentScreenMsg.SubmittedNewChat()
                              : undefined,
                          { preventDefault: true },
                        ),
                      Button(h, {
                        variant: "default",
                        size: "sm",
                        loading: model.starting,
                        props: { type: "submit" },
                      }).children(icon(h, Send, { class: "size-3.5" }), t("agent.send")),
                    ),
                  ),
              ),
        ),
      ),
    );
  },
});
