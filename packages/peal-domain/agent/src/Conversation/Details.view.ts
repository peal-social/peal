import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Approval } from "../Approval/Change.ts";
import { useAssistant } from "../Permissions.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { MessageId } from "./Message.id.ts";
import { Picked } from "./SendMessage.command.ts";

const setApproval = (
  approvals: Readonly<Record<string, Approval>>,
  approvalId: string,
  change: (approval: Approval) => Approval,
): Record<string, Approval> => {
  const approval = approvals[approvalId];
  return approval === undefined
    ? { ...approvals }
    : { ...approvals, [approvalId]: change(approval) };
};

/** A conversation as its person reads it: see `Details`. */
export const DetailsState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  userId: Schema.NullOr(UserId),
  title: Schema.NullOr(Schema.String),
  starred: Schema.Boolean,
  messages: Schema.Array(
    Schema.Struct({
      messageId: MessageId,
      text: Schema.String,
      skills: Schema.Array(Picked),
      files: Schema.Array(MediaAssetId),
      at: Schema.DateTimeUtc,
    }),
  ),
  approvals: Schema.Record(Schema.String, Approval),
});
export type DetailsState = typeof DetailsState.Type;

/**
 * A conversation as its person reads it: its title and star, the messages
 * they wrote, and every change the agent asked for, with what it does and
 * where it stands. What the agent answered is read from its session, beside
 * this. Another person's conversation reads as none.
 */
export class Details extends Domain.View(
  "Details",
  {
    from: [Conversation],
    key: Conversation,
    middleware: [Session],
    rejects: [MissingPermission, ConversationNotFound],
    state: DetailsState,
    initial: {
      workspaceId: null,
      userId: null,
      title: null,
      starred: false,
      messages: [],
      approvals: {},
    },
    evolve: {
      ConversationStarted: (s, e) => ({ ...s, workspaceId: e.workspaceId, userId: e.userId }),
      MessageSent: (s, { _tag, ...message }, { at }) => ({
        ...s,
        messages: [...s.messages, { ...message, at }],
      }),
      ConversationNamed: (s, e) => ({ ...s, title: e.title }),
      ConversationStarred: (s, e) => ({ ...s, starred: e.starred }),
      ApprovalRequested: (s, e) => ({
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
      }),
      ApprovalPresented: (s, e) => ({
        ...s,
        approvals: setApproval(s.approvals, e.approvalId, (a) => ({
          ...a,
          status: "asked",
          summary: e.summary,
          digest: e.digest,
          until: e.until,
        })),
      }),
      ApprovalWithdrawn: (s, e) => ({
        ...s,
        approvals: setApproval(s.approvals, e.approvalId, (a) => ({ ...a, status: "withdrawn" })),
      }),
      ChangeApproved: (s, e) => ({
        ...s,
        approvals: setApproval(s.approvals, e.approvalId, (a) => ({ ...a, status: "approved" })),
      }),
      ChangeRejected: (s, e) => ({
        ...s,
        approvals: setApproval(s.approvals, e.approvalId, (a) => ({ ...a, status: "rejected" })),
      }),
      ApprovalExpired: (s, e) => ({
        ...s,
        approvals: setApproval(s.approvals, e.approvalId, (a) => ({ ...a, status: "expired" })),
      }),
      ApprovalSettled: (s, e) => ({
        ...s,
        approvals: setApproval(s.approvals, e.approvalId, (a) => ({
          ...a,
          status: "settled",
          outcome: e.outcome,
        })),
      }),
    },
  },
  {
    description:
      "One of your conversations: its title, your messages, and each change the agent asked for, with what it does and where it stands. Needs assistant:use.",
  },
) {}

/** Its person alone; anyone else reads none. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      const actor = yield* CurrentActor;
      if (
        state === null ||
        state.workspaceId === null ||
        actor._tag !== "Member" ||
        actor.userId !== state.userId ||
        actor.workspaceId !== state.workspaceId
      ) {
        return yield* ConversationNotFound.make();
      }
      yield* memberWith(useAssistant, state.workspaceId);
    }),
  ),
);
