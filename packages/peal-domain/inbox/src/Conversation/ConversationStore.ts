import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { afterEnd, cursorOf, newestFirst, type PageEnd } from "../Page.ts";
import { Platform } from "../Platform.ts";
import { conversationsKeptForDays } from "../SocialAccount/Mailbox.ts";
import { ConversationId } from "./Conversation.id.ts";
import { InboundAttachment } from "./RichPayload.ts";

/** Lifecycle status of a direct conversation in Peal (`active` or `archived`). */
export const ConversationStatus = Schema.Literals(["active", "archived"]);
export type ConversationStatus = typeof ConversationStatus.Type;

/** Someone in a conversation, as the platform shows them publicly. Nothing else is read or kept. */
export const Participant = Schema.Struct({
  platformId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
});
export type Participant = typeof Participant.Type;

/**
 * A conversation of a social account as its platform gave it: a fact the
 * collector read, never a decision of Peal's. `participants` are the
 * others (never the social account), `request` whether the platform holds it
 * as a request the account has not accepted, `revision` the platform's own
 * mark of its latest change (the collector reads back only those that
 * changed), and `lastFromOthersAt` when one of the others last wrote: what
 * opens the window to answer on Meta's platforms.
 */
export const ConversationFact = Schema.Struct({
  conversationId: ConversationId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformConversationId: Schema.String,
  participants: Schema.Array(Participant),
  status: Schema.optionalKey(ConversationStatus),
  request: Schema.Boolean,
  revision: Schema.NullOr(Schema.String),
  lastMessageAt: Schema.DateTimeUtc,
  lastFromOthersAt: Schema.NullOr(Schema.DateTimeUtc),
  /** When a whole listing of the social account's conversations first missed it; a second one deletes it. */
  unlistedAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Consecutive outbound messages sent since `lastFromOthersAt` (used to enforce TikTok's 10-message cap). */
  outboundSinceLastInbound: Schema.optionalKey(Schema.Int),
});
export type ConversationFact = typeof ConversationFact.Type;

/**
 * A message of a conversation as its platform gave it: the sender's id
 * there (null for the social account itself), its text, when it was sent, and
 * how many files it carried (never the files).
 */
export const MessageFact = Schema.Struct({
  conversationId: ConversationId,
  platformMessageId: Schema.String,
  fromSocialAccount: Schema.Boolean,
  senderId: Schema.NullOr(Schema.String),
  text: Schema.String,
  sentAt: Schema.DateTimeUtc,
  files: Schema.Int,
  attachments: InboundAttachment.pipe(Schema.Array, Schema.optionalKey),
});
export type MessageFact = typeof MessageFact.Type;

/** One conversation as a read of its social account found it. */
export interface ConversationRead {
  readonly conversation: Omit<
    ConversationFact,
    "unlistedAt" | "lastMessageAt" | "lastFromOthersAt" | "status"
  >;
  /** Whether its messages were read back whole: then a message it did not see is taken for deleted. */
  readonly complete: boolean;
  /** Every message the read saw, cleaned and bounded. */
  readonly messages: ReadonlyArray<Omit<MessageFact, "conversationId">>;
  /** The messages the platform said were deleted, by its ids. */
  readonly deleted: ReadonlyArray<string>;
}

/** One read of a social account's messages, as the collector writes it. */
export interface MailRead {
  readonly socialAccountId: SocialAccountId;
  readonly at: DateTime.Utc;
  /** When the social account's messages were turned on: only messages sent since are told as received. */
  readonly since: DateTime.Utc;
  /** Whether the listing of its conversations reached its end. */
  readonly listedWhole: boolean;
  readonly conversations: ReadonlyArray<ConversationRead>;
}

/** A conversation on its workspace's list: what it is, and whether a member read it since others last wrote. */
export const ConversationRow = Schema.Struct({
  conversationId: ConversationId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  participants: Schema.Array(Participant),
  status: Schema.optionalKey(ConversationStatus),
  request: Schema.Boolean,
  lastMessageAt: Schema.DateTimeUtc,
  lastFromOthersAt: Schema.NullOr(Schema.DateTimeUtc),
  readAt: Schema.NullOr(Schema.DateTimeUtc),
  unread: Schema.Boolean,
});
export type ConversationRow = typeof ConversationRow.Type;

/** Which of a workspace's conversations a page holds. */
export interface ConversationFilter {
  readonly socialAccountId?: SocialAccountId;
  readonly conversationId?: ConversationId;
  readonly platform?: Platform;
  readonly status?: ConversationStatus;
  readonly unread?: boolean;
  readonly updatedSince?: DateTime.Utc;
  readonly folder?: "inbox" | "requests";
  readonly q?: string;
  /** Composite `${platform}:${platformId}` keys to match conversation participants against (used for contact tag filtering). */
  readonly participantKeys?: ReadonlyArray<string>;
}

/** Per-social-account unread conversation count. */
export const UnreadCountByAccount = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Platform,
  count: Schema.Int,
});
export type UnreadCountByAccount = typeof UnreadCountByAccount.Type;

/** Workspace unread conversation counts, overall and per social account. */
export const UnreadCountResult = Schema.Struct({
  total: Schema.Int,
  bySocialAccount: Schema.Array(UnreadCountByAccount),
});
export type UnreadCountResult = typeof UnreadCountResult.Type;

/** Filter for unread conversation counts. */
export interface UnreadCountFilter {
  readonly socialAccountId?: SocialAccountId;
  readonly platform?: Platform;
}

/** A message on its conversation's page. */
export const MessageRow = Schema.Struct({
  platformMessageId: Schema.String,
  fromSocialAccount: Schema.Boolean,
  senderId: Schema.NullOr(Schema.String),
  text: Schema.String,
  sentAt: Schema.DateTimeUtc,
  files: Schema.Int,
  attachments: InboundAttachment.pipe(Schema.Array, Schema.optionalKey),
});
export type MessageRow = typeof MessageRow.Type;

/** How long a message, and a conversation once its last message, is kept. */
export const conversationsKeptFor = Duration.days(conversationsKeptForDays);

/**
 * The conversations of the workspaces' social accounts and their messages, as
 * the platforms gave them, outside the model. The server's messages sweep
 * writes it through the social accounts' gate; the `ConversationLookup`
 * middleware and the inbox's queries read it. Production keeps it in
 * Postgres; stories and tests in memory.
 *
 * Its contract, which every implementation keeps:
 *
 * - **One whole listing alone never deletes a conversation.** A listing
 *   that reached its end (`listedWhole`, and not empty) marks each kept
 *   conversation of the social account it did not list (`unlistedAt`), and
 *   deletes those a whole listing before missed too; a listing that
 *   stopped short deletes nothing; a conversation listed again is cleared.
 * - **Only a complete read of a conversation deletes a message it did not
 *   see.** A message the platform says was deleted (`deleted`, or taken
 *   back by an event: `takeBack`) goes at once.
 * - **Kept 30 days.** `purge` deletes the messages sent more than 30 days
 *   ago and the conversations whose last message is that old; a read never
 *   brings back a message older than that.
 * - **Departures delete at once.** `forgetSocialAccount` (its messages turned
 *   off, or it left) and `removeWorkspace` delete everything they name.
 * - **Nothing here reaches a log, a trace, an event or a payload.** Callers
 *   pass ids out of it, never text, names or senders.
 *
 * `write` answers the conversations in which others wrote a message, sent
 * since `since`, the store did not hold, and when the latest message of
 * the social account's conversations was sent.
 */
export class ConversationStore extends Context.Service<
  ConversationStore,
  {
    readonly write: (read: MailRead) => Effect.Effect<{
      readonly received: ReadonlyArray<ConversationId>;
      readonly lastMessageAt: DateTime.Utc | null;
    }>;
    /** The revision each kept conversation of the social account was read at, by the platform's id. */
    readonly revisions: (
      socialAccountId: SocialAccountId,
    ) => Effect.Effect<ReadonlyMap<string, string | null>>;
    readonly facts: (
      conversationId: ConversationId,
    ) => Effect.Effect<Option.Option<ConversationFact>>;
    readonly takeBack: (
      socialAccountId: SocialAccountId,
      platformMessageIds: ReadonlyArray<string>,
    ) => Effect.Effect<void>;
    readonly purge: (now: DateTime.Utc) => Effect.Effect<void>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
    /** A member read the conversation at `at` (the `Reading` projection). */
    readonly markRead: (conversationId: ConversationId, at: DateTime.Utc) => Effect.Effect<void>;
    /** Inserts or refreshes an outbound-initiated conversation before sending its opening message. */
    readonly upsertOutbound: (input: {
      readonly conversationId: ConversationId;
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly platform: Platform;
      readonly platformConversationId: string;
      readonly participants: ReadonlyArray<Participant>;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void>;
    /** Updates a conversation's status (`active` / `archived`). */
    readonly setStatus: (
      conversationId: ConversationId,
      status: ConversationStatus,
    ) => Effect.Effect<void>;
    /** Accepts a message request conversation (`request = false`). */
    readonly acceptRequest: (conversationId: ConversationId) => Effect.Effect<void>;
    /** Deletes a conversation and its messages from the inbox store. */
    readonly deleteConversation: (conversationId: ConversationId) => Effect.Effect<void>;
    /** Updates the text of a stored message after an in-place edit. */
    readonly updateMessageText: (
      conversationId: ConversationId,
      platformMessageId: string,
      text: string,
    ) => Effect.Effect<void>;
    /** One page of a workspace's conversations, latest message first: all, those of one social account, or the one `conversationId` names. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: ConversationFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ConversationRow>>;
    /** One page of a conversation's messages, latest first. */
    readonly messages: (
      conversationId: ConversationId,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<MessageRow>>;
    /** Reads one stored message fact by conversation and platform message id. */
    readonly message: (
      conversationId: ConversationId,
      platformMessageId: string,
    ) => Effect.Effect<Option.Option<MessageFact>>;
    /** Unread conversation counts across the workspace (optionally filtered by account or platform). */
    readonly unreadCount: (
      workspaceId: WorkspaceId,
      filter?: UnreadCountFilter,
    ) => Effect.Effect<UnreadCountResult>;
  }
>()("Peal/Inbox/ConversationStore") {}

const ms = DateTime.toEpochMillis;

/** The rows of a store in memory, to look at in tests. */
export interface ConversationRows {
  readonly conversations: Map<string, ConversationFact>;
  readonly messages: Map<string, MessageFact>;
  readonly reads: Map<string, DateTime.Utc>;
}

const keyOf = (conversationId: string, platformMessageId: string) =>
  `${conversationId}\u0000${platformMessageId}`;

/** A store in memory, for stories and tests. Returns the layer and its rows. */
export const memoryConversationStore = () => {
  const rows: ConversationRows = {
    conversations: new Map(),
    messages: new Map(),
    reads: new Map(),
  };
  const dropConversation = (conversationId: string) => {
    rows.conversations.delete(conversationId);
    rows.reads.delete(conversationId);
    for (const [key, message] of rows.messages)
      if (message.conversationId === conversationId) rows.messages.delete(key);
  };
  const latest = (conversationId: string, fromOthers: boolean): DateTime.Utc | null => {
    let found: DateTime.Utc | null = null;
    for (const message of rows.messages.values()) {
      if (message.conversationId !== conversationId || (fromOthers && message.fromSocialAccount))
        continue;
      if (found === null || ms(message.sentAt) > ms(found)) found = message.sentAt;
    }
    return found;
  };
  const rowOf = (fact: ConversationFact): ConversationRow => {
    const readAt = rows.reads.get(fact.conversationId) ?? null;
    return {
      conversationId: fact.conversationId,
      socialAccountId: fact.socialAccountId,
      platform: fact.platform,
      participants: fact.participants,
      status: fact.status ?? "active",
      request: fact.request,
      lastMessageAt: fact.lastMessageAt,
      lastFromOthersAt: fact.lastFromOthersAt,
      readAt,
      unread:
        fact.lastFromOthersAt !== null &&
        (readAt === null || ms(readAt) < ms(fact.lastFromOthersAt)),
    };
  };
  const layer = Layer.succeed(ConversationStore, {
    write: (read) =>
      Effect.sync(() => {
        const keptSince = ms(read.at) - Duration.toMillis(conversationsKeptFor);
        const received = new Set<ConversationId>();
        const listed = new Set<string>();
        for (const { conversation, complete, messages, deleted } of read.conversations) {
          const id = conversation.conversationId;
          listed.add(id);
          const before = rows.conversations.get(id);
          const seen = new Set<string>();
          for (const message of messages) {
            if (ms(message.sentAt) < keptSince) continue;
            seen.add(message.platformMessageId);
            const key = keyOf(id, message.platformMessageId);
            if (
              !rows.messages.has(key) &&
              !message.fromSocialAccount &&
              ms(message.sentAt) >= ms(read.since)
            ) {
              received.add(id);
            }
            rows.messages.set(key, { ...message, conversationId: id });
          }
          for (const platformMessageId of deleted)
            rows.messages.delete(keyOf(id, platformMessageId));
          if (complete) {
            for (const [key, message] of rows.messages) {
              if (message.conversationId === id && !seen.has(message.platformMessageId))
                rows.messages.delete(key);
            }
          }
          const last = latest(id, false);
          if (last === null && before === undefined) continue;
          rows.conversations.set(id, {
            ...conversation,
            status: before?.status ?? "active",
            lastMessageAt: last ?? before?.lastMessageAt ?? read.at,
            lastFromOthersAt: latest(id, true) ?? before?.lastFromOthersAt ?? null,
            unlistedAt: null,
          });
        }
        if (read.listedWhole && read.conversations.length > 0) {
          for (const [id, fact] of rows.conversations) {
            if (fact.socialAccountId !== read.socialAccountId || listed.has(id)) continue;
            if (fact.unlistedAt === null)
              rows.conversations.set(id, { ...fact, unlistedAt: read.at });
            else dropConversation(id);
          }
        }
        let lastMessageAt: DateTime.Utc | null = null;
        for (const fact of rows.conversations.values()) {
          if (fact.socialAccountId !== read.socialAccountId) continue;
          if (lastMessageAt === null || ms(fact.lastMessageAt) > ms(lastMessageAt))
            lastMessageAt = fact.lastMessageAt;
        }
        return { received: [...received], lastMessageAt };
      }),
    revisions: (socialAccountId) =>
      Effect.sync(() => {
        const found = new Map<string, string | null>();
        for (const fact of rows.conversations.values()) {
          if (fact.socialAccountId === socialAccountId)
            found.set(fact.platformConversationId, fact.revision);
        }
        return found;
      }),
    facts: (conversationId) =>
      Effect.sync(() => {
        const fact = rows.conversations.get(conversationId);
        if (fact === undefined) return Option.none();
        if (fact.platform !== "tiktok" || fact.lastFromOthersAt === null) {
          return Option.some(fact);
        }
        const since = ms(fact.lastFromOthersAt);
        let outboundSinceLastInbound = 0;
        for (const message of rows.messages.values()) {
          if (
            message.conversationId === conversationId &&
            message.fromSocialAccount &&
            ms(message.sentAt) >= since
          ) {
            outboundSinceLastInbound += 1;
          }
        }
        return Option.some({ ...fact, outboundSinceLastInbound });
      }),
    takeBack: (socialAccountId, platformMessageIds) =>
      Effect.sync(() => {
        const wanted = new Set(platformMessageIds);
        for (const [key, message] of rows.messages) {
          const fact = rows.conversations.get(message.conversationId);
          if (fact?.socialAccountId === socialAccountId && wanted.has(message.platformMessageId))
            rows.messages.delete(key);
        }
      }),
    purge: (now) =>
      Effect.sync(() => {
        const keptSince = ms(now) - Duration.toMillis(conversationsKeptFor);
        for (const [key, message] of rows.messages)
          if (ms(message.sentAt) < keptSince) rows.messages.delete(key);
        for (const [id, fact] of rows.conversations)
          if (ms(fact.lastMessageAt) < keptSince) dropConversation(id);
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        for (const [id, fact] of rows.conversations)
          if (fact.socialAccountId === socialAccountId) dropConversation(id);
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, fact] of rows.conversations)
          if (fact.workspaceId === workspaceId) dropConversation(id);
      }),
    markRead: (conversationId, at) =>
      Effect.sync(() => {
        const before = rows.reads.get(conversationId);
        if (before === undefined || ms(before) < ms(at)) rows.reads.set(conversationId, at);
      }),
    upsertOutbound: (input) =>
      Effect.sync(() => {
        const before = rows.conversations.get(input.conversationId);
        rows.conversations.set(input.conversationId, {
          conversationId: input.conversationId,
          workspaceId: input.workspaceId,
          socialAccountId: input.socialAccountId,
          platform: input.platform,
          platformConversationId: input.platformConversationId,
          participants: before?.participants.length ? before.participants : [...input.participants],
          status: "active",
          request: false,
          revision: before?.revision ?? null,
          lastMessageAt:
            before !== undefined && ms(before.lastMessageAt) > ms(input.at)
              ? before.lastMessageAt
              : input.at,
          lastFromOthersAt: before?.lastFromOthersAt ?? null,
          unlistedAt: null,
        });
      }),
    setStatus: (conversationId, status) =>
      Effect.sync(() => {
        const before = rows.conversations.get(conversationId);
        if (before !== undefined) {
          rows.conversations.set(conversationId, { ...before, status });
        }
      }),
    acceptRequest: (conversationId) =>
      Effect.sync(() => {
        const before = rows.conversations.get(conversationId);
        if (before !== undefined) {
          rows.conversations.set(conversationId, { ...before, request: false });
        }
      }),
    deleteConversation: (conversationId) =>
      Effect.sync(() => {
        dropConversation(conversationId);
      }),
    updateMessageText: (conversationId, platformMessageId, text) =>
      Effect.sync(() => {
        const key = keyOf(conversationId, platformMessageId);
        const before = rows.messages.get(key);
        if (before !== undefined) {
          rows.messages.set(key, { ...before, text });
        }
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const needle = filter.q?.trim().toLowerCase();
        const matchesQuery = (fact: ConversationFact): boolean => {
          if (needle === undefined || needle === "") return true;
          if (
            fact.participants.some(
              (p) =>
                p.handle.toLowerCase().includes(needle) ||
                (p.displayName?.toLowerCase().includes(needle) ?? false) ||
                p.platformId.toLowerCase().includes(needle),
            )
          ) {
            return true;
          }
          for (const msg of rows.messages.values()) {
            if (
              msg.conversationId === fact.conversationId &&
              msg.text.toLowerCase().includes(needle)
            ) {
              return true;
            }
          }
          return false;
        };
        const all = rows.conversations
          .values()
          .filter(
            (fact) =>
              fact.workspaceId === workspaceId &&
              (filter.socialAccountId === undefined ||
                fact.socialAccountId === filter.socialAccountId) &&
              (filter.conversationId === undefined ||
                fact.conversationId === filter.conversationId) &&
              (filter.platform === undefined || fact.platform === filter.platform) &&
              (filter.status === undefined || (fact.status ?? "active") === filter.status) &&
              (filter.updatedSince === undefined ||
                ms(fact.lastMessageAt) >= ms(filter.updatedSince)) &&
              (filter.folder === undefined ||
                (filter.folder === "requests" ? fact.request : !fact.request)) &&
              (filter.participantKeys === undefined ||
                fact.participants.some((p) =>
                  filter.participantKeys!.includes(`${fact.platform}:${p.platformId}`),
                )) &&
              matchesQuery(fact),
          )
          .map((fact) => ({ at: fact.lastMessageAt, id: fact.conversationId, row: rowOf(fact) }))
          .filter((entry) => filter.unread === undefined || entry.row.unread === filter.unread)
          .toArray()
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, { onNone: () => true, onSome: (end) => afterEnd(end)(entry) }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((entry) => entry.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    unreadCount: (workspaceId, filter = {}) =>
      Effect.sync(() => {
        const counts = new Map<
          SocialAccountId,
          { readonly socialAccountId: SocialAccountId; readonly platform: Platform; count: number }
        >();
        let total = 0;
        for (const fact of rows.conversations.values()) {
          if (fact.workspaceId !== workspaceId) continue;
          if ((fact.status ?? "active") !== "active") continue;
          if (
            filter.socialAccountId !== undefined &&
            fact.socialAccountId !== filter.socialAccountId
          )
            continue;
          if (filter.platform !== undefined && fact.platform !== filter.platform) continue;
          const row = rowOf(fact);
          if (!row.unread) continue;
          total += 1;
          const existing = counts.get(fact.socialAccountId);
          if (existing !== undefined) {
            existing.count += 1;
          } else {
            counts.set(fact.socialAccountId, {
              socialAccountId: fact.socialAccountId,
              platform: fact.platform,
              count: 1,
            });
          }
        }
        return {
          total,
          bySocialAccount: [...counts.values()].toSorted((a, b) =>
            a.socialAccountId.localeCompare(b.socialAccountId),
          ),
        };
      }),
    messages: (conversationId, page) =>
      Effect.sync(() => {
        const all = rows.messages
          .values()
          .filter((message) => message.conversationId === conversationId)
          .map((message) => ({
            at: message.sentAt,
            id: message.platformMessageId,
            row: {
              platformMessageId: message.platformMessageId,
              fromSocialAccount: message.fromSocialAccount,
              senderId: message.senderId,
              text: message.text,
              sentAt: message.sentAt,
              files: message.files,
              ...(message.attachments === undefined ? {} : { attachments: message.attachments }),
            },
          }))
          .toArray()
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, { onNone: () => true, onSome: (end) => afterEnd(end)(entry) }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((entry) => entry.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    message: (conversationId, platformMessageId) =>
      Effect.sync(() =>
        Option.fromUndefinedOr(rows.messages.get(keyOf(conversationId, platformMessageId))),
      ),
  });
  return { layer, rows };
};
