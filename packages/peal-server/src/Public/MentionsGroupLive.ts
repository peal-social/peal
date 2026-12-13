import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Forbidden,
  InvalidCursor,
  InvalidRequest,
  MentionNotFound,
  MentionReplyUnavailable,
  PlatformNotSupported,
  ReplyEmpty,
  ReplyTooLong,
  SocialAccountNotFound,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import {
  defaultMentionPageSize,
  maxMentionReplyBytes,
  type MentionSchema,
} from "peal-contract/MentionsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { Announcements } from "peal-domain-inbox/Announcements";
import { MentionId } from "peal-domain-inbox/Mention/Mention.id";
import {
  type MentionFact,
  MentionPlatform,
  MentionStore,
} from "peal-domain-inbox/Mention/MentionStore";
import { parseCursor } from "peal-domain-inbox/Page";
import { readInbox, replyInInbox } from "peal-domain-inbox/Permissions";
import type { Permission } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { InboxGate } from "../Inbox/GateLive.ts";
import { InboxRefused } from "../Inbox/InboxPlatforms.ts";
import { randomUuid } from "../RandomIds.ts";
import { callerOf, idempotency } from "./Domain.ts";

type PublicMention = typeof MentionSchema.Type;

const isMentionPlatform = Schema.is(MentionPlatform);
const mentionIdPrefix = "mnt_";

/** URL-safe public mention id (no slashes, compatible with Peal's path spelling rules). */
export const encodePublicMentionId = (mentionId: MentionId): string =>
  `${mentionIdPrefix}${Buffer.from(mentionId, "utf8").toString("base64url")}`;

/** Resolves a public `{mentionId}` back into the domain's `MentionId`. */
export const resolveMentionId = (raw: string): MentionId => {
  if (raw.startsWith(mentionIdPrefix)) {
    const decoded = Buffer.from(raw.slice(mentionIdPrefix.length), "base64url").toString("utf8");
    if (decoded !== "") return MentionId.make(decoded);
  }
  return MentionId.make(raw);
};

const mentionOf = (row: MentionFact): PublicMention => ({
  id: encodePublicMentionId(row.mentionId),
  platformMentionId: row.platformMentionId,
  socialAccountId: row.socialAccountId,
  platform: row.platform,
  kind: row.kind,
  mediaId: row.mediaId,
  commentId: row.commentId,
  author: row.author,
  text: row.text,
  permalink: row.permalink,
  mentionedAt: row.mentionedAt,
  receivedAt: row.receivedAt,
  repliedAt: row.repliedAt,
  lastReplyId: row.lastReplyId,
});

const requireInboxPermission = Effect.fn(function* (
  requestHeaders: Parameters<typeof callerOf>[0],
  askedWorkspace: string | undefined,
  permission: Permission,
  write: boolean,
) {
  const { actor, workspaceId } = yield* callerOf(requestHeaders, askedWorkspace, { write });
  if (actor._tag !== "Member") {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }
  if (actor.workspaceId !== workspaceId) {
    return yield* WorkspaceNotFound.make({});
  }
  if (
    !actor.permissions.includes(permission) ||
    (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
  ) {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }

  return { actor, workspaceId };
});

/**
 * The mentions group (`/api/v1/inbox/mentions`), backed by `MentionStore`,
 * `InboxGate`, and `Announcements` for `mention.received` webhooks.
 */
export const MentionsGroupLive = HttpApiBuilder.group(PublicApi, "mentions", (handlers) =>
  Effect.gen(function* () {
    const mentionStore = yield* MentionStore;
    const socialAccountsInternal = yield* SocialAccountsInternalApi.Client;
    const inboxGateOption = yield* Effect.serviceOption(InboxGate);
    const announcementsOption = yield* Effect.serviceOption(Announcements);

    const refreshMentionsForAccount = Effect.fn(function* (
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      platform: MentionPlatform,
    ) {
      if (Option.isNone(inboxGateOption)) return;
      const now = yield* DateTime.now;
      const readResult = yield* inboxGateOption.value
        .through(socialAccountId, ({ adapter, secret }) =>
          adapter.mentions === undefined
            ? Effect.succeed({ _tag: "PutOff" as const, until: null })
            : adapter.mentions.read({ secret }),
        )
        .pipe(Effect.orElseSucceed(() => ({ _tag: "PutOff" as const, until: null })));
      if (readResult._tag !== "Read") return;
      const facts: ReadonlyArray<MentionFact> = readResult.mentions.map((item) => ({
        mentionId: MentionId.make(`${socialAccountId}/${item.platformMentionId}`),
        workspaceId,
        socialAccountId,
        platform,
        platformMentionId: item.platformMentionId,
        kind: item.kind,
        mediaId: item.mediaId,
        commentId: item.commentId,
        author: item.author,
        text: item.text,
        permalink: item.permalink,
        mentionedAt: item.mentionedAt,
        receivedAt: now,
        repliedAt: null,
        lastReplyId: null,
      }));
      const { received } = yield* mentionStore.upsert(facts);
      if (received.length > 0 && Option.isSome(announcementsOption)) {
        for (const item of received) {
          yield* announcementsOption.value.announce({
            _tag: "MentionReceived",
            eventId: `mention-sync:${item.mentionId}`,
            workspaceId,
            occurredAt: item.mentionedAt,
            socialAccountId,
            platform,
            mentionId: item.mentionId,
            mediaId: item.mediaId,
            commentId: item.commentId,
          });
        }
      }
    });

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            readInbox,
            false,
          );
          const after =
            query.cursor === undefined
              ? Option.none()
              : yield* Option.match(parseCursor(query.cursor), {
                  onNone: () => Effect.fail(InvalidCursor.make({})),
                  onSome: (end) => Effect.succeedSome(end),
                });

          if (query.socialAccountId !== undefined) {
            const accountId = SocialAccountId.make(query.socialAccountId);
            const access = yield* socialAccountsInternal.Access.get(accountId, {
              atLeast: [],
            }).pipe(Effect.orDie);
            if (
              access === null ||
              access._tag !== "Connected" ||
              access.workspaceId !== workspaceId
            ) {
              return yield* SocialAccountNotFound.make({ socialAccountId: query.socialAccountId });
            }
            if (!isMentionPlatform(access.platform)) {
              return yield* PlatformNotSupported.make({
                platform: access.platform,
                message: `Platform "${access.platform}" does not support public inbox mentions. Supported platforms: instagram, facebook, linkedin.`,
              });
            }
            if (query.refresh === "true" && !access.disabled && !access.reconnectNeeded) {
              yield* refreshMentionsForAccount(workspaceId, accountId, access.platform);
            }
          } else if (query.refresh === "true") {
            const holdings = yield* socialAccountsInternal.Holdings.get(workspaceId, {
              atLeast: [],
            }).pipe(Effect.orDie);
            const accesses = yield* Effect.forEach(
              holdings?.accounts ?? [],
              (accountId) =>
                Effect.map(
                  socialAccountsInternal.Access.get(accountId, { atLeast: [] }).pipe(Effect.orDie),
                  (access) => ({ accountId, access }),
                ),
              { concurrency: 8 },
            );
            for (const { accountId, access } of accesses) {
              if (
                access === null ||
                access._tag !== "Connected" ||
                access.disabled ||
                access.reconnectNeeded
              ) {
                continue;
              }
              if (!isMentionPlatform(access.platform)) continue;
              if (query.platform !== undefined && access.platform !== query.platform) continue;
              yield* refreshMentionsForAccount(workspaceId, accountId, access.platform);
            }
          }

          const page = yield* mentionStore.page(
            workspaceId,
            {
              ...(query.socialAccountId === undefined
                ? {}
                : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
              ...(query.platform === undefined ? {} : { platform: query.platform }),
              ...(query.kind === undefined ? {} : { kind: query.kind }),
              ...(query.replied === undefined ? {} : { replied: query.replied === "true" }),
            },
            { after, take: query.limit ?? defaultMentionPageSize },
          );

          return {
            items: page.entries.map(mentionOf),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "reply",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId } = yield* requireInboxPermission(
            request.headers,
            headers["peal-workspace"],
            replyInInbox,
            true,
          );
          const trimmed = payload.text.trim();
          if (trimmed === "") {
            return yield* ReplyEmpty.make({});
          }
          const byteLength = Buffer.byteLength(trimmed, "utf8");
          if (byteLength > maxMentionReplyBytes) {
            return yield* ReplyTooLong.make({ length: byteLength, maximum: maxMentionReplyBytes });
          }

          let storedMention: MentionFact | null = null;
          let socialAccountId: SocialAccountId;
          let mediaId: string | null;
          let commentId: string | null;

          if (payload.mentionId !== undefined) {
            const resolvedId = resolveMentionId(payload.mentionId);
            const found = yield* mentionStore.get(resolvedId);
            if (Option.isNone(found) || found.value.workspaceId !== workspaceId) {
              return yield* MentionNotFound.make({ mentionId: payload.mentionId });
            }
            storedMention = found.value;
            socialAccountId = storedMention.socialAccountId;
            mediaId = payload.mediaId ?? storedMention.mediaId;
            commentId = payload.commentId ?? storedMention.commentId;
          } else {
            if (payload.socialAccountId === undefined || payload.socialAccountId.trim() === "") {
              const message =
                "Provide either `mentionId` or `socialAccountId` with `mediaId`/`commentId`.";
              return yield* InvalidRequest.make({
                field: "mentionId",
                message,
                issues: [{ path: ["body", "mentionId"], message }],
              });
            }
            socialAccountId = SocialAccountId.make(payload.socialAccountId);
            mediaId = payload.mediaId ?? null;
            commentId = payload.commentId ?? null;
            if (mediaId === null && commentId === null) {
              const message = "Provide at least one of `mediaId` or `commentId`.";
              return yield* InvalidRequest.make({
                field: "mediaId",
                message,
                issues: [{ path: ["body", "mediaId"], message }],
              });
            }
          }

          const access = yield* socialAccountsInternal.Access.get(socialAccountId, {
            atLeast: [],
          }).pipe(Effect.orDie);
          if (
            access === null ||
            access._tag !== "Connected" ||
            access.workspaceId !== workspaceId
          ) {
            return yield* SocialAccountNotFound.make({ socialAccountId });
          }
          if (!isMentionPlatform(access.platform)) {
            return yield* PlatformNotSupported.make({
              platform: access.platform,
              message: `Platform "${access.platform}" does not support public mention replies. Supported platforms: instagram, facebook, linkedin.`,
            });
          }
          if (access.disabled || access.reconnectNeeded) {
            return yield* MentionReplyUnavailable.make({
              reason: access.reconnectNeeded ? "reconnectNeeded" : "disabled",
            });
          }
          if (access.platform === "instagram" && (mediaId === null || mediaId === "")) {
            const message = "Instagram mention replies require `mediaId`.";
            return yield* InvalidRequest.make({
              field: "mediaId",
              message,
              issues: [{ path: ["body", "mediaId"], message }],
            });
          }
          if (Option.isNone(inboxGateOption)) {
            return yield* MentionReplyUnavailable.make({ reason: "platformUnavailable" });
          }

          const startedAt = yield* DateTime.now;
          const { commandId } = yield* idempotency(
            workspaceId,
            "mentions.reply",
            headers["idempotency-key"],
            { socialAccountId, mediaId, commentId, text: trimmed },
          );
          const idempotencyKey = commandId ?? `mention-reply-${yield* randomUuid}`;

          const sent = yield* inboxGateOption.value
            .through(socialAccountId, ({ adapter, secret }) =>
              adapter.mentions === undefined
                ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
                : adapter.mentions.reply({
                    secret,
                    mediaId,
                    commentId,
                    text: trimmed,
                    idempotencyKey,
                    startedAt,
                  }),
            )
            .pipe(
              Effect.mapError((failed) => MentionReplyUnavailable.make({ reason: failed.reason })),
            );

          if (sent._tag !== "Sent") {
            return yield* MentionReplyUnavailable.make({ reason: sent.reason });
          }

          if (storedMention !== null) {
            yield* mentionStore.markReplied(
              storedMention.mentionId,
              sent.platformReplyId,
              startedAt,
            );
          }

          return {
            mentionId:
              storedMention === null ? null : encodePublicMentionId(storedMention.mentionId),
            socialAccountId,
            platform: access.platform,
            replyId: sent.platformReplyId,
            permalink: sent.permalink,
          };
        }),
      );
  }),
);
