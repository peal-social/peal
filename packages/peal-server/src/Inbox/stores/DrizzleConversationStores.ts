import { and, desc, eq, gte, inArray, lt, lte, notInArray, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import {
  computeMatchStatus,
  type DeliveryStatus,
  type ExecutionStatus,
  executionStatusOf,
  MatchIndex,
  type MatchRow,
  maxMissesPerAutomation,
  type MessageTriggerKind,
  type MissRow,
} from "peal-domain-inbox/Automation/MatchIndex";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  ConversationStore,
  conversationsKeptFor,
  type ConversationFact,
  type ConversationRow,
  type MessageRow,
} from "peal-domain-inbox/Conversation/ConversationStore";
import type { Platform } from "peal-domain-inbox/Platform";
import { MailboxIndex, type MailboxRow } from "peal-domain-inbox/SocialAccount/MailboxIndex";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { dateAt } from "../../Dates.ts";
import {
  automationMisses,
  automationTriggerHints,
  conversations,
  mailboxes,
  matches,
  messages,
} from "../schema.ts";
import { dateOf, utcOf, utcOrNull, afterPage, pageOf, pool } from "./DrizzleShared.ts";

const conversationOf = (row: typeof conversations.$inferSelect) =>
  ({
    conversationId: row.conversationId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platform: row.platform,
    platformConversationId: row.platformConversationId,
    participants: row.participants,
    status: row.status === "archived" ? "archived" : "active",
    request: row.request,
    revision: row.revision,
    lastMessageAt: utcOf(row.lastMessageAt),
    lastFromOthersAt: utcOrNull(row.lastFromOthersAt),
    unlistedAt: utcOrNull(row.unlistedAt),
  }) as ConversationFact;

/** The `ConversationStore` on `inbox.conversations` and `inbox.messages`. */
export const DrizzleConversationStore = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
) =>
  Layer.effect(
    ConversationStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const drop = (conversationIds: ReadonlyArray<string>) =>
        conversationIds.length === 0
          ? Effect.void
          : Effect.gen(function* () {
              yield* run(
                db.delete(messages).where(inArray(messages.conversationId, [...conversationIds])),
              );
              yield* run(
                db
                  .delete(conversations)
                  .where(inArray(conversations.conversationId, [...conversationIds])),
              );
            });
      const latest = (conversationId: string, fromOthers: boolean) =>
        run(
          db
            .select({ at: sql<string | null>`max(${messages.sentAt})` })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conversationId),
                ...(fromOthers ? [eq(messages.fromSocialAccount, false)] : []),
              ),
            ),
        ).pipe(
          Effect.map((rows) => (rows[0]?.at == null ? null : DateTime.makeUnsafe(rows[0].at))),
        );
      return {
        write: (read) =>
          Effect.gen(function* () {
            const keptSince =
              DateTime.toEpochMillis(read.at) - Duration.toMillis(conversationsKeptFor);
            const received: Array<ConversationId> = [];
            const listed: Array<string> = [];
            for (const { conversation, complete, messages: read_, deleted } of read.conversations) {
              const id = conversation.conversationId;
              listed.push(id);
              const before = yield* run(
                db.select().from(conversations).where(eq(conversations.conversationId, id)),
              );
              const held = new Set(
                (yield* run(
                  db
                    .select({ id: messages.platformMessageId })
                    .from(messages)
                    .where(eq(messages.conversationId, id)),
                )).map((row) => row.id),
              );
              const kept = read_.filter(
                (message) => DateTime.toEpochMillis(message.sentAt) >= keptSince,
              );
              let fresh = false;
              for (const message of kept) {
                if (
                  !held.has(message.platformMessageId) &&
                  !message.fromSocialAccount &&
                  DateTime.toEpochMillis(message.sentAt) >= DateTime.toEpochMillis(read.since)
                ) {
                  fresh = true;
                }
                const values = {
                  conversationId: id,
                  platformMessageId: message.platformMessageId,
                  fromSocialAccount: message.fromSocialAccount,
                  senderId: message.senderId,
                  text: message.text,
                  sentAt: dateOf(message.sentAt),
                  files: message.files,
                  attachments: message.attachments ?? null,
                };
                yield* run(
                  db
                    .insert(messages)
                    .values(values)
                    .onConflictDoUpdate({
                      target: [messages.conversationId, messages.platformMessageId],
                      set: values,
                    }),
                );
              }
              if (fresh) received.push(id);
              if (deleted.length > 0) {
                yield* run(
                  db
                    .delete(messages)
                    .where(
                      and(
                        eq(messages.conversationId, id),
                        inArray(messages.platformMessageId, [...deleted]),
                      ),
                    ),
                );
              }
              if (complete) {
                const seen = kept.map((message) => message.platformMessageId);
                yield* run(
                  db
                    .delete(messages)
                    .where(
                      and(
                        eq(messages.conversationId, id),
                        ...(seen.length === 0
                          ? []
                          : [notInArray(messages.platformMessageId, seen)]),
                      ),
                    ),
                );
              }
              const last = yield* latest(id, false);
              if (last === null && before.length === 0) continue;
              const fromOthers = yield* latest(id, true);
              const values = {
                ...conversation,
                status: before[0]?.status ?? "active",
                lastMessageAt:
                  last !== null ? dateOf(last) : (before[0]?.lastMessageAt ?? dateOf(read.at)),
                lastFromOthersAt:
                  fromOthers !== null ? dateOf(fromOthers) : (before[0]?.lastFromOthersAt ?? null),
                unlistedAt: null,
              };
              yield* run(
                db
                  .insert(conversations)
                  .values(values)
                  .onConflictDoUpdate({ target: conversations.conversationId, set: values }),
              );
            }
            if (read.listedWhole && read.conversations.length > 0) {
              const missed = yield* run(
                db
                  .select({
                    id: conversations.conversationId,
                    unlistedAt: conversations.unlistedAt,
                  })
                  .from(conversations)
                  .where(
                    and(
                      eq(conversations.socialAccountId, read.socialAccountId),
                      notInArray(conversations.conversationId, listed),
                    ),
                  ),
              );
              const twice = missed.filter((row) => row.unlistedAt !== null).map((row) => row.id);
              const once = missed.filter((row) => row.unlistedAt === null).map((row) => row.id);
              yield* drop(twice);
              if (once.length > 0) {
                yield* run(
                  db
                    .update(conversations)
                    .set({ unlistedAt: dateOf(read.at) })
                    .where(inArray(conversations.conversationId, once)),
                );
              }
            }
            const [last] = yield* run(
              db
                .select({ at: sql<string | null>`max(${conversations.lastMessageAt})` })
                .from(conversations)
                .where(eq(conversations.socialAccountId, read.socialAccountId)),
            );

            return {
              received,
              lastMessageAt: last?.at == null ? null : DateTime.makeUnsafe(dateAt(last.at)),
            };
          }),
        revisions: (socialAccountId) =>
          run(
            db
              .select({
                id: conversations.platformConversationId,
                revision: conversations.revision,
              })
              .from(conversations)
              .where(eq(conversations.socialAccountId, socialAccountId)),
          ).pipe(Effect.map((rows) => new Map(rows.map((row) => [row.id, row.revision])))),
        facts: (conversationId) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(conversations)
                .where(eq(conversations.conversationId, conversationId)),
            );
            const row = rows[0];
            if (row === undefined) return Option.none();
            const fact = conversationOf(row);
            if (fact.platform !== "tiktok" || fact.lastFromOthersAt === null) {
              return Option.some(fact);
            }
            const [counted] = yield* run(
              db
                .select({ total: sql<number>`count(*)::int` })
                .from(messages)
                .where(
                  and(
                    eq(messages.conversationId, conversationId),
                    eq(messages.fromSocialAccount, true),
                    gte(messages.sentAt, dateOf(fact.lastFromOthersAt)),
                  ),
                ),
            );

            return Option.some({
              ...fact,
              outboundSinceLastInbound: Number(counted?.total ?? 0),
            });
          }),
        takeBack: (socialAccountId, platformMessageIds) =>
          platformMessageIds.length === 0
            ? Effect.void
            : run(
                db
                  .delete(messages)
                  .where(
                    and(
                      inArray(messages.platformMessageId, [...platformMessageIds]),
                      inArray(
                        messages.conversationId,
                        db
                          .select({ id: conversations.conversationId })
                          .from(conversations)
                          .where(eq(conversations.socialAccountId, socialAccountId)),
                      ),
                    ),
                  ),
              ).pipe(Effect.asVoid),
        purge: (now) =>
          Effect.gen(function* () {
            const keptSince = dateAt(
              DateTime.toEpochMillis(now) - Duration.toMillis(conversationsKeptFor),
            );
            yield* run(db.delete(messages).where(lt(messages.sentAt, keptSince)));
            const old = yield* run(
              db
                .select({ id: conversations.conversationId })
                .from(conversations)
                .where(lt(conversations.lastMessageAt, keptSince)),
            );
            yield* drop(old.map((row) => row.id));
          }),
        forgetSocialAccount: (socialAccountId) =>
          run(
            db
              .select({ id: conversations.conversationId })
              .from(conversations)
              .where(eq(conversations.socialAccountId, socialAccountId)),
          ).pipe(Effect.flatMap((rows) => drop(rows.map((row) => row.id)))),
        removeWorkspace: (workspaceId) =>
          run(
            db
              .select({ id: conversations.conversationId })
              .from(conversations)
              .where(eq(conversations.workspaceId, workspaceId)),
          ).pipe(Effect.flatMap((rows) => drop(rows.map((row) => row.id)))),
        markRead: (conversationId, at) =>
          run(
            db
              .update(conversations)
              .set({ readAt: dateOf(at) })
              .where(
                and(
                  eq(conversations.conversationId, conversationId),
                  sql`(${conversations.readAt} is null or ${conversations.readAt} < ${dateOf(at).toISOString()}::timestamptz)`,
                ),
              ),
          ).pipe(Effect.asVoid),
        upsertOutbound: (input) =>
          Effect.gen(function* () {
            const before = yield* run(
              db
                .select()
                .from(conversations)
                .where(eq(conversations.conversationId, input.conversationId)),
            );
            const existing = before[0];
            const values = {
              conversationId: input.conversationId,
              workspaceId: input.workspaceId,
              socialAccountId: input.socialAccountId,
              platform: input.platform,
              platformConversationId: input.platformConversationId,
              participants:
                existing !== undefined && existing.participants.length > 0
                  ? existing.participants
                  : [...input.participants],
              status: "active",
              request: false,
              revision: existing?.revision ?? null,
              lastMessageAt:
                existing !== undefined &&
                existing.lastMessageAt.getTime() > DateTime.toEpochMillis(input.at)
                  ? existing.lastMessageAt
                  : dateOf(input.at),
              lastFromOthersAt: existing?.lastFromOthersAt ?? null,
              unlistedAt: null,
            };
            yield* run(
              db
                .insert(conversations)
                .values(values)
                .onConflictDoUpdate({ target: conversations.conversationId, set: values }),
            );
          }),
        setStatus: (conversationId, status) =>
          run(
            db
              .update(conversations)
              .set({ status })
              .where(eq(conversations.conversationId, conversationId)),
          ).pipe(Effect.asVoid),
        acceptRequest: (conversationId) =>
          run(
            db
              .update(conversations)
              .set({ request: false })
              .where(eq(conversations.conversationId, conversationId)),
          ).pipe(Effect.asVoid),
        deleteConversation: (conversationId) => drop([conversationId]),
        updateMessageText: (conversationId, platformMessageId, text) =>
          run(
            db
              .update(messages)
              .set({ text })
              .where(
                and(
                  eq(messages.conversationId, conversationId),
                  eq(messages.platformMessageId, platformMessageId),
                ),
              ),
          ).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const unreadCondition = sql`(${conversations.lastFromOthersAt} is not null and (${conversations.readAt} is null or ${conversations.readAt} < ${conversations.lastFromOthersAt}))`;
            const readCondition = sql`(${conversations.lastFromOthersAt} is null or (${conversations.readAt} is not null and ${conversations.readAt} >= ${conversations.lastFromOthersAt}))`;
            const needle = filter.q?.trim();
            const searchPattern =
              needle === undefined || needle === ""
                ? null
                : `%${needle.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
            const searchCondition =
              searchPattern === null
                ? null
                : sql`(${conversations.participants}::text ilike ${searchPattern} escape '\\' or exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.conversationId} and ${messages.text} ilike ${searchPattern} escape '\\'))`;
            if (filter.participantKeys !== undefined && filter.participantKeys.length === 0) {
              return { entries: [], cursor: null };
            }
            const participantCondition =
              filter.participantKeys === undefined
                ? null
                : sql`exists (select 1 from jsonb_array_elements(${conversations.participants}) as p where (${conversations.platform} || ':' || (p->>'platformId')) in (${sql.join(
                    filter.participantKeys.map((key) => sql`${key}`),
                    sql`, `,
                  )}))`;
            const rows = yield* run(
              db
                .select()
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(conversations.socialAccountId, filter.socialAccountId)]),
                    ...(filter.conversationId === undefined
                      ? []
                      : [eq(conversations.conversationId, filter.conversationId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(conversations.platform, filter.platform)]),
                    ...(filter.status === undefined
                      ? []
                      : [eq(conversations.status, filter.status)]),
                    ...(filter.updatedSince === undefined
                      ? []
                      : [gte(conversations.lastMessageAt, dateOf(filter.updatedSince))]),
                    ...(filter.folder === undefined
                      ? []
                      : [eq(conversations.request, filter.folder === "requests")]),
                    ...(filter.unread === undefined
                      ? []
                      : [filter.unread ? unreadCondition : readCondition]),
                    ...(searchCondition === null ? [] : [searchCondition]),
                    ...(participantCondition === null ? [] : [participantCondition]),
                    ...afterPage(
                      conversations.lastMessageAt,
                      conversations.conversationId,
                      page.after,
                    ),
                  ),
                )
                .orderBy(desc(conversations.lastMessageAt), desc(conversations.conversationId))
                .limit(page.take + 1),
            );

            const listed = rows.map((row): ConversationRow => {
              const fact = conversationOf(row);
              const readAt = utcOrNull(row.readAt);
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
                  (readAt === null ||
                    DateTime.toEpochMillis(readAt) < DateTime.toEpochMillis(fact.lastFromOthersAt)),
              };
            });
            return pageOf(listed, page.take, (row) => ({
              at: row.lastMessageAt,
              id: row.conversationId,
            }));
          }),
        unreadCount: (workspaceId, filter = {}) =>
          Effect.gen(function* () {
            const unreadCondition = sql`(${conversations.lastFromOthersAt} is not null and (${conversations.readAt} is null or ${conversations.readAt} < ${conversations.lastFromOthersAt}))`;
            const rows = yield* run(
              db
                .select({
                  socialAccountId: conversations.socialAccountId,
                  platform: conversations.platform,
                  count: sql<number>`count(*)::int`,
                })
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    eq(conversations.status, "active"),
                    unreadCondition,
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(conversations.socialAccountId, filter.socialAccountId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(conversations.platform, filter.platform)]),
                  ),
                )
                .groupBy(conversations.socialAccountId, conversations.platform)
                .orderBy(conversations.socialAccountId),
            );

            const bySocialAccount = rows.map((row) => ({
              socialAccountId: row.socialAccountId as SocialAccountId,
              platform: row.platform as Platform,
              count: Number(row.count),
            }));
            return {
              total: bySocialAccount.reduce((sum, row) => sum + row.count, 0),
              bySocialAccount,
            };
          }),
        messages: (conversationId, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(messages)
                .where(
                  and(
                    eq(messages.conversationId, conversationId),
                    ...afterPage(messages.sentAt, messages.platformMessageId, page.after),
                  ),
                )
                .orderBy(desc(messages.sentAt), desc(messages.platformMessageId))
                .limit(page.take + 1),
            );

            const listed = rows.map((row): MessageRow => ({
              platformMessageId: row.platformMessageId,
              fromSocialAccount: row.fromSocialAccount,
              senderId: row.senderId,
              text: row.text,
              sentAt: utcOf(row.sentAt),
              files: row.files,
              ...(row.attachments === null ? {} : { attachments: row.attachments }),
            }));
            return pageOf(listed, page.take, (row) => ({
              at: row.sentAt,
              id: row.platformMessageId,
            }));
          }),
        message: (conversationId, platformMessageId) =>
          run(
            db
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, conversationId),
                  eq(messages.platformMessageId, platformMessageId),
                ),
              ),
          ).pipe(
            Effect.map((rows) => {
              const row = rows[0];
              if (row === undefined) return Option.none();
              return Option.some({
                conversationId: row.conversationId as ConversationId,
                platformMessageId: row.platformMessageId,
                fromSocialAccount: row.fromSocialAccount,
                senderId: row.senderId,
                text: row.text,
                sentAt: utcOf(row.sentAt),
                files: row.files,
                ...(row.attachments === null ? {} : { attachments: row.attachments }),
              });
            }),
          ),
      };
    }),
  );

/** The `MailboxIndex` on `inbox.mailboxes`. */
export const DrizzleMailboxIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    MailboxIndex,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      return {
        put: (row) => {
          const values = { ...row, since: dateOf(row.since), nextReadAt: dateOf(row.nextReadAt) };
          return run(
            db
              .insert(mailboxes)
              .values(values)
              .onConflictDoUpdate({ target: mailboxes.socialAccountId, set: values }),
          ).pipe(Effect.asVoid);
        },
        reschedule: (socialAccountId, nextReadAt) =>
          run(
            db
              .update(mailboxes)
              .set({ nextReadAt: dateOf(nextReadAt) })
              .where(eq(mailboxes.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        remove: (socialAccountId) =>
          run(db.delete(mailboxes).where(eq(mailboxes.socialAccountId, socialAccountId))).pipe(
            Effect.asVoid,
          ),
        due: (before, limit) =>
          run(
            db
              .select()
              .from(mailboxes)
              .where(lte(mailboxes.nextReadAt, dateOf(before)))
              .orderBy(mailboxes.nextReadAt)
              .limit(limit),
          ).pipe(
            Effect.map((rows) =>
              rows.map(
                (row) =>
                  ({
                    ...row,
                    since: utcOf(row.since),
                    nextReadAt: utcOf(row.nextReadAt),
                  }) as MailboxRow,
              ),
            ),
          ),
      };
    }),
  );

/** The `MatchIndex` on `inbox.matches` and `inbox.automation_misses`. */
export const DrizzleMatchIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    MatchIndex,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const toMatchRow = (row: typeof matches.$inferSelect): MatchRow =>
        ({
          automationId: row.automationId,
          commentId: row.commentId,
          outcome: row.outcome,
          status: row.status as ExecutionStatus,
          dmReplyId: row.dmReplyId,
          publicReplyId: row.publicReplyId,
          dmStatus: row.dmStatus as DeliveryStatus | null,
          publicReplyStatus: row.publicReplyStatus as DeliveryStatus | null,
          failureCode: row.failureCode,
          at: utcOf(row.at),
          ...(row.updatedAt === null ? {} : { updatedAt: utcOf(row.updatedAt) }),
        }) as MatchRow;

      return {
        record: (row) =>
          Effect.gen(function* () {
            const [existing] = yield* run(
              db
                .select()
                .from(matches)
                .where(
                  and(
                    eq(matches.automationId, row.automationId),
                    eq(matches.commentId, row.commentId),
                  ),
                )
                .limit(1),
            );
            let status: ExecutionStatus = executionStatusOf(row);
            let dmReplyId = row.dmReplyId ?? null;
            let publicReplyId = row.publicReplyId ?? null;
            let dmStatus: DeliveryStatus | null = row.dmStatus ?? null;
            let publicReplyStatus: DeliveryStatus | null = row.publicReplyStatus ?? null;
            let failureCode: string | null = row.failureCode ?? null;
            let updatedAt = dateOf(row.updatedAt ?? row.at);

            if (
              existing !== undefined &&
              row.outcome._tag === "Replied" &&
              existing.outcome._tag === "Replied"
            ) {
              dmReplyId = row.dmReplyId ?? (existing.dmReplyId as typeof dmReplyId);
              publicReplyId = row.publicReplyId ?? (existing.publicReplyId as typeof publicReplyId);
              const existingDmStatus = existing.dmStatus as DeliveryStatus | null;
              const existingPubStatus = existing.publicReplyStatus as DeliveryStatus | null;
              dmStatus =
                existingDmStatus !== null && existingDmStatus !== "pending"
                  ? existingDmStatus
                  : dmStatus;
              publicReplyStatus =
                existingPubStatus !== null && existingPubStatus !== "pending"
                  ? existingPubStatus
                  : publicReplyStatus;
              const computed = computeMatchStatus({
                outcome: row.outcome,
                dmReplyId,
                publicReplyId,
                dmStatus,
                publicReplyStatus,
                dmFailureCode: dmStatus === "failed" ? existing.failureCode : null,
                publicFailureCode: publicReplyStatus === "failed" ? existing.failureCode : null,
              });
              status = computed.status;
              failureCode = computed.failureCode;
              if (existing.updatedAt !== null) updatedAt = existing.updatedAt;
            }

            const values = {
              automationId: row.automationId,
              commentId: row.commentId,
              outcome: row.outcome,
              status,
              dmReplyId,
              publicReplyId,
              dmStatus,
              publicReplyStatus,
              failureCode,
              at: dateOf(row.at),
              updatedAt,
            };
            yield* run(
              db
                .insert(matches)
                .values(values)
                .onConflictDoUpdate({
                  target: [matches.automationId, matches.commentId],
                  set: values,
                }),
            );
          }),
        attachPublicReply: ({ automationId, commentId, publicReplyId, at }) =>
          Effect.gen(function* () {
            const [existing] = yield* run(
              db
                .select()
                .from(matches)
                .where(
                  and(eq(matches.automationId, automationId), eq(matches.commentId, commentId)),
                )
                .limit(1),
            );
            if (existing === undefined || existing.outcome._tag !== "Replied") return;
            const dmStatus = existing.dmStatus as DeliveryStatus | null;
            const publicReplyStatus =
              (existing.publicReplyStatus as DeliveryStatus | null) ?? "pending";
            const computed = computeMatchStatus({
              outcome: existing.outcome as MatchRow["outcome"],
              dmReplyId: existing.dmReplyId as MatchRow["dmReplyId"] & (string | null),
              publicReplyId,
              dmStatus,
              publicReplyStatus,
              dmFailureCode: dmStatus === "failed" ? existing.failureCode : null,
              publicFailureCode: publicReplyStatus === "failed" ? existing.failureCode : null,
            });
            yield* run(
              db
                .update(matches)
                .set({
                  publicReplyId,
                  publicReplyStatus,
                  status: computed.status,
                  failureCode: computed.failureCode,
                  updatedAt: dateOf(at),
                })
                .where(
                  and(eq(matches.automationId, automationId), eq(matches.commentId, commentId)),
                ),
            );
          }),
        settleReply: ({ replyId, kind, deliveryStatus, failureCode, at }) =>
          Effect.gen(function* () {
            const matched = yield* run(
              db
                .select()
                .from(matches)
                .where(
                  kind === "dm"
                    ? eq(matches.dmReplyId, replyId)
                    : eq(matches.publicReplyId, replyId),
                ),
            );
            for (const existing of matched) {
              if (existing.outcome._tag !== "Replied") continue;
              const dmReplyId = existing.dmReplyId as MatchRow["dmReplyId"] & (string | null);
              const publicReplyId = existing.publicReplyId as MatchRow["publicReplyId"] &
                (string | null);
              const dmStatus =
                kind === "dm" ? deliveryStatus : (existing.dmStatus as DeliveryStatus | null);
              const publicReplyStatus =
                kind === "reply"
                  ? deliveryStatus
                  : (existing.publicReplyStatus as DeliveryStatus | null);
              let dmFailureCode: string | null = null;
              if (kind === "dm") {
                dmFailureCode = failureCode;
              } else if (dmStatus === "failed") {
                dmFailureCode = existing.failureCode;
              }
              let publicFailureCode: string | null = null;
              if (kind === "reply") {
                publicFailureCode = failureCode;
              } else if (publicReplyStatus === "failed") {
                publicFailureCode = existing.failureCode;
              }
              const computed = computeMatchStatus({
                outcome: existing.outcome as MatchRow["outcome"],
                dmReplyId,
                publicReplyId,
                dmStatus,
                publicReplyStatus,
                dmFailureCode,
                publicFailureCode,
              });
              yield* run(
                db
                  .update(matches)
                  .set({
                    dmStatus,
                    publicReplyStatus,
                    status: computed.status,
                    failureCode: computed.failureCode,
                    updatedAt: dateOf(at),
                  })
                  .where(
                    and(
                      eq(matches.automationId, existing.automationId),
                      eq(matches.commentId, existing.commentId),
                    ),
                  ),
              );
            }
          }),
        latest: (automationId, limit, status) =>
          run(
            db
              .select()
              .from(matches)
              .where(
                status === undefined
                  ? eq(matches.automationId, automationId)
                  : and(eq(matches.automationId, automationId), eq(matches.status, status)),
              )
              .orderBy(desc(matches.at), desc(matches.commentId))
              .limit(limit),
          ).pipe(Effect.map((rows) => rows.map(toMatchRow))),
        recordMiss: (row) =>
          Effect.gen(function* () {
            const values = {
              automationId: row.automationId,
              commentId: row.commentId,
              textSnippet: row.textSnippet,
              writtenAt: dateOf(row.writtenAt),
              at: dateOf(row.at),
            };
            yield* run(
              db
                .insert(automationMisses)
                .values(values)
                .onConflictDoUpdate({
                  target: [automationMisses.automationId, automationMisses.commentId],
                  set: values,
                }),
            );
            const overflow = yield* run(
              db
                .select({ commentId: automationMisses.commentId })
                .from(automationMisses)
                .where(eq(automationMisses.automationId, row.automationId))
                .orderBy(desc(automationMisses.at), desc(automationMisses.commentId))
                .offset(maxMissesPerAutomation),
            );
            if (overflow.length > 0) {
              yield* run(
                db.delete(automationMisses).where(
                  and(
                    eq(automationMisses.automationId, row.automationId),
                    inArray(
                      automationMisses.commentId,
                      overflow.map((item) => item.commentId),
                    ),
                  ),
                ),
              );
            }
          }),
        misses: (automationId, limit) =>
          run(
            db
              .select()
              .from(automationMisses)
              .where(eq(automationMisses.automationId, automationId))
              .orderBy(desc(automationMisses.at), desc(automationMisses.commentId))
              .limit(limit),
          ).pipe(
            Effect.map((rows) =>
              rows.map(
                (row) =>
                  ({
                    automationId: row.automationId,
                    commentId: row.commentId,
                    textSnippet: row.textSnippet,
                    writtenAt: utcOf(row.writtenAt),
                    at: utcOf(row.at),
                  }) as MissRow,
              ),
            ),
          ),
        recordMessageTrigger: ({ socialAccountId, platformMessageId, kind, at }) =>
          run(
            db
              .insert(automationTriggerHints)
              .values({
                socialAccountId,
                platformMessageId,
                kind,
                at: dateOf(at),
              })
              .onConflictDoUpdate({
                target: [
                  automationTriggerHints.socialAccountId,
                  automationTriggerHints.platformMessageId,
                ],
                set: { kind, at: dateOf(at) },
              }),
          ).pipe(Effect.asVoid),
        messageTrigger: (socialAccountId, platformMessageId) =>
          run(
            db
              .select({ kind: automationTriggerHints.kind })
              .from(automationTriggerHints)
              .where(
                and(
                  eq(automationTriggerHints.socialAccountId, socialAccountId),
                  eq(automationTriggerHints.platformMessageId, platformMessageId),
                ),
              )
              .limit(1),
          ).pipe(
            Effect.map((rows): MessageTriggerKind | null => {
              const kind = rows[0]?.kind;
              return kind === "story_reply" || kind === "story_mention" ? kind : null;
            }),
          ),
        remove: (automationId) =>
          Effect.all(
            [
              run(db.delete(matches).where(eq(matches.automationId, automationId))),
              run(
                db.delete(automationMisses).where(eq(automationMisses.automationId, automationId)),
              ),
            ],
            { concurrency: 1, discard: true },
          ),
      };
    }),
  );

/** The reviews sweep's `ReviewLocations` on `inbox.review_locations`. */
