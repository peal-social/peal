import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { memberInPerson } from "peal-domain-shared/Permission";
import { ApprovalId } from "../Approval/Approval.id.ts";
import { ApprovalExpired } from "../Approval/ApprovalExpired.event.ts";
import { ApprovalNotPending } from "../Approval/ApprovalNotPending.rejection.ts";
import {
  ApproveChange,
  ChangeApproved,
  DigestMismatch,
} from "../Approval/ApproveChange.command.ts";
import { type Approval, pending, type Status } from "../Approval/Change.ts";
import { ChangeConfirmed, ConfirmChange } from "../Approval/ConfirmChange.command.ts";
import { ExpireApproval } from "../Approval/ExpireApproval.command.ts";
import { ApprovalPresented, PresentApproval } from "../Approval/PresentApproval.command.ts";
import { ChangeRejected, RejectChange } from "../Approval/RejectChange.command.ts";
import { ApprovalRequested, RequestApproval } from "../Approval/RequestApproval.command.ts";
import { ApprovalSettled, SettleApproval } from "../Approval/SettleApproval.command.ts";
import { ApprovalWithdrawn, WithdrawApproval } from "../Approval/WithdrawApproval.command.ts";
import { approvalLifetime, emptyRetention, retention } from "../Limits.ts";
import { useAssistant } from "../Permissions.ts";
import { authorInPerson, authorOf } from "./Author.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNamed } from "./ConversationNamed.event.ts";
import { ConversationState, type Open } from "./ConversationState.ts";
import { ConversationDeleted, DeleteConversation } from "./DeleteConversation.command.ts";
import { ConversationErased, EraseConversation } from "./EraseConversation.command.ts";
import { ConversationExpired, ExpireConversation } from "./ExpireConversation.command.ts";
import { RenameConversation } from "./RenameConversation.command.ts";
import { MessageSent } from "./SendMessage.command.ts";
import { ConversationStarred, StarConversation } from "./StarConversation.command.ts";
import { ConversationStarted, StartConversation } from "./StartConversation.command.ts";
import { summaryOf } from "./Summary.ts";

const approvalIn = (state: ConversationState, approvalId: string): Approval | undefined =>
  state._tag === "Open" ? state.approvals[approvalId] : undefined;

const setApproval = (
  s: ConversationState,
  approvalId: string,
  change: (approval: Approval) => Approval,
) => {
  if (s._tag !== "Open") return s;
  const approval = s.approvals[approvalId];
  return approval === undefined
    ? s
    : { ...s, approvals: { ...s.approvals, [approvalId]: change(approval) } };
};

const statusOf = (
  s: ConversationState,
  events: ReadonlyArray<{ readonly _tag: string }>,
): Status => {
  const event = events.find(
    (e): e is ChangeApproved | ChangeRejected =>
      e._tag === "ChangeApproved" || e._tag === "ChangeRejected",
  );
  return event === undefined ? "expired" : (approvalIn(s, event.approvalId)?.status ?? "expired");
};

/** When a conversation is past its retention: a day after it started if nobody wrote, else 90 days after its last message. */
export const expiryOf = (open: Open): DateTime.Utc =>
  open.lastMessageAt === null
    ? DateTime.addDuration(open.startedAt, emptyRetention)
    : DateTime.addDuration(open.lastMessageAt, retention);

/**
 * One person's conversation with the agent, and the changes it asked them
 * to approve: theirs alone. A message is written through the `Messaging`
 * decision; everything else is decided here, one command at a time, so a
 * new message and an approval never both win.
 */
export class Conversation extends Domain.Aggregate("Conversation", {
  id: ConversationId,
  state: ConversationState,
  initial: { _tag: "Unstarted" },
  events: [MessageSent],
  commands: [
    StartConversation,
    RenameConversation,
    StarConversation,
    DeleteConversation,
    ExpireConversation,
    EraseConversation,
    RequestApproval,
    PresentApproval,
    WithdrawApproval,
    ApproveChange,
    RejectChange,
    ExpireApproval,
    ConfirmChange,
    SettleApproval,
  ],
  keyOf: (cmd) => cmd.conversationId,
  decide: {
    StartConversation: Effect.fn(function* (s, cmd) {
      const member = yield* memberInPerson(useAssistant, cmd.workspaceId);

      if (s._tag !== "Unstarted") return [];
      return [ConversationStarted.make({ workspaceId: cmd.workspaceId, userId: member.userId })];
    }),
    RenameConversation: Effect.fn(function* (s, cmd) {
      const { open } = yield* authorOf(s);

      return open.title === cmd.title && open.named
        ? []
        : [ConversationNamed.make({ title: cmd.title, named: true })];
    }),
    StarConversation: Effect.fn(function* (s, cmd) {
      const { open } = yield* authorInPerson(s);

      return open.starred === cmd.starred
        ? []
        : [ConversationStarred.make({ starred: cmd.starred })];
    }),
    DeleteConversation: Effect.fn(function* (s) {
      yield* authorInPerson(s);

      return [ConversationDeleted.make()];
    }),
    EraseConversation: (s) => (s._tag === "Open" ? [ConversationErased.make()] : []),
    ExpireConversation: (s, _, { now }) =>
      s._tag === "Open" && DateTime.isLessThanOrEqualTo(expiryOf(s), now)
        ? [ConversationExpired.make()]
        : [],
    RequestApproval: Effect.fn(function* (s, cmd, { commandId }) {
      yield* authorOf(s);

      if (approvalIn(s, commandId) !== undefined) return [];
      return [
        ApprovalRequested.make({ approvalId: ApprovalId.make(commandId), change: cmd.change }),
      ];
    }),
    PresentApproval: (s, cmd, { now }) =>
      approvalIn(s, cmd.approvalId)?.status === "requested"
        ? [
            ApprovalPresented.make({
              approvalId: cmd.approvalId,
              summary: cmd.summary,
              digest: cmd.digest,
              until: DateTime.addDuration(now, approvalLifetime),
            }),
          ]
        : [],
    WithdrawApproval: (s, cmd) =>
      approvalIn(s, cmd.approvalId)?.status === "requested"
        ? [ApprovalWithdrawn.make({ approvalId: cmd.approvalId, reason: cmd.reason })]
        : [],
    ApproveChange: Effect.fn(function* (s, cmd, { now }) {
      const { member } = yield* authorInPerson(s);
      const approval = approvalIn(s, cmd.approvalId);
      if (
        approval === undefined ||
        approval.status !== "asked" ||
        approval.until === null ||
        DateTime.isLessThanOrEqualTo(approval.until, now)
      ) {
        return yield* ApprovalNotPending.make();
      }
      if (approval.digest !== cmd.digest) return yield* DigestMismatch.make();

      return [
        ChangeApproved.make({ approvalId: cmd.approvalId, digest: cmd.digest, approvedBy: member }),
      ];
    }),
    RejectChange: Effect.fn(function* (s, cmd) {
      yield* authorInPerson(s);
      const approval = approvalIn(s, cmd.approvalId);
      if (approval === undefined || !pending(approval)) return yield* ApprovalNotPending.make();

      return [ChangeRejected.make({ approvalId: cmd.approvalId })];
    }),
    ExpireApproval: (s, cmd) => {
      const approval = approvalIn(s, cmd.approvalId);
      return approval !== undefined && pending(approval)
        ? [ApprovalExpired.make({ approvalId: cmd.approvalId, why: "lapsed" })]
        : [];
    },
    ConfirmChange: (s, cmd) => {
      const approval = approvalIn(s, cmd.approvalId);
      return approval?.status === "approved" && approval.confirmed === undefined
        ? [ChangeConfirmed.make({ approvalId: cmd.approvalId, version: cmd.version })]
        : [];
    },
    SettleApproval: (s, cmd) =>
      approvalIn(s, cmd.approvalId)?.status === "approved"
        ? [ApprovalSettled.make({ approvalId: cmd.approvalId, outcome: cmd.outcome })]
        : [],
  },
  evolve: {
    ConversationStarted: (_, e, { at }) => ({
      _tag: "Open" as const,
      workspaceId: e.workspaceId,
      userId: e.userId,
      title: null,
      named: false,
      starred: false,
      messages: 0,
      startedAt: at,
      lastMessageAt: null,
      approvals: {},
    }),
    MessageSent: (s, _, { at }) =>
      s._tag === "Open" ? { ...s, messages: s.messages + 1, lastMessageAt: at } : s,
    ConversationNamed: (s, e) => (s._tag === "Open" ? { ...s, title: e.title, named: e.named } : s),
    ConversationStarred: (s, e) => (s._tag === "Open" ? { ...s, starred: e.starred } : s),
    ConversationDeleted: (s) =>
      s._tag === "Open"
        ? { _tag: "Ended" as const, workspaceId: s.workspaceId, userId: s.userId }
        : s,
    ConversationExpired: (s) =>
      s._tag === "Open"
        ? { _tag: "Ended" as const, workspaceId: s.workspaceId, userId: s.userId }
        : s,
    ConversationErased: (s) =>
      s._tag === "Open"
        ? { _tag: "Ended" as const, workspaceId: s.workspaceId, userId: s.userId }
        : s,
    ApprovalRequested: (s, e) =>
      s._tag === "Open"
        ? {
            ...s,
            approvals: {
              ...s.approvals,
              [e.approvalId]: {
                change: e.change,
                status: "requested" as const,
                summary: null,
                digest: null,
                until: null,
                outcome: null,
              },
            },
          }
        : s,
    ApprovalPresented: (s, e) =>
      setApproval(s, e.approvalId, (a) => ({
        ...a,
        status: "asked",
        summary: e.summary,
        digest: e.digest,
        until: e.until,
      })),
    ApprovalWithdrawn: (s, e) =>
      setApproval(s, e.approvalId, (a) => ({ ...a, status: "withdrawn" })),
    ChangeApproved: (s, e) => setApproval(s, e.approvalId, (a) => ({ ...a, status: "approved" })),
    ChangeRejected: (s, e) => setApproval(s, e.approvalId, (a) => ({ ...a, status: "rejected" })),
    ApprovalExpired: (s, e) => setApproval(s, e.approvalId, (a) => ({ ...a, status: "expired" })),
    ChangeConfirmed: (s, e) =>
      setApproval(s, e.approvalId, (a) => ({ ...a, confirmed: e.version })),
    ApprovalSettled: (s, e) =>
      setApproval(s, e.approvalId, (a) => ({ ...a, status: "settled", outcome: e.outcome })),
  },
  reply: {
    StartConversation: (s) => summaryOf(s),
    RenameConversation: (s) => summaryOf(s),
    StarConversation: (s) => summaryOf(s),
    DeleteConversation: (s) => summaryOf(s),
    RequestApproval: (s, events) => {
      const asked = events.find((e) => e._tag === "ApprovalRequested");
      const ids = s._tag === "Open" ? Object.keys(s.approvals) : [];
      return {
        approvalId: ApprovalId.make(
          asked?._tag === "ApprovalRequested" ? asked.approvalId : (ids.at(-1) ?? ""),
        ),
      };
    },
    ApproveChange: (s, events) => ({ status: statusOf(s, events) }),
    RejectChange: (s, events) => ({ status: statusOf(s, events) }),
  },
}) {}
