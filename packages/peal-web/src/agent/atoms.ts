import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { ApprovalId } from "peal-domain-agent/Approval/Approval.id";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { MessageId } from "peal-domain-agent/Conversation/Message.id";
import { DeskId } from "peal-domain-agent/Desk.id";
import { SkillId } from "peal-domain-agent/Skill/Skill";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { deskOf } from "#agent/ids.ts";
import { readTranscript } from "#agent/transcript.ts";
import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { AgentApi, inWorkspace } from "#api/domain.ts";

// The agent model as its screens read and change it: the person's
// conversations (`History`), one conversation (`Details`, beside its
// session's transcript), and the commands that start, write in, name,
// star and delete one, and answer the changes it asks for. A command
// passes the keys of what it changes, so the views it touches read again.

/** Refreshes the person's list of conversations in a workspace. */
export const chatsChanged = (workspaceId: string): readonly string[] => [
  `agent-chats:${workspaceId}`,
];

/** Refreshes one conversation: its details and its transcript. */
export const chatChanged = (
  workspaceId: string,
  conversationId: string
): readonly string[] => [`agent-chat:${workspaceId}:${conversationId}`];

/** The key of a person's list in a workspace: `<workspaceId> <userId>`. */
export const historyKey = (workspaceId: string, userId: string): string =>
  `${workspaceId} ${userId}`;

/** The key of one conversation: `<workspaceId> <conversationId>`. */
export const chatKey = (workspaceId: string, conversationId: string): string =>
  `${workspaceId} ${conversationId}`;

const split = (key: string): readonly [string, string] => {
  const [first = "", second = ""] = key.split(" ");

  return [first, second];
};

/** The person's conversations in a workspace, the latest written in first. */
export const historyAtom = Atom.family((key: string) => {
  const [workspaceId, userId] = split(key);
  const desk = DeskId.make(deskOf(workspaceId, userId));

  return liveView({
    follow: Stream.unwrap(
      AgentApi.Client.pipe(
        Effect.map((agent) =>
          agent.History.watch(desk, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: chatsChanged(workspaceId),
    read: AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        agent.History.get(desk, inWorkspace(workspaceId))
      )
    ),
  });
});

/** One conversation: its title, star, the person's messages and its changes. */
export const detailsAtom = Atom.family((key: string) => {
  const [workspaceId, id] = split(key);
  const conversationId = ConversationId.make(id);

  return liveView({
    follow: Stream.unwrap(
      AgentApi.Client.pipe(
        Effect.map((agent) =>
          agent.Details.watch(conversationId, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: chatChanged(workspaceId, id),
    read: AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        agent.Details.get(conversationId, inWorkspace(workspaceId))
      )
    ),
  });
});

/** What the agent wrote in one conversation, read again while it works. */
export const transcriptAtom = Atom.family((key: string) => {
  const [workspaceId, conversationId] = split(key);

  return domainRuntime
    .atom(readTranscript(workspaceId, conversationId))
    .pipe(Atom.withReactivity(chatChanged(workspaceId, conversationId)));
});

/** What a message sends. */
export interface Outgoing {
  readonly workspaceId: string;
  readonly userId: string;
  readonly conversationId: string;
  /** Made once per message, and kept for its retries. */
  readonly messageId: string;
  /** Whether the conversation must be started first (a new one). */
  readonly start: boolean;
  readonly text: string;
  readonly skillIds: readonly string[];
}

/**
 * Writes to the agent: starts the conversation first when it is new, then
 * sends the message. Each command's id comes from the message's, so a
 * retry of the same message starts and writes nothing twice. The model
 * answers at once; the agent writes later, in the transcript.
 */
export const sendMessage = domainRuntime.fn((message: Outgoing) =>
  AgentApi.Client.pipe(
    Effect.flatMap((agent) => {
      const workspaceId = WorkspaceId.make(message.workspaceId);
      const conversationId = ConversationId.make(message.conversationId);
      const options = inWorkspace(message.workspaceId);

      const start = message.start
        ? sendOnce(
            (commandId) =>
              agent.StartConversation(
                { conversationId, workspaceId },
                { ...options, commandId }
              ),
            `start:${message.conversationId}`
          ).pipe(Effect.asVoid)
        : Effect.void;

      return start.pipe(
        Effect.andThen(
          sendOnce(
            (commandId) =>
              agent.SendMessage(
                {
                  conversationId,
                  files: [],
                  messageId: MessageId.make(message.messageId),
                  skillIds: message.skillIds.map((id) => SkillId.make(id)),
                  text: message.text,
                  userId: UserId.make(message.userId),
                  workspaceId,
                },
                { ...options, commandId }
              ),
            `send:${message.messageId}`
          )
        )
      );
    })
  ).pipe(
    Reactivity.mutation([
      ...chatsChanged(message.workspaceId),
      ...chatChanged(message.workspaceId, message.conversationId),
    ])
  )
);

/** A command on one conversation, and the keys it refreshes. */
interface OnChat {
  readonly workspaceId: string;
  readonly conversationId: string;
  readonly commandId?: string;
}

const onChat = (input: OnChat) => ({
  conversationId: ConversationId.make(input.conversationId),
  keys: [
    ...chatsChanged(input.workspaceId),
    ...chatChanged(input.workspaceId, input.conversationId),
  ],
  options: inWorkspace(input.workspaceId),
});

/** Names a conversation. */
export const renameChat = domainRuntime.fn(
  (input: OnChat & { readonly title: string }) => {
    const { conversationId, keys, options } = onChat(input);

    return AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        sendOnce(
          (commandId) =>
            agent.RenameConversation(
              { conversationId, title: input.title },
              { ...options, commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(keys));
  }
);

/** Stars a conversation, or takes its star off. */
export const starChat = domainRuntime.fn(
  (input: OnChat & { readonly starred: boolean }) => {
    const { conversationId, keys, options } = onChat(input);

    return AgentApi.Client.pipe(
      Effect.flatMap((agent) =>
        sendOnce(
          (commandId) =>
            agent.StarConversation(
              { conversationId, starred: input.starred },
              { ...options, commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(keys));
  }
);

/** Deletes a conversation for good. */
export const deleteChat = domainRuntime.fn((input: OnChat) => {
  const { conversationId, options } = onChat(input);

  // Only the list: the conversation's own views would be read again, and
  // answer that it is gone.
  return AgentApi.Client.pipe(
    Effect.flatMap((agent) =>
      sendOnce(
        (commandId) =>
          agent.DeleteConversation(
            { conversationId },
            { ...options, commandId }
          ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(chatsChanged(input.workspaceId)));
});

/** An answer to a change the agent asked for. */
export interface ChangeAnswer extends OnChat {
  readonly approvalId: string;
  /** Approve it as shown (its digest), or decline it (null). */
  readonly digest: string | null;
}

/**
 * Approves a change exactly as it was shown (its digest), or declines it.
 * The change is made next, by the server, as the person: the answer says
 * only where the change stands.
 */
export const answerChange = domainRuntime.fn((input: ChangeAnswer) => {
  const { conversationId, keys, options } = onChat(input);
  const approvalId = ApprovalId.make(input.approvalId);
  const { digest } = input;

  return AgentApi.Client.pipe(
    Effect.flatMap((agent) =>
      sendOnce(
        (commandId) =>
          digest === null
            ? agent.RejectChange(
                { approvalId, conversationId },
                { ...options, commandId }
              )
            : agent.ApproveChange(
                { approvalId, conversationId, digest },
                { ...options, commandId }
              ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(keys));
});
