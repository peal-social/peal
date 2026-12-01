import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import type { ModerationAction } from "peal-domain-inbox/Platform";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { InboxApi, inWorkspace, SocialAccountsApi } from "#api/domain.ts";
import { threadsInput } from "#inbox/inbox-query.ts";
import type { ThreadFilter } from "#inbox/inbox-query.ts";

// The inbox model as the screens read and change it: the workspace's
// threads (a post's comments on one social account), each thread's
// comments with how the workspace dealt with each, the conversations of
// the accounts whose messages are on and their messages, and the two
// switches. Lists are pages read once, and again after each change this
// tab makes (`keys`) or while the tab is visible; how a comment, a
// private reply or a conversation's sent messages stand is a live view.
// Every command is sent once with its own command id (`sendOnce`).

/** What reads a workspace's list of threads again. */
export const threadsChanged = (workspaceId: string): readonly string[] => [
  `inbox:${workspaceId}`,
];

/** What reads one thread's comments again. */
export const threadChanged = (threadId: string): readonly string[] => [
  `inbox-thread:${threadId}`,
];

/** What reads a thread and its workspace's list again once a change lands. */
export const inboxChanged = (
  workspaceId: string,
  threadId: string
): readonly string[] => [
  ...threadsChanged(workspaceId),
  ...threadChanged(threadId),
];

/** What reads a workspace's conversations again. */
export const conversationsChanged = (
  workspaceId: string
): readonly string[] => [`inbox-messages:${workspaceId}`];

/** What reads a conversation and its workspace's list again. */
export const conversationChanged = (
  workspaceId: string,
  conversationId: string
): readonly string[] => [
  ...conversationsChanged(workspaceId),
  `inbox-conversation:${conversationId}`,
];

/** What reads the direct messages' settings again. */
export const messageSettingsChanged = (
  workspaceId: string
): readonly string[] => [
  `inbox-message-settings:${workspaceId}`,
  ...conversationsChanged(workspaceId),
];

/** A page's call options: its workspace, and where the page before ended. */
const pageOptions = (workspaceId: string, after: string) =>
  after === ""
    ? inWorkspace(workspaceId)
    : { ...inWorkspace(workspaceId), after };

// Atom families take one string: ids hold no space, and a cursor comes
// last, as the server alone knows what it holds.
const partsOf = (key: string, count: number): readonly string[] => {
  const parts = key.split(" ");

  return [...parts.slice(0, count - 1), parts.slice(count - 1).join(" ")];
};

/**
 * A page of the workspace's threads the filter keeps, newest post first,
 * filtered by the server; `after` null for the first.
 */
export const threadsPage = (
  workspaceId: string,
  filter: ThreadFilter,
  after: string | null
) =>
  threadPages(
    `${workspaceId} ${filter.channelId ?? "-"} ${filter.unanswered ? "waiting" : "all"} ${after ?? ""}`
  );

const threadPages = Atom.family((key: string) => {
  const [workspaceId = "", channel = "-", status = "all", after = ""] = partsOf(
    key,
    4
  );

  const filter: ThreadFilter = {
    channelId: channel === "-" ? null : channel,
    unanswered: status === "waiting",
  };

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Threads(threadsInput(filter), pageOptions(workspaceId, after))
        )
      )
    )
    .pipe(Atom.withReactivity(threadsChanged(workspaceId)));
});

/** One thread of the workspace, by its id: none when it is not the workspace's. */
export const threadAtom = Atom.family((key: string) => {
  const [workspaceId = "", threadId = ""] = partsOf(key, 2);

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Threads(
            { threadId: ThreadId.make(threadId) },
            inWorkspace(workspaceId)
          )
        ),
        Effect.map((page) => page.entries[0] ?? null)
      )
    )
    .pipe(Atom.withReactivity(inboxChanged(workspaceId, threadId)));
});

/** One conversation of the workspace, by its id: none when it is not the workspace's. */
export const conversationAtom = Atom.family((key: string) => {
  const [workspaceId = "", conversationId = ""] = partsOf(key, 2);

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Conversations(
            { conversationId: ConversationId.make(conversationId) },
            inWorkspace(workspaceId)
          )
        ),
        Effect.map((page) => page.entries[0] ?? null)
      )
    )
    .pipe(
      Atom.withReactivity(conversationChanged(workspaceId, conversationId))
    );
});

/**
 * What the inbox can do for one social account now (answer, hide, delete,
 * a private reply, messages), each `available`, `reconnect` or
 * `unsupported`: what the screens offer before a member writes.
 */
export const abilitiesAtom = Atom.family((key: string) => {
  const [workspaceId = "", socialAccountId = ""] = partsOf(key, 2);

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Abilities(
            { socialAccountId: SocialAccountId.make(socialAccountId) },
            inWorkspace(workspaceId)
          )
        )
      )
    )
    .pipe(Atom.withReactivity(messageSettingsChanged(workspaceId)));
});

/** The key of a workspace's item atoms: `threadAtom`, `conversationAtom`, `abilitiesAtom`. */
export const itemKey = (workspaceId: string, id: string): string =>
  `${workspaceId} ${id}`;

/** A page of one thread's comments, newest first. */
export const commentsPage = (
  workspaceId: string,
  threadId: string,
  after: string | null
) => commentPages(`${workspaceId} ${threadId} ${after ?? ""}`);

const commentPages = Atom.family((key: string) => {
  const [workspaceId = "", threadId = "", after = ""] = partsOf(key, 3);

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Comments(
            { threadId: ThreadId.make(threadId) },
            pageOptions(workspaceId, after)
          )
        )
      )
    )
    .pipe(Atom.withReactivity(inboxChanged(workspaceId, threadId)));
});

/**
 * How the workspace dealt with one comment, live: archived or not, and
 * each reply with where it stands. A comment nobody acted on is refused
 * as not found, which the screen reads as no reply.
 */
export const handlingAtom = Atom.family((key: string) => {
  const [workspaceId = "", threadId = "", commentId = ""] = partsOf(key, 3);
  const comment = CommentId.make(commentId);

  return liveView({
    follow: Stream.unwrap(
      InboxApi.Client.pipe(
        Effect.map((inbox) =>
          inbox.Handling.watch(comment, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: inboxChanged(workspaceId, threadId),
    read: InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        inbox.Handling.get(comment, inWorkspace(workspaceId))
      )
    ),
  });
});

/** The key of a comment's views. */
export const commentKey = (
  workspaceId: string,
  threadId: string,
  commentId: string
): string => `${workspaceId} ${threadId} ${commentId}`;

/** The private replies sent to a comment's author, live (messages:read). */
export const privateRepliesAtom = Atom.family((key: string) => {
  const [workspaceId = "", threadId = "", commentId = ""] = partsOf(key, 3);
  const comment = CommentId.make(commentId);

  return liveView({
    follow: Stream.unwrap(
      InboxApi.Client.pipe(
        Effect.map((inbox) =>
          inbox.PrivateReplies.watch(comment, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: inboxChanged(workspaceId, threadId),
    read: InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        inbox.PrivateReplies.get(comment, inWorkspace(workspaceId))
      )
    ),
  });
});

/** A page of the workspace's conversations, latest message first. */
export const conversationsPage = (workspaceId: string, after: string | null) =>
  conversationPages(`${workspaceId} ${after ?? ""}`);

const conversationPages = Atom.family((key: string) => {
  const [workspaceId = "", after = ""] = partsOf(key, 2);

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Conversations({}, pageOptions(workspaceId, after))
        )
      )
    )
    .pipe(Atom.withReactivity(conversationsChanged(workspaceId)));
});

/** A page of one conversation's messages, latest first. */
export const messagesPage = (
  workspaceId: string,
  conversationId: string,
  after: string | null
) => messagePages(`${workspaceId} ${conversationId} ${after ?? ""}`);

const messagePages = Atom.family((key: string) => {
  const [workspaceId = "", conversationId = "", after = ""] = partsOf(key, 3);

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Messages(
            { conversationId: ConversationId.make(conversationId) },
            pageOptions(workspaceId, after)
          )
        )
      )
    )
    .pipe(
      Atom.withReactivity(conversationChanged(workspaceId, conversationId))
    );
});

/** The messages the workspace sent in a conversation, and when it was last read, live. */
export const outboxAtom = Atom.family((key: string) => {
  const [workspaceId = "", conversationId = ""] = partsOf(key, 2);
  const conversation = ConversationId.make(conversationId);

  return liveView({
    follow: Stream.unwrap(
      InboxApi.Client.pipe(
        Effect.map((inbox) =>
          inbox.Outbox.watch(conversation, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: conversationChanged(workspaceId, conversationId),
    read: InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        inbox.Outbox.get(conversation, inWorkspace(workspaceId))
      )
    ),
  });
});

/** Whether a social account's messages are on, live. */
export const messagingAtom = Atom.family((key: string) => {
  const [workspaceId = "", socialAccountId = ""] = partsOf(key, 2);
  const account = SocialAccountId.make(socialAccountId);

  return liveView({
    follow: Stream.unwrap(
      InboxApi.Client.pipe(
        Effect.map((inbox) =>
          inbox.Messaging.watch(account, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: messageSettingsChanged(workspaceId),
    read: InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        inbox.Messaging.get(account, inWorkspace(workspaceId))
      )
    ),
  });
});

/** The applications the workspace let read and send its messages, live (messages:manage). */
export const applicationsAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      InboxApi.Client.pipe(
        Effect.map((inbox) =>
          inbox.Applications.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: messageSettingsChanged(workspaceId),
    read: InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        inbox.Applications.get(key, inWorkspace(workspaceId))
      )
    ),
  });
});

/**
 * The workspace's social accounts (the social accounts model's roster,
 * live): what names an inbox's thread or conversation, and the accounts
 * whose messages may be turned on.
 */
export const accountsAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      SocialAccountsApi.Client.pipe(
        Effect.map((accounts) =>
          accounts.Roster.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: messageSettingsChanged(workspaceId),
    read: SocialAccountsApi.Client.pipe(
      Effect.flatMap((accounts) =>
        accounts.Roster.get(key, inWorkspace(workspaceId))
      )
    ),
  });
});

/** What every command of a comment names: its workspace and thread, and the command id to send again with. */
interface CommentCall {
  readonly workspaceId: string;
  readonly threadId: string;
  readonly commentId: string;
  readonly commandId?: string;
}

/** Answers a comment in public, sent once. */
export const replyToComment = domainRuntime.fn(
  (input: CommentCall & { readonly text: string }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ReplyToComment(
              { commentId: CommentId.make(input.commentId), text: input.text },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(inboxChanged(input.workspaceId, input.threadId)))
);

/** Says what a member found on the platform for a reply in doubt. */
export const confirmReply = domainRuntime.fn(
  (
    input: CommentCall & { readonly replyId: string; readonly found: boolean }
  ) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ConfirmReply(
              {
                commentId: CommentId.make(input.commentId),
                found: input.found,
                replyId: ReplyId.make(input.replyId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(inboxChanged(input.workspaceId, input.threadId)))
);

/** Sets a comment aside (`archived`: it needs no answer), or brings it back. */
export const archiveComment = domainRuntime.fn(
  (input: CommentCall & { readonly archived: boolean }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce((commandId) => {
          const options = { ...inWorkspace(input.workspaceId), commandId };
          const commentId = CommentId.make(input.commentId);

          return input.archived
            ? inbox.ArchiveComment({ commentId }, options)
            : inbox.OpenComment({ commentId }, options);
        }, input.commandId)
      )
    ).pipe(Reactivity.mutation(inboxChanged(input.workspaceId, input.threadId)))
);

/** Hides someone's comment, shows it again, or deletes it, where the platform lets the account. */
export const moderateComment = domainRuntime.fn(
  (input: CommentCall & { readonly action: ModerationAction }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ModerateComment(
              {
                action: input.action,
                commentId: CommentId.make(input.commentId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(inboxChanged(input.workspaceId, input.threadId)))
);

/** Answers a comment's author in private, once (messages:send). */
export const replyPrivately = domainRuntime.fn(
  (input: CommentCall & { readonly text: string }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ReplyPrivately(
              { commentId: CommentId.make(input.commentId), text: input.text },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(inboxChanged(input.workspaceId, input.threadId)))
);

/** Says what a member found for a private reply in doubt. */
export const confirmPrivateReply = domainRuntime.fn(
  (
    input: CommentCall & { readonly replyId: string; readonly found: boolean }
  ) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ConfirmPrivateReply(
              {
                commentId: CommentId.make(input.commentId),
                found: input.found,
                replyId: ReplyId.make(input.replyId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(inboxChanged(input.workspaceId, input.threadId)))
);

/** What every command of a conversation names. */
interface ConversationCall {
  readonly workspaceId: string;
  readonly conversationId: string;
  readonly commandId?: string;
}

/** Sends a direct message in a conversation, once (messages:send). */
export const sendMessage = domainRuntime.fn(
  (input: ConversationCall & { readonly text: string }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.SendMessage(
              {
                conversationId: ConversationId.make(input.conversationId),
                text: input.text,
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(
      Reactivity.mutation(
        conversationChanged(input.workspaceId, input.conversationId)
      )
    )
);

/** Says what a member found for a message in doubt. */
export const confirmMessage = domainRuntime.fn(
  (
    input: ConversationCall & {
      readonly messageId: string;
      readonly found: boolean;
    }
  ) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ConfirmMessage(
              {
                conversationId: ConversationId.make(input.conversationId),
                found: input.found,
                messageId: MessageId.make(input.messageId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(
      Reactivity.mutation(
        conversationChanged(input.workspaceId, input.conversationId)
      )
    )
);

/** Marks a conversation read in Peal, until someone writes in it again. */
export const markConversationRead = domainRuntime.fn(
  (input: ConversationCall) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.MarkConversationRead(
              { conversationId: ConversationId.make(input.conversationId) },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(
      Reactivity.mutation(
        conversationChanged(input.workspaceId, input.conversationId)
      )
    )
);

/** Turns a social account's messages on or off (messages:manage, in person). */
export const switchMessages = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly socialAccountId: string;
    readonly on: boolean;
    readonly commandId?: string;
  }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce((commandId) => {
          const options = { ...inWorkspace(input.workspaceId), commandId };
          const socialAccountId = SocialAccountId.make(input.socialAccountId);

          return input.on
            ? inbox.TurnOnMessages(
                {
                  socialAccountId,
                  workspaceId: WorkspaceId.make(input.workspaceId),
                },
                options
              )
            : inbox.TurnOffMessages({ socialAccountId }, options);
        }, input.commandId)
      )
    ).pipe(Reactivity.mutation(messageSettingsChanged(input.workspaceId)))
);

/** Lets an application read and send the workspace's messages, or takes it back. */
export const allowApplication = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly clientId: string;
    readonly allowed: boolean;
    readonly commandId?: string;
  }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce((commandId) => {
          const options = { ...inWorkspace(input.workspaceId), commandId };

          const call = {
            clientId: input.clientId,
            workspaceId: WorkspaceId.make(input.workspaceId),
          };

          return input.allowed
            ? inbox.AllowApplication(call, options)
            : inbox.DisallowApplication(call, options);
        }, input.commandId)
      )
    ).pipe(Reactivity.mutation(messageSettingsChanged(input.workspaceId)))
);
