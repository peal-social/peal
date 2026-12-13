import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ConversationNotFound,
  Forbidden,
  InvalidCursor,
  InvalidDateRange,
  InvalidRequest,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import {
  defaultInboxAnalyticsConversationsPageSize,
  defaultTopAccountsLimit,
} from "peal-contract/InboxAnalyticsGroup";
import { InboxPlatformSchema } from "peal-contract/platform";
import { PublicApi } from "peal-contract/PublicApi";
import { InboxAnalyticsStore } from "peal-domain-inbox/Analytics/InboxAnalyticsStore";
import {
  computeConversationMetrics,
  computeHeatmap,
  computeResponseTime,
  computeSourceBreakdown,
  computeTopAccounts,
  computeVolume,
  isValidTimeZone,
  resolveInboxDateRange,
} from "peal-domain-inbox/Analytics/Metrics";
import { readInbox, readMessages } from "peal-domain-inbox/Permissions";
import { Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import type { Permission } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { callerOf } from "./Domain.ts";
import { encodePublicConversationId, resolveConversationId } from "./MessagesGroupLive.ts";

const isContractPlatform = Schema.is(InboxPlatformSchema);
const isInboxPlatform = Schema.is(InboxPlatform);

const toContractPlatform = (platform: string) =>
  isContractPlatform(platform) ? platform : ("facebook" as const);

const requirePermission = Effect.fn(function* (
  requestHeaders: Parameters<typeof callerOf>[0],
  askedWorkspace: string | undefined,
  permission: Permission,
) {
  const { actor, workspaceId } = yield* callerOf(requestHeaders, askedWorkspace, { write: false });
  if (actor._tag !== "Member") {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }
  if (actor.workspaceId !== workspaceId) {
    return yield* WorkspaceNotFound.make({});
  }
  if (!actor.permissions.includes(permission)) {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }

  return { workspaceId };
});

const parseOffsetCursor = (cursor: string | undefined): Effect.Effect<number, InvalidCursor> => {
  if (cursor === undefined) return Effect.succeed(0);
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== raw) {
      return Effect.fail(InvalidCursor.make({}));
    }
    return Effect.succeed(parsed);
  } catch {
    return Effect.fail(InvalidCursor.make({}));
  }
};

const encodeOffsetCursor = (offset: number): string =>
  Buffer.from(String(offset), "utf8").toString("base64url");

const resolveRangeOrFail = Effect.fn(function* (
  from: Parameters<typeof resolveInboxDateRange>[1],
  to: Parameters<typeof resolveInboxDateRange>[2],
) {
  const now = yield* DateTime.now;
  const resolved = resolveInboxDateRange(now, from, to);
  if (!resolved.ok) {
    return yield* InvalidDateRange.make({
      message: `The range of days must run forwards and cover ${resolved.maxDays} days at most.`,
    });
  }

  return resolved.range;
});

const resolveTimeZoneOrFail = (timeZone: string | undefined) => {
  const tz = timeZone ?? "UTC";
  if (!isValidTimeZone(tz)) {
    return Effect.fail(
      InvalidRequest.make({
        field: "timeZone",
        message: "Must be a valid IANA time zone identifier (for example `UTC` or `Europe/Paris`).",
        issues: [{ path: ["query", "timeZone"], message: "Invalid IANA time zone." }],
      }),
    );
  }
  return Effect.succeed(tz);
};

const scopeOf = (query: { readonly socialAccountId?: string; readonly platform?: string }) => ({
  ...(query.socialAccountId === undefined
    ? {}
    : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
  ...(query.platform !== undefined && isInboxPlatform(query.platform)
    ? { platform: query.platform }
    : {}),
});

/**
 * Handlers for `/api/v1/analytics/inbox/*` (volume, heatmap, source-breakdown,
 * response-time, top-accounts, conversations, conversations/:conversationId).
 * Strictly read-only — never meters outbound messages or calls external platforms.
 */
export const InboxAnalyticsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "inboxAnalytics",
  (handlers) =>
    Effect.gen(function* () {
      const store = yield* InboxAnalyticsStore;

      return handlers
        .handle(
          "volume",
          Effect.fn(function* ({ headers, query, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readInbox,
            );
            const range = yield* resolveRangeOrFail(query.from, query.to);
            const timeZone = yield* resolveTimeZoneOrFail(query.timeZone);
            const events = yield* store.events(workspaceId, {
              fromUtc: range.fromUtc,
              toUtcExclusive: range.toUtcExclusive,
              ...scopeOf(query),
            });

            const report = computeVolume(events, range.days, timeZone);
            return {
              period: { from: range.from, to: range.to },
              timeZone,
              totals: report.totals,
              days: report.days,
            };
          }),
        )
        .handle(
          "heatmap",
          Effect.fn(function* ({ headers, query, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readInbox,
            );
            const range = yield* resolveRangeOrFail(query.from, query.to);
            const timeZone = yield* resolveTimeZoneOrFail(query.timeZone);
            const events = yield* store.events(workspaceId, {
              fromUtc: range.fromUtc,
              toUtcExclusive: range.toUtcExclusive,
              ...scopeOf(query),
            });

            const report = computeHeatmap(events, timeZone);
            return {
              period: { from: range.from, to: range.to },
              timeZone,
              total: report.total,
              cells: report.cells,
            };
          }),
        )
        .handle(
          "sourceBreakdown",
          Effect.fn(function* ({ headers, query, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readInbox,
            );
            const range = yield* resolveRangeOrFail(query.from, query.to);
            const events = yield* store.events(workspaceId, {
              fromUtc: range.fromUtc,
              toUtcExclusive: range.toUtcExclusive,
              ...scopeOf(query),
            });

            const report = computeSourceBreakdown(events);
            return {
              period: { from: range.from, to: range.to },
              total: report.total,
              byKind: report.byKind,
              byPlatform: report.byPlatform.map((row) => ({
                ...row,
                platform: toContractPlatform(row.platform),
              })),
            };
          }),
        )
        .handle(
          "responseTime",
          Effect.fn(function* ({ headers, query, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readInbox,
            );
            const range = yield* resolveRangeOrFail(query.from, query.to);
            const convs = yield* store.conversations(workspaceId, {
              fromUtc: range.fromUtc,
              toUtcExclusive: range.toUtcExclusive,
              ...scopeOf(query),
            });

            const report = computeResponseTime(convs);
            return {
              period: { from: range.from, to: range.to },
              ...report,
            };
          }),
        )
        .handle(
          "topAccounts",
          Effect.fn(function* ({ headers, query, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readInbox,
            );
            const range = yield* resolveRangeOrFail(query.from, query.to);
            const scope = scopeOf(query);
            const [events, convs] = yield* Effect.all(
              [
                store.events(workspaceId, {
                  fromUtc: range.fromUtc,
                  toUtcExclusive: range.toUtcExclusive,
                  ...scope,
                }),
                store.conversations(workspaceId, {
                  fromUtc: range.fromUtc,
                  toUtcExclusive: range.toUtcExclusive,
                  ...scope,
                }),
              ],
              { concurrency: 1 },
            );

            const rows = computeTopAccounts(events, convs, query.limit ?? defaultTopAccountsLimit);
            return {
              period: { from: range.from, to: range.to },
              items: rows.map((row) => ({
                ...row,
                platform: toContractPlatform(row.platform),
              })),
            };
          }),
        )
        .handle(
          "conversations",
          Effect.fn(function* ({ headers, query, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readMessages,
            );
            const range = yield* resolveRangeOrFail(query.from, query.to);
            const offset = yield* parseOffsetCursor(query.cursor);
            const limit = query.limit ?? defaultInboxAnalyticsConversationsPageSize;
            const convs = yield* store.conversations(workspaceId, {
              fromUtc: range.fromUtc,
              toUtcExclusive: range.toUtcExclusive,
              ...scopeOf(query),
              ...(query.status === undefined ? {} : { status: query.status }),
            });

            const slice = convs.slice(offset, offset + limit);
            const next = offset + limit < convs.length ? encodeOffsetCursor(offset + limit) : null;
            return {
              period: { from: range.from, to: range.to },
              items: slice.map((record) => {
                const m = computeConversationMetrics(record);
                return {
                  conversationId: encodePublicConversationId(m.conversationId),
                  socialAccountId: m.socialAccountId,
                  platform: toContractPlatform(m.platform),
                  status: m.status,
                  inboundCount: m.inboundCount,
                  outboundCount: m.outboundCount,
                  totalMessages: m.totalMessages,
                  firstInboundAt: m.firstInboundAt,
                  firstOutboundAt: m.firstOutboundAt,
                  firstResponseSeconds: m.firstResponseSeconds,
                  resolutionSeconds: m.resolutionSeconds,
                  lastMessageAt: m.lastMessageAt,
                };
              }),
              nextCursor: next,
            };
          }),
        )
        .handle(
          "conversation",
          Effect.fn(function* ({ headers, params, request }) {
            const { workspaceId } = yield* requirePermission(
              request.headers,
              headers["peal-workspace"],
              readMessages,
            );
            const found = yield* store.conversation(
              workspaceId,
              resolveConversationId(params.conversationId),
            );
            if (Option.isNone(found)) {
              return yield* ConversationNotFound.make({ conversationId: params.conversationId });
            }

            const m = computeConversationMetrics(found.value);
            return {
              conversationId: encodePublicConversationId(m.conversationId),
              socialAccountId: m.socialAccountId,
              platform: toContractPlatform(m.platform),
              status: m.status,
              inboundCount: m.inboundCount,
              outboundCount: m.outboundCount,
              totalMessages: m.totalMessages,
              firstInboundAt: m.firstInboundAt,
              firstOutboundAt: m.firstOutboundAt,
              firstResponseSeconds: m.firstResponseSeconds,
              resolutionSeconds: m.resolutionSeconds,
              turnCount: m.turnCount,
              averageReplyGapSeconds: m.averageReplyGapSeconds,
              lastMessageAt: m.lastMessageAt,
            };
          }),
        );
    }),
);
