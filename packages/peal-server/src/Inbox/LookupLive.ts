import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { Facts, type Standing } from "peal-domain-inbox/Comment/Facts.context";
import { Lookup } from "peal-domain-inbox/Comment/Lookup.middleware";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationFacts } from "peal-domain-inbox/Conversation/ConversationFacts.context";
import { ConversationLookup } from "peal-domain-inbox/Conversation/ConversationLookup.middleware";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import {
  messagesAllowed,
  Platform as InboxPlatform,
  privateRepliesAllowed,
} from "peal-domain-inbox/Platform";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { ReviewFacts } from "peal-domain-inbox/Review/ReviewFacts.context";
import { ReviewLookup } from "peal-domain-inbox/Review/ReviewLookup.middleware";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { AccountFacts } from "peal-domain-inbox/SocialAccount/AccountFacts.context";
import { AccountLookup } from "peal-domain-inbox/SocialAccount/AccountLookup.middleware";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { ThreadFacts } from "peal-domain-inbox/Thread/ThreadFacts.context";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import { ThreadLookup } from "peal-domain-inbox/Thread/ThreadLookup.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { InboxPlatforms } from "./InboxPlatforms.ts";
import { InboxReader } from "./InboxReader.ts";
import { InboxSettings } from "./InboxSettings.ts";

const isInboxPlatform = Schema.is(InboxPlatform);

/**
 * The most characters each platform takes in a public reply, or a message,
 * as the old server's reply limits held them; null where Peal's own 5,000
 * is the only bound. Not yet read from the publishing model's text rules.
 */
const replyLimits: Partial<Record<InboxPlatform, number>> = {
  mastodon: 500,
  bluesky: 300,
  x: 280,
  threads: 500,
  instagram: 2_200,
  linkedin: 1_250,
  tiktok: 150,
  youtube: 10_000,
  facebook: 8_000,
};
const messageLimits: Partial<Record<InboxPlatform, number>> = {
  mastodon: 500,
  bluesky: 1_000,
  facebook: 2_000,
  instagram: 1_000,
  whatsapp: 4_096,
  telegram: 4_096,
  x: 5_000,
  tiktok: 5_000,
  slack: 4_000,
};

/** What the social accounts model says of one social account, for the inbox's standing. */
interface AccountStanding {
  readonly workspaceId: WorkspaceId;
  readonly platform: InboxPlatform;
  /** Comments and reviews: read and answered on this server. */
  readonly replying: Standing;
  /** Messages: where the adapter reads and sends them. */
  readonly messaging: Standing;
  /** Private replies to a comment's author: where the adapter makes them. */
  readonly privateReplying: Standing;
  /** A location's reviews: where the adapter reads and answers them. */
  readonly reviewing: Standing;
  /** Hiding and deleting comments: where the platform's adapter has the call. */
  readonly moderating: Standing;
  /** Liking and unliking comments/posts: where the platform's adapter has the call (Facebook Login required on Instagram). */
  readonly liking: Standing;
}

/**
 * Whether the inbox can act for a social account now, from the social accounts
 * model's `Access` (connected, not turned off, not waiting for a reconnect)
 * and the operator's switches: comments and reviews where
 * `PEAL_INBOX_PLATFORMS` names the platform and an adapter exists,
 * messages where `PEAL_INBOX_MESSAGES` does too. The social account's scopes
 * are not compared yet: the adapters that know them are not ported.
 */
export class Standings extends Context.Service<
  Standings,
  {
    readonly of: (
      socialAccountId: SocialAccountId,
    ) => Effect.Effect<Option.Option<AccountStanding>>;
  }
>()("Peal/Inbox/Standings") {}

export const StandingsLive = Layer.effect(
  Standings,
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const settings = yield* InboxSettings;
    const adapters = yield* InboxPlatforms;

    return Standings.of({
      of: (socialAccountId) =>
        socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
          Effect.orDie,
          Effect.map((access) => {
            if (access === null || access._tag !== "Connected" || !isInboxPlatform(access.platform))
              return Option.none();
            const platform = access.platform;
            const usable: Standing = access.disabled
              ? "unsupported"
              : access.reconnectNeeded
                ? "reconnect"
                : "available";
            const adapter = settings.platforms.has(platform) ? adapters.of(platform) : undefined;
            // Each kind where the platform's adapter has its calls, and only there: the inbox refuses the rest before any call.
            const where = (has: boolean): Standing =>
              adapter !== undefined && has ? usable : "unsupported";
            const messagesOn = settings.messages.has(platform);
            return Option.some({
              workspaceId: access.workspaceId,
              platform,
              replying: where(adapter?.comments !== undefined),
              messaging: where(
                messagesOn && messagesAllowed(platform) && adapter?.messages !== undefined,
              ),
              privateReplying: where(
                messagesOn &&
                  privateRepliesAllowed(platform) &&
                  adapter?.privateReplies !== undefined,
              ),
              reviewing: where(adapter?.reviews !== undefined),
              moderating: where(adapter?.moderate !== undefined),
              liking: where(
                (adapter?.likeComment !== undefined || adapter?.likePost !== undefined) &&
                  !(platform === "instagram" && access.login === "instagramLogin"),
              ),
            });
          }),
        ),
    });
  }),
);

const commentOf = Schema.decodeUnknownOption(
  Schema.Struct({ input: Schema.Struct({ commentId: CommentId }) }),
);
const reviewOf = Schema.decodeUnknownOption(
  Schema.Struct({ input: Schema.Struct({ reviewId: ReviewId }) }),
);
const conversationOf = Schema.decodeUnknownOption(
  Schema.Struct({ input: Schema.Struct({ conversationId: ConversationId }) }),
);
const accountOf = Schema.decodeUnknownOption(
  Schema.Struct({ input: Schema.Struct({ socialAccountId: SocialAccountId }) }),
);
const threadOf = Schema.decodeUnknownOption(
  Schema.Struct({ input: Schema.Struct({ threadId: ThreadId }) }),
);

/** The `Lookup` middleware: the comment from the store, the social account's standing, the two switches. */
export const LookupLive = Layer.effect(
  Lookup,
  Effect.gen(function* () {
    const store = yield* CommentStore;
    const standings = yield* Standings;
    const reader = yield* InboxReader;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const call = commentOf(payload);
        if (Option.isNone(call)) return yield* Effect.die(new Error("Lookup needs a commentId"));
        const [fact] = yield* store.facts([call.value.input.commentId]);
        const standing =
          fact === undefined ? Option.none() : yield* standings.of(fact.socialAccountId);
        if (
          fact === undefined ||
          Option.isNone(standing) ||
          standing.value.workspaceId !== fact.workspaceId
        ) {
          return yield* Effect.provideService(effect, Facts, { _tag: "Unknown" });
        }
        const { platform, replying, privateReplying, moderating, liking } = standing.value;
        const on = yield* reader.messagesSwitch(fact.socialAccountId);
        return yield* Effect.provideService(effect, Facts, {
          _tag: "Known",
          workspaceId: fact.workspaceId,
          socialAccountId: fact.socialAccountId,
          threadId: fact.threadId,
          platform,
          shown: fact.shown,
          replying,
          moderating,
          liking,
          maxLength: replyLimits[platform] ?? null,
          writtenAt: fact.writtenAt,
          fromSocialAccount: fact.fromSocialAccount,
          privateReplying,
          messagesOn: on._tag === "On" && on.workspaceId === fact.workspaceId,
          applications: yield* reader.applications(fact.workspaceId),
        });
      });
  }),
);

/** The `ReviewLookup` middleware: the review from the store, and the location's standing. */
export const ReviewLookupLive = Layer.effect(
  ReviewLookup,
  Effect.gen(function* () {
    const store = yield* ReviewStore;
    const standings = yield* Standings;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const call = reviewOf(payload);
        if (Option.isNone(call))
          return yield* Effect.die(new Error("ReviewLookup needs a reviewId"));
        const fact = yield* store.facts(call.value.input.reviewId);
        const standing = Option.isNone(fact)
          ? Option.none()
          : yield* standings.of(fact.value.socialAccountId);
        if (
          Option.isNone(fact) ||
          Option.isNone(standing) ||
          standing.value.workspaceId !== fact.value.workspaceId
        ) {
          return yield* Effect.provideService(effect, ReviewFacts, { _tag: "Unknown" });
        }
        return yield* Effect.provideService(effect, ReviewFacts, {
          _tag: "Known",
          workspaceId: fact.value.workspaceId,
          socialAccountId: fact.value.socialAccountId,
          // The store keeps what Google still shows: a review it no longer lists is gone from it.
          shown: true,
          replying: standing.value.reviewing,
        });
      });
  }),
);

/** The `ConversationLookup` middleware: the conversation from the store, its social account's standing, the switches. */
export const ConversationLookupLive = Layer.effect(
  ConversationLookup,
  Effect.gen(function* () {
    const store = yield* ConversationStore;
    const standings = yield* Standings;
    const reader = yield* InboxReader;
    const settings = yield* InboxSettings;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const call = conversationOf(payload);
        if (Option.isNone(call))
          return yield* Effect.die(new Error("ConversationLookup needs a conversationId"));
        const fact = yield* store.facts(call.value.input.conversationId);
        const standing = Option.isNone(fact)
          ? Option.none()
          : yield* standings.of(fact.value.socialAccountId);
        if (
          Option.isNone(fact) ||
          Option.isNone(standing) ||
          standing.value.workspaceId !== fact.value.workspaceId
        ) {
          return yield* Effect.provideService(effect, ConversationFacts, { _tag: "Unknown" });
        }
        const on = yield* reader.messagesSwitch(fact.value.socialAccountId);
        return yield* Effect.provideService(effect, ConversationFacts, {
          _tag: "Known",
          workspaceId: fact.value.workspaceId,
          socialAccountId: fact.value.socialAccountId,
          platform: standing.value.platform,
          sending: standing.value.messaging,
          maxLength: messageLimits[standing.value.platform] ?? null,
          lastFromOthersAt: fact.value.lastFromOthersAt,
          messagesOn: on._tag === "On" && on.workspaceId === fact.value.workspaceId,
          applications: yield* reader.applications(fact.value.workspaceId),
          humanAgent: settings.humanAgent === true,
          ...(fact.value.outboundSinceLastInbound === undefined
            ? {}
            : { outboundSinceLastInbound: fact.value.outboundSinceLastInbound }),
        });
      });
  }),
);

/** The `AccountLookup` middleware: the social account's workspace, platform and messages' standing. */
export const AccountLookupLive = Layer.effect(
  AccountLookup,
  Effect.gen(function* () {
    const standings = yield* Standings;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const call = accountOf(payload);
        if (Option.isNone(call))
          return yield* Effect.die(new Error("AccountLookup needs a socialAccountId"));
        const standing = yield* standings.of(call.value.input.socialAccountId);
        return yield* Effect.provideService(
          effect,
          AccountFacts,
          Option.match(standing, {
            onNone: () => ({ _tag: "Unknown" as const }),
            onSome: ({
              workspaceId,
              platform,
              replying,
              reviewing,
              moderating,
              liking,
              messaging,
            }) => ({
              _tag: "Known" as const,
              workspaceId,
              platform,
              // Answering, for the account: its comments, or a location's reviews.
              replying: replying === "unsupported" ? reviewing : replying,
              moderating,
              liking,
              messaging,
            }),
          }),
        );
      });
  }),
);

/** The `ThreadLookup` middleware: the thread from the index and its social account's standing. */
export const ThreadLookupLive = Layer.effect(
  ThreadLookup,
  Effect.gen(function* () {
    const index = yield* ThreadIndex;
    const standings = yield* Standings;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const call = threadOf(payload);
        if (Option.isNone(call))
          return yield* Effect.die(new Error("ThreadLookup needs a threadId"));
        const row = yield* index.get(call.value.input.threadId);
        const standing = Option.isNone(row)
          ? Option.none()
          : yield* standings.of(row.value.socialAccountId);
        if (
          Option.isNone(row) ||
          Option.isNone(standing) ||
          standing.value.workspaceId !== row.value.workspaceId
        ) {
          return yield* Effect.provideService(effect, ThreadFacts, { _tag: "Unknown" });
        }
        return yield* Effect.provideService(effect, ThreadFacts, {
          _tag: "Known",
          workspaceId: row.value.workspaceId,
          socialAccountId: row.value.socialAccountId,
          platform: standing.value.platform,
          commenting: standing.value.replying,
          liking: standing.value.liking,
          maxLength: replyLimits[standing.value.platform] ?? null,
        });
      });
  }),
);
