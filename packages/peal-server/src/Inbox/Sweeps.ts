import { createHmac } from "node:crypto";
import type * as Domain from "@alchemy.run/domain";
import * as Cluster from "@alchemy.run/effect-cluster";
import { ClusterCron } from "effect/cluster";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { MatchIndex } from "peal-domain-inbox/Automation/MatchIndex";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { ContactStore } from "peal-domain-inbox/Contact/ContactStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import type { MailboxRow } from "peal-domain-inbox/SocialAccount/MailboxIndex";
import type { DueRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { QuotaLedger } from "../Platforms/Google/Quota.ts";
import { publishEvent } from "../Webhooks/Publish.ts";
import { InboxGate } from "./GateLive.ts";
import { InboxMeter } from "./InboxMeter.ts";
import type { CommentsRead, InboxRefused } from "./InboxPlatforms.ts";

/** The ledger's buckets marking an account's platform subscription renewed for the day. */
export const followBucket = "inbox.follow:";
import { InboxSettings } from "./InboxSettings.ts";
import { type LocationRow, ReviewLocations } from "./ReviewLocations.ts";

// From packages/peal-server/src/engagement/application/collect-*.ts and
// infrastructure/crons.ts on main: the limits and minutes of the old crons.

/** The most threads read for one social account in a run, and the most social accounts read at once. */
export const threadsPerAccount = 30;
export const accountsAtOnce = 8;
/** The most rows a run asks for. */
const batch = 1_000;

/**
 * How late in its minute a row may be due and still be read by a run.
 * A read records its next one from when it was recorded, a few seconds
 * after the run's scheduled time: due ten minutes later, it would miss
 * the next run by those seconds and wait for the one after.
 */
const runSlack = Duration.minutes(1);

/** What a run at `now` reads: every row due before the end of its minute. */
export const dueBefore = (now: DateTime.Utc): DateTime.Utc => DateTime.addDuration(now, runSlack);

/**
 * What a messages read refused before any read records: the social
 * account's sign-in refused (a token revoked, an account waiting for a
 * reconnect) is `Refused`, which puts no hold on the account, so the
 * platform's next event after a reconnect reads at once; anything else
 * (a limit, an outage) is the platform's hold, `PutOff`.
 */
export const messagesReadRefused = (
  refused: InboxRefused,
): { readonly _tag: "Refused" } | { readonly _tag: "PutOff"; readonly until: null } =>
  refused.reason === "reconnectNeeded" || refused.reason === "socialAccountUnavailable"
    ? { _tag: "Refused" }
    : { _tag: "PutOff", until: null };

const iso = (at: DateTime.Utc) => DateTime.formatIso(at);

/** Groups rows by social account, keeping each account's first `max`, in the order given (longest waiting first). */
const byAccount = <R extends { readonly socialAccountId: SocialAccountId }>(
  rows: ReadonlyArray<R>,
  max: number,
) => {
  const groups = new Map<SocialAccountId, Array<R>>();
  for (const row of rows) {
    const group = groups.get(row.socialAccountId) ?? [];
    if (group.length < max) group.push(row);
    groups.set(row.socialAccountId, group);
  }
  return [...groups.entries()];
};

/**
 * One social account's turn, never holding the others back: each social account's
 * reads run one after the other inside its gate, eight social accounts at once,
 * and a social account whose turn fails is logged by its id alone (never a
 * comment, a message or a cause that could hold one) and read again at the
 * next run, its rows still due.
 */
const eachAccount = <R extends { readonly socialAccountId: SocialAccountId }, X, E>(
  rows: ReadonlyArray<R>,
  max: number,
  turn: (socialAccountId: SocialAccountId, rows: ReadonlyArray<R>) => Effect.Effect<void, E, X>,
) =>
  Effect.forEach(
    byAccount(rows, max),
    ([socialAccountId, own]) =>
      turn(socialAccountId, own).pipe(
        Effect.catchCause(() =>
          Effect.logWarning("inbox sweep: a social account's turn failed").pipe(
            Effect.annotateLogs({ socialAccountId }),
          ),
        ),
      ),
    { concurrency: accountsAtOnce, discard: true },
  );

/** A keyed digest of who wrote a comment, stable per social account: what lets an automation answer a person once. */
const digestOf = (
  key: Redacted.Redacted<string>,
  socialAccountId: SocialAccountId,
  authorId: string,
) =>
  createHmac("sha256", Redacted.value(key))
    .update(`${socialAccountId}\u0000${authorId}`)
    .digest("base64url");

/**
 * Reads a single thread through its social account's gate, writes its comments
 * to the store, records the read on `Thread` (`RecordRead`), and retracts from
 * the store if the thread ended meanwhile. Shared between the scheduled
 * comments sweep and on-demand external/ad thread attachment.
 */
export const readOneThread = Effect.fn("Peal.Inbox.readOneThread")(function* (
  row: DueRow,
  now: DateTime.Utc,
) {
  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const gate = yield* InboxGate;
  const store = yield* CommentStore;
  const settings = yield* InboxSettings;
  const meter = yield* InboxMeter;
  const record = (result: Parameters<typeof inbox.RecordRead>[0]["result"]) =>
    inbox
      .RecordRead(
        { threadId: row.threadId, result },
        { commandId: `read:${row.threadId}:${iso(now)}`, consistency: "strong" },
      )
      .pipe(
        Effect.map(({ reply }) => reply.kept),
        Effect.catchTag("CommandIdReused", () =>
          inbox.Kept({ ask: { _tag: "Thread", threadId: row.threadId } }),
        ),
        Effect.orDie,
        Effect.provide(context),
      );
  if (!settings.platforms.has(row.platform)) {
    yield* record({ _tag: "Unsupported" });
    return;
  }
  const metering = {
    workspaceId: row.workspaceId,
    platform: row.platform,
    readId: `${row.threadId}@${iso(now)}`,
  };
  const claimed = yield* meter.claim(metering);
  if (claimed === "refused") {
    yield* record({ _tag: "PutOff" });
    return;
  }
  const read = yield* gate
    .through(
      row.socialAccountId,
      ({
        adapter,
        secret,
      }): Effect.Effect<CommentsRead | { readonly _tag: "Unsupported" }, InboxRefused> =>
        adapter.comments === undefined
          ? Effect.succeed({ _tag: "Unsupported" as const })
          : adapter.comments.read({ secret, platformPostId: row.platformPostId }),
    )
    .pipe(
      Effect.catchTag("InboxRefused", () =>
        Effect.succeed({ _tag: "PutOff" as const, until: null }),
      ),
    );
  if (read._tag !== "Read") yield* meter.giveBack(metering, claimed);
  if (read._tag === "Unsupported") {
    yield* record({ _tag: "Unsupported" });
    return;
  }
  if (read._tag !== "Read") {
    yield* record(read._tag === "Missing" ? { _tag: "Missing" } : { _tag: "PutOff" });
    return;
  }
  const comments = read.comments.map((comment) => ({
    commentId: CommentId.make(`${row.threadId}/${comment.platformCommentId}`),
    threadId: row.threadId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platformCommentId: comment.platformCommentId,
    parentId: comment.parentId,
    author: comment.author,
    authorKey:
      comment.author === null
        ? null
        : digestOf(settings.digestKey, row.socialAccountId, comment.author.platformId),
    fromSocialAccount: comment.fromSocialAccount,
    text: comment.text,
    permalink: comment.permalink,
    writtenAt: comment.writtenAt,
  }));
  yield* store.write({
    threadId: row.threadId,
    at: now,
    complete: read.complete,
    comments,
  });
  const kept = yield* record({
    _tag: "Read",
    complete: read.complete,
    seen: comments.map((comment) => comment.commentId),
    refreshBy: read.refreshBy,
  });
  if (!kept) yield* store.retract(row.threadId, now);
});

/**
 * The comments sweep: the threads due (`Due`), each read through the gate,
 * written to the comments' store first, then recorded (`RecordRead`, its
 * command id named after the thread and the run's instant). A read the
 * thread did not keep (it ended meanwhile) is taken back from the store.
 * A platform this server does not read ends its threads `unsupported`; a
 * refusal or an outage puts the read off.
 */
export const sweepComments = Effect.fn("Peal.Inbox.sweepComments")(function* (now: DateTime.Utc) {
  const inbox = yield* InboxInternalApi.Client;
  const due = yield* inbox.Due({ before: dueBefore(now), limit: batch }).pipe(Effect.orDie);
  yield* eachAccount(due, threadsPerAccount, (_socialAccountId, rows) =>
    Effect.forEach(rows, (row) => readOneThread(row, now), { discard: true }),
  );
});

/** How long before a location is read again: hourly while a review changed in the last week, six-hourly otherwise. */
const locationIntervalOf = (latest: DateTime.Utc | null, now: DateTime.Utc) =>
  latest !== null &&
  DateTime.toEpochMillis(now) - DateTime.toEpochMillis(latest) < Duration.toMillis(Duration.days(7))
    ? Duration.hours(1)
    : Duration.hours(6);

/**
 * The reviews sweep: the locations due, each read through the gate and
 * written to the reviews' store, then each reply of the location left in
 * doubt before the read began settled by what Google shows
 * (`SettleReviewReply`): the location's reply is its text, trimmed, or is
 * not; a review a complete read no longer finds is not. A hold of Google's
 * puts the location off as long as it says, an hour at least.
 */
export const sweepReviews = Effect.fn("Peal.Inbox.sweepReviews")(function* (now: DateTime.Utc) {
  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const gate = yield* InboxGate;
  const store = yield* ReviewStore;
  const locations = yield* ReviewLocations;
  const webhooksClient = yield* Effect.serviceOption(WebhooksInternalApi.Client);
  const due = yield* locations.due(now, batch);
  yield* eachAccount(due, 1, (socialAccountId, [location]) =>
    Effect.gen(function* () {
      const row = location as LocationRow;
      const result = yield* gate
        .through(socialAccountId, ({ adapter, secret, platform }) =>
          // A platform whose adapter reads no reviews: put off, nothing asked of it.
          adapter.reviews === undefined
            ? Effect.succeed({
                platform,
                read: { _tag: "PutOff" as const, until: null } as const,
              })
            : adapter.reviews.read({ secret }).pipe(Effect.map((read) => ({ platform, read }))),
        )
        .pipe(
          Effect.catchTag("InboxRefused", () =>
            Effect.succeed({
              platform: "googleBusiness" as const,
              read: { _tag: "PutOff" as const, until: null } as const,
            }),
          ),
        );
      const { read, platform } = result;
      if (read._tag === "PutOff") {
        const hour = DateTime.addDuration(now, Duration.hours(1));
        const until =
          read.until !== null && DateTime.toEpochMillis(read.until) > DateTime.toEpochMillis(hour)
            ? read.until
            : hour;
        yield* locations.reschedule(socialAccountId, until);
        return;
      }
      const reviews = read.reviews.map((review) => ({
        ...review,
        reviewId: ReviewId.make(`${socialAccountId}/${review.platformReviewId}`),
        workspaceId: row.workspaceId,
        socialAccountId,
        platform,
        recommendationType: review.recommendationType ?? null,
      }));
      const written = yield* store.write({
        socialAccountId,
        at: now,
        complete: read.complete,
        reviews,
      });
      if (written.received.length > 0 && webhooksClient._tag === "Some") {
        yield* Effect.forEach(
          written.received,
          (reviewId) =>
            publishEvent({
              eventId: `review-received:${reviewId}`,
              workspaceId: row.workspaceId,
              occurredAt: now,
              resourceId: reviewId,
              socialAccountIds: [socialAccountId],
              type: "review.received",
              data: {
                socialAccountId,
                reviewId,
                threadId: reviewId,
                receivedAt: now,
              },
            }).pipe(Effect.provideService(WebhooksInternalApi.Client, webhooksClient.value)),
          { discard: true },
        );
      }
      for (const doubt of yield* store.doubts(socialAccountId)) {
        if (DateTime.toEpochMillis(doubt.since) > DateTime.toEpochMillis(now)) continue;
        const fact = yield* store.facts(doubt.reviewId);
        if (fact._tag === "None" && !read.complete) continue;
        const shown =
          fact._tag === "Some" && fact.value.locationReply?.trim() === doubt.text.trim();
        yield* inbox
          .SettleReviewReply(
            { reviewId: doubt.reviewId, replyId: doubt.replyId, shown, readStartedAt: now },
            { commandId: `settle:${doubt.replyId}:${iso(now)}` },
          )
          // An id this sweep's earlier run sent, with what it read then: that settlement is recorded.
          .pipe(
            Effect.catchTag("CommandIdReused", () => Effect.void),
            Effect.orDie,
            Effect.provide(context),
          );
      }
      let latest: DateTime.Utc | null = null;
      for (const review of reviews) {
        if (
          latest === null ||
          DateTime.toEpochMillis(review.updatedAt) > DateTime.toEpochMillis(latest)
        )
          latest = review.updatedAt;
      }
      yield* locations.reschedule(
        socialAccountId,
        DateTime.addDuration(now, locationIntervalOf(latest, now)),
      );
    }),
  );
});

/**
 * The messages sweep: the social accounts whose messages are due
 * (`DueMailboxes`), each read through the gate with the revisions Peal
 * holds, written to the conversations' store, then recorded
 * (`RecordMessagesRead`). Messages turned off meanwhile: what the read
 * wrote is forgotten. A sign-in that no longer grants them turns them off.
 */
export const sweepMessages = Effect.fn("Peal.Inbox.sweepMessages")(function* (now: DateTime.Utc) {
  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const gate = yield* InboxGate;
  const store = yield* ConversationStore;
  const contactStore = yield* ContactStore;
  const matchIndex = yield* MatchIndex;
  const ledger = yield* QuotaLedger;
  const meter = yield* InboxMeter;
  const due = yield* inbox.DueMailboxes({ before: now, limit: batch }).pipe(Effect.orDie);
  yield* eachAccount(due, 1, (socialAccountId, [mailbox]) =>
    Effect.gen(function* () {
      const row = mailbox as MailboxRow;
      const revisions = yield* store.revisions(socialAccountId);
      const record = (result: Parameters<typeof inbox.RecordMessagesRead>[0]["result"]) =>
        inbox
          .RecordMessagesRead(
            { socialAccountId, result },
            { commandId: `messages:${socialAccountId}:${iso(now)}` },
          )
          .pipe(
            Effect.map(({ reply }) => reply.kept),
            // An id this sweep's earlier run sent, with what it read then: that read is recorded, and whether
            // the account's messages are still kept is read now, as the reply would have said it.
            Effect.catchTag("CommandIdReused", () =>
              inbox.Kept({ ask: { _tag: "Messages", socialAccountId } }),
            ),
            Effect.orDie,
            Effect.provide(context),
          );
      // The platform's subscription renewed once a day an account, every runner alike (Meta drops one after failed deliveries).
      yield* gate
        .through(socialAccountId, ({ adapter, secret }) =>
          adapter.messages?.follow === undefined
            ? Effect.void
            : Effect.flatMap(
                ledger.spend({
                  bucket: `${followBucket}${socialAccountId}`,
                  day: DateTime.formatIsoDateUtc(now),
                  units: 1,
                  allowance: 1,
                }),
                (due) =>
                  due
                    ? (adapter.messages?.follow?.({ secret, socialAccountId }) ?? Effect.void)
                    : Effect.void,
              ),
        )
        .pipe(Effect.ignore);
      const metering = {
        workspaceId: row.workspaceId,
        platform: row.platform,
        readId: `messages:${socialAccountId}@${iso(now)}`,
      };
      const claimed = yield* meter.claim(metering);
      if (claimed === "refused") {
        yield* record({ _tag: "PutOff", until: null });
        return;
      }
      const read = yield* gate
        .through(socialAccountId, ({ adapter, secret }) =>
          // A platform whose adapter reads no messages: as a sign-in that grants none, nothing asked of it.
          adapter.messages === undefined
            ? Effect.succeed({ _tag: "Ungranted" as const })
            : adapter.messages.read({ secret, revisions }),
        )
        .pipe(
          Effect.catchTag("InboxRefused", (refused) =>
            refused.pipe(messagesReadRefused, Effect.succeed),
          ),
        );
      if (read._tag !== "Read") yield* meter.giveBack(metering, claimed);
      if (read._tag !== "Read") {
        yield* record(
          read._tag === "PutOff" ? { _tag: "PutOff", until: read.until } : { _tag: read._tag },
        );
        return;
      }
      for (const conversation of read.conversations) {
        for (const message of conversation.messages) {
          if (message.triggerKind !== undefined) {
            yield* matchIndex.recordMessageTrigger({
              socialAccountId,
              platformMessageId: message.platformMessageId,
              kind: message.triggerKind,
              at: now,
            });
          }
        }
      }
      const written = yield* store.write({
        socialAccountId,
        at: now,
        since: row.since,
        listedWhole: read.listedWhole,
        conversations: read.conversations.map((conversation) => ({
          conversation: {
            conversationId: ConversationId.make(
              `${socialAccountId}/${conversation.platformConversationId}`,
            ),
            workspaceId: row.workspaceId,
            socialAccountId,
            platform: row.platform,
            platformConversationId: conversation.platformConversationId,
            participants: conversation.participants,
            request: conversation.request,
            revision: conversation.revision,
          },
          complete: conversation.complete,
          messages: conversation.messages,
          deleted: conversation.deleted,
        })),
      });
      for (const conversation of read.conversations) {
        if (conversation.participants.length === 0) continue;
        const latestMsg = conversation.messages.reduce<DateTime.Utc>(
          (acc, m) =>
            DateTime.toEpochMillis(m.sentAt) > DateTime.toEpochMillis(acc) ? m.sentAt : acc,
          now,
        );
        yield* contactStore.linkParticipants({
          workspaceId: row.workspaceId,
          socialAccountId,
          platform: row.platform,
          participants: conversation.participants,
          interactedAt: latestMsg,
        });
      }
      const kept = yield* record({
        _tag: "Read",
        received: written.received,
        lastMessageAt: written.lastMessageAt,
      });
      if (!kept) yield* store.forgetSocialAccount(socialAccountId);
    }),
  );
});

/** The hourly retention of what platforms gave: reviews 29 days from Google's time, messages 30 days. */
export const purgeInbox = Effect.fn("Peal.Inbox.purge")(function* (now: DateTime.Utc) {
  yield* (yield* ReviewStore).purge(now);
  yield* (yield* ConversationStore).purge(now);
});

/** The scheduled time, as the cron gives it. */
const scheduled = Effect.map(ClusterCron.CurrentScheduledTime, (time) =>
  DateTime.makeUnsafe(time.epochMilliseconds),
);

/** Every ten minutes from minute 2, as the old `engagement.collect-comments`, skipped once eight minutes late. */
export class CommentsSweep extends Cluster.Cron<CommentsSweep>()("InboxCommentsSweep") {}
/** At minute 27, as the old `engagement.collect-reviews`. */
export class ReviewsSweep extends Cluster.Cron<ReviewsSweep>()("InboxReviewsSweep") {}
/** Every minute, so a platform's event is read within a minute of its nudge. */
export class MessagesSweep extends Cluster.Cron<MessagesSweep>()("InboxMessagesSweep") {}
/** At minute 47, as the old reviews' and messages' retention. */
export class InboxRetention extends Cluster.Cron<InboxRetention>()("InboxRetention") {}

/**
 * The four crons' Layers, each running its job at the scheduled time.
 * `main` is the module the runners load; the jobs need the inbox's
 * internal client, the gate, the stores, the locations and the settings,
 * which the wiring provides.
 */
export const inboxCrons = (main: string) => ({
  comments: CommentsSweep.make(
    { main, cron: "2-59/10 * * * *", skipIfOlderThan: "8 minutes" },
    jobOf(sweepComments),
  ),
  reviews: ReviewsSweep.make(
    { main, cron: "27 * * * *", skipIfOlderThan: "40 minutes" },
    jobOf(sweepReviews),
  ),
  messages: MessagesSweep.make(
    { main, cron: "* * * * *", skipIfOlderThan: "1 minute" },
    jobOf(sweepMessages),
  ),
  retention: InboxRetention.make(
    { main, cron: "47 * * * *", skipIfOlderThan: "1 hour" },
    jobOf(purgeInbox),
  ),
});

/** A cron's init: its services resolved once, then the job at each scheduled time with nothing left to provide. */
function jobOf<R>(run: (now: DateTime.Utc) => Effect.Effect<void, never, R>) {
  return Effect.map(Effect.context<R>(), (services) =>
    Effect.flatMap(scheduled, run).pipe(Effect.provide(services)),
  );
}
