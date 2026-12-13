import * as DateTime from "effect/DateTime";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { ConversationId } from "../Conversation/Conversation.id.ts";
import type { ConversationStatus } from "../Conversation/ConversationStore.ts";
import type { Platform } from "../Platform.ts";
import type { ConversationAnalyticsRecord, InboxActivityEvent } from "./InboxAnalyticsStore.ts";

export const defaultInboxAnalyticsDays = 30;
export const maxInboxAnalyticsDays = 366;

const msPerDay = 86_400_000;

export interface ResolvedDateRange {
  readonly from: CalendarDay;
  readonly to: CalendarDay;
  readonly fromUtc: DateTime.Utc;
  readonly toUtcExclusive: DateTime.Utc;
  readonly days: ReadonlyArray<CalendarDay>;
}

const dayStartMs = (day: CalendarDay): number => Date.parse(`${day}T00:00:00.000Z`);

const utcDayOf = (ms: number): CalendarDay =>
  CalendarDay.make(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(ms)));

/** Resolves an optional `[from, to]` UTC calendar day range (inclusive). */
export const resolveInboxDateRange = (
  now: DateTime.Utc,
  from?: CalendarDay,
  to?: CalendarDay,
):
  | { readonly ok: true; readonly range: ResolvedDateRange }
  | { readonly ok: false; readonly maxDays: number } => {
  const todayMs = dayStartMs(CalendarDay.make(DateTime.formatIsoDateUtc(now)));
  const resolvedTo = to ?? utcDayOf(todayMs);
  const resolvedFrom =
    from ?? utcDayOf(dayStartMs(resolvedTo) - (defaultInboxAnalyticsDays - 1) * msPerDay);
  const startMs = dayStartMs(resolvedFrom);
  const endMs = dayStartMs(resolvedTo);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs > endMs) {
    return { ok: false, maxDays: maxInboxAnalyticsDays };
  }
  const spanDays = Math.floor((endMs - startMs) / msPerDay) + 1;
  if (spanDays > maxInboxAnalyticsDays) {
    return { ok: false, maxDays: maxInboxAnalyticsDays };
  }
  const days: Array<CalendarDay> = [];
  for (let i = 0; i < spanDays; i++) {
    days.push(utcDayOf(startMs + i * msPerDay));
  }
  return {
    ok: true,
    range: {
      from: resolvedFrom,
      to: resolvedTo,
      fromUtc: DateTime.makeUnsafe(startMs),
      toUtcExclusive: DateTime.makeUnsafe(endMs + msPerDay),
      days,
    },
  };
};

/** Validates an IANA time zone identifier (for example `UTC`, `America/New_York`, `Europe/Paris`). */
export const isValidTimeZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

const weekdayIndex = new Map<string, number>([
  ["Sun", 0],
  ["Mon", 1],
  ["Tue", 2],
  ["Wed", 3],
  ["Thu", 4],
  ["Fri", 5],
  ["Sat", 6],
]);

const zonedPartsOf = (at: DateTime.Utc, timeZone: string) => {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(DateTime.toDateUtc(at));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const dayOfWeek = weekdayIndex.get(get("weekday")) ?? 0;
  const hour = Number.parseInt(get("hour"), 10) % 24;
  return { date, dayOfWeek, hour };
};

export interface VolumeBucket {
  readonly date: string;
  readonly inbound: number;
  readonly outbound: number;
  readonly comments: number;
  readonly reviews: number;
  readonly mentions: number;
  readonly total: number;
}

export interface VolumeReport {
  readonly totals: {
    readonly inbound: number;
    readonly outbound: number;
    readonly comments: number;
    readonly reviews: number;
    readonly mentions: number;
    readonly total: number;
  };
  readonly days: ReadonlyArray<VolumeBucket>;
}

/** Daily activity volume across all inbox channels. */
export const computeVolume = (
  events: ReadonlyArray<InboxActivityEvent>,
  days: ReadonlyArray<CalendarDay>,
  timeZone: string,
): VolumeReport => {
  const map = new Map<
    string,
    { inbound: number; outbound: number; comments: number; reviews: number; mentions: number }
  >();
  for (const day of days) {
    map.set(day, { inbound: 0, outbound: 0, comments: 0, reviews: 0, mentions: 0 });
  }
  const totals = { inbound: 0, outbound: 0, comments: 0, reviews: 0, mentions: 0, total: 0 };

  for (const event of events) {
    const date =
      timeZone === "UTC"
        ? DateTime.formatIsoDateUtc(event.at)
        : zonedPartsOf(event.at, timeZone).date;
    let bucket = map.get(date);
    if (bucket === undefined) {
      bucket = { inbound: 0, outbound: 0, comments: 0, reviews: 0, mentions: 0 };
      map.set(date, bucket);
    }
    if (event.kind === "dm_inbound") {
      bucket.inbound += 1;
      totals.inbound += 1;
    } else if (event.kind === "dm_outbound") {
      bucket.outbound += 1;
      totals.outbound += 1;
    } else if (event.kind === "comment") {
      bucket.comments += 1;
      totals.comments += 1;
    } else if (event.kind === "review") {
      bucket.reviews += 1;
      totals.reviews += 1;
    } else {
      bucket.mentions += 1;
      totals.mentions += 1;
    }
    totals.total += 1;
  }

  const orderedDays = [...map.entries()]
    .toSorted(([a], [b]) => {
      if (a < b) return -1;
      if (a > b) return 1;
      return 0;
    })
    .map(([date, b]) => ({
      date,
      inbound: b.inbound,
      outbound: b.outbound,
      comments: b.comments,
      reviews: b.reviews,
      mentions: b.mentions,
      total: b.inbound + b.outbound + b.comments + b.reviews + b.mentions,
    }));

  return { totals, days: orderedDays };
};

export interface HeatmapCell {
  readonly dayOfWeek: number;
  readonly hour: number;
  readonly count: number;
  readonly inbound: number;
  readonly outbound: number;
  readonly comments: number;
  readonly reviews: number;
  readonly mentions: number;
}

export interface HeatmapReport {
  readonly total: number;
  readonly cells: ReadonlyArray<HeatmapCell>;
}

/** 7 (Sun=0..Sat=6) x 24 (0..23) activity heatmap in `timeZone`. */
export const computeHeatmap = (
  events: ReadonlyArray<InboxActivityEvent>,
  timeZone: string,
): HeatmapReport => {
  const grid: Array<{
    dayOfWeek: number;
    hour: number;
    count: number;
    inbound: number;
    outbound: number;
    comments: number;
    reviews: number;
    mentions: number;
  }> = [];
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      grid.push({
        dayOfWeek: d,
        hour: h,
        count: 0,
        inbound: 0,
        outbound: 0,
        comments: 0,
        reviews: 0,
        mentions: 0,
      });
    }
  }
  let total = 0;
  for (const event of events) {
    const { dayOfWeek, hour } = zonedPartsOf(event.at, timeZone);
    const cell = grid[dayOfWeek * 24 + hour];
    if (cell === undefined) continue;
    cell.count += 1;
    total += 1;
    if (event.kind === "dm_inbound") cell.inbound += 1;
    else if (event.kind === "dm_outbound") cell.outbound += 1;
    else if (event.kind === "comment") cell.comments += 1;
    else if (event.kind === "review") cell.reviews += 1;
    else cell.mentions += 1;
  }
  return { total, cells: grid };
};

const roundShare = (part: number, total: number): number =>
  total === 0 ? 0 : Math.round((part / total) * 10_000) / 10_000;

export type SourceKind = "dm" | "comment" | "review" | "mention";

export interface SourceBreakdownReport {
  readonly total: number;
  readonly byKind: ReadonlyArray<{
    readonly kind: SourceKind;
    readonly count: number;
    readonly share: number;
  }>;
  readonly byPlatform: ReadonlyArray<{
    readonly platform: Platform;
    readonly inboundMessages: number;
    readonly outboundMessages: number;
    readonly comments: number;
    readonly reviews: number;
    readonly mentions: number;
    readonly total: number;
    readonly share: number;
  }>;
}

/** Breakdown of inbox activity by channel kind (`dm`, `comment`, `review`, `mention`) and platform. */
export const computeSourceBreakdown = (
  events: ReadonlyArray<InboxActivityEvent>,
): SourceBreakdownReport => {
  const kindCounts: Record<SourceKind, number> = { dm: 0, comment: 0, review: 0, mention: 0 };
  const platforms = new Map<
    Platform,
    {
      inboundMessages: number;
      outboundMessages: number;
      comments: number;
      reviews: number;
      mentions: number;
    }
  >();

  for (const event of events) {
    let row = platforms.get(event.platform);
    if (row === undefined) {
      row = { inboundMessages: 0, outboundMessages: 0, comments: 0, reviews: 0, mentions: 0 };
      platforms.set(event.platform, row);
    }
    if (event.kind === "dm_inbound") {
      kindCounts.dm += 1;
      row.inboundMessages += 1;
    } else if (event.kind === "dm_outbound") {
      kindCounts.dm += 1;
      row.outboundMessages += 1;
    } else if (event.kind === "comment") {
      kindCounts.comment += 1;
      row.comments += 1;
    } else if (event.kind === "review") {
      kindCounts.review += 1;
      row.reviews += 1;
    } else {
      kindCounts.mention += 1;
      row.mentions += 1;
    }
  }

  const total = events.length;
  const byKind = (["dm", "comment", "review", "mention"] as const).map((kind) => ({
    kind,
    count: kindCounts[kind],
    share: roundShare(kindCounts[kind], total),
  }));

  const byPlatform = [...platforms.entries()]
    .map(([platform, r]) => {
      const platformTotal =
        r.inboundMessages + r.outboundMessages + r.comments + r.reviews + r.mentions;
      return {
        platform,
        inboundMessages: r.inboundMessages,
        outboundMessages: r.outboundMessages,
        comments: r.comments,
        reviews: r.reviews,
        mentions: r.mentions,
        total: platformTotal,
        share: roundShare(platformTotal, total),
      };
    })
    .toSorted((a, b) => b.total - a.total || (a.platform < b.platform ? -1 : 1));

  return { total, byKind, byPlatform };
};

export interface ConversationMetrics {
  readonly conversationId: ConversationId;
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
  readonly status: ConversationStatus;
  readonly inboundCount: number;
  readonly outboundCount: number;
  readonly totalMessages: number;
  readonly firstInboundAt: DateTime.Utc | null;
  readonly firstOutboundAt: DateTime.Utc | null;
  readonly firstResponseSeconds: number | null;
  readonly resolutionSeconds: number | null;
  readonly turnCount: number;
  readonly averageReplyGapSeconds: number | null;
  readonly lastMessageAt: DateTime.Utc;
}

/** Computes response-time, resolution-time, and turn metrics for one conversation. */
export const computeConversationMetrics = (
  record: ConversationAnalyticsRecord,
): ConversationMetrics => {
  const sorted = [...record.messages].toSorted(
    (a, b) => DateTime.toEpochMillis(a.sentAt) - DateTime.toEpochMillis(b.sentAt),
  );
  let inboundCount = 0;
  let outboundCount = 0;
  let firstInboundAt: DateTime.Utc | null = null;
  let firstOutboundAt: DateTime.Utc | null = null;
  let firstResponseSeconds: number | null = null;
  let lastOutboundAt: DateTime.Utc | null = null;
  let turnCount = 0;
  let prevDir: boolean | null = null;
  let waitingInboundMs: number | null = null;
  const replyGaps: Array<number> = [];

  for (const msg of sorted) {
    const ms = DateTime.toEpochMillis(msg.sentAt);
    if (prevDir === null || prevDir !== msg.fromSocialAccount) {
      turnCount += 1;
      prevDir = msg.fromSocialAccount;
    }
    if (!msg.fromSocialAccount) {
      inboundCount += 1;
      if (firstInboundAt === null) firstInboundAt = msg.sentAt;
      if (waitingInboundMs === null) waitingInboundMs = ms;
    } else {
      outboundCount += 1;
      if (firstOutboundAt === null) firstOutboundAt = msg.sentAt;
      lastOutboundAt = msg.sentAt;
      if (
        firstInboundAt !== null &&
        firstResponseSeconds === null &&
        ms >= DateTime.toEpochMillis(firstInboundAt)
      ) {
        firstResponseSeconds = Math.round((ms - DateTime.toEpochMillis(firstInboundAt)) / 1000);
      }
      if (waitingInboundMs !== null && ms >= waitingInboundMs) {
        replyGaps.push(Math.round((ms - waitingInboundMs) / 1000));
        waitingInboundMs = null;
      }
    }
  }

  let resolutionSeconds: number | null = null;
  if (record.status === "archived" && firstInboundAt !== null) {
    const endAt = lastOutboundAt ?? record.lastMessageAt;
    const diffMs = Math.max(
      0,
      DateTime.toEpochMillis(endAt) - DateTime.toEpochMillis(firstInboundAt),
    );
    resolutionSeconds = Math.round(diffMs / 1000);
  }

  const averageReplyGapSeconds =
    replyGaps.length === 0
      ? null
      : Math.round(replyGaps.reduce((sum, v) => sum + v, 0) / replyGaps.length);

  return {
    conversationId: record.conversationId,
    socialAccountId: record.socialAccountId,
    platform: record.platform,
    status: record.status,
    inboundCount,
    outboundCount,
    totalMessages: sorted.length,
    firstInboundAt,
    firstOutboundAt,
    firstResponseSeconds,
    resolutionSeconds,
    turnCount,
    averageReplyGapSeconds,
    lastMessageAt: record.lastMessageAt,
  };
};

const medianOf = (values: ReadonlyArray<number>): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
};

const percentileOf = (values: ReadonlyArray<number>, p: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].toSorted((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
};

const averageOf = (values: ReadonlyArray<number>): number | null => {
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
};

export interface ResponseTimeReport {
  readonly conversationsAnalyzed: number;
  readonly respondedCount: number;
  readonly medianFirstResponseSeconds: number | null;
  readonly p95FirstResponseSeconds: number | null;
  readonly avgFirstResponseSeconds: number | null;
  readonly resolvedCount: number;
  readonly medianResolutionSeconds: number | null;
  readonly p95ResolutionSeconds: number | null;
  readonly avgResolutionSeconds: number | null;
}

/** Computes aggregate median/p95/avg first-response and resolution times across conversations. */
export const computeResponseTime = (
  records: ReadonlyArray<ConversationAnalyticsRecord>,
): ResponseTimeReport => {
  const firstResponses: Array<number> = [];
  const resolutions: Array<number> = [];
  for (const record of records) {
    const metrics = computeConversationMetrics(record);
    if (metrics.firstResponseSeconds !== null) firstResponses.push(metrics.firstResponseSeconds);
    if (metrics.resolutionSeconds !== null) resolutions.push(metrics.resolutionSeconds);
  }
  return {
    conversationsAnalyzed: records.length,
    respondedCount: firstResponses.length,
    medianFirstResponseSeconds: medianOf(firstResponses),
    p95FirstResponseSeconds: percentileOf(firstResponses, 95),
    avgFirstResponseSeconds: averageOf(firstResponses),
    resolvedCount: resolutions.length,
    medianResolutionSeconds: medianOf(resolutions),
    p95ResolutionSeconds: percentileOf(resolutions, 95),
    avgResolutionSeconds: averageOf(resolutions),
  };
};

export interface TopAccountRow {
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
  readonly inboundMessages: number;
  readonly outboundMessages: number;
  readonly comments: number;
  readonly reviews: number;
  readonly mentions: number;
  readonly total: number;
  readonly medianFirstResponseSeconds: number | null;
}

/** Ranks connected social accounts by total inbox volume, with median first-response seconds. */
export const computeTopAccounts = (
  events: ReadonlyArray<InboxActivityEvent>,
  conversations: ReadonlyArray<ConversationAnalyticsRecord>,
  limit: number,
): ReadonlyArray<TopAccountRow> => {
  const accounts = new Map<
    SocialAccountId,
    {
      platform: Platform;
      inboundMessages: number;
      outboundMessages: number;
      comments: number;
      reviews: number;
      mentions: number;
      firstResponses: Array<number>;
    }
  >();

  const ensure = (socialAccountId: SocialAccountId, platform: Platform) => {
    let row = accounts.get(socialAccountId);
    if (row === undefined) {
      row = {
        platform,
        inboundMessages: 0,
        outboundMessages: 0,
        comments: 0,
        reviews: 0,
        mentions: 0,
        firstResponses: [],
      };
      accounts.set(socialAccountId, row);
    }
    return row;
  };

  for (const event of events) {
    const row = ensure(event.socialAccountId, event.platform);
    if (event.kind === "dm_inbound") row.inboundMessages += 1;
    else if (event.kind === "dm_outbound") row.outboundMessages += 1;
    else if (event.kind === "comment") row.comments += 1;
    else if (event.kind === "review") row.reviews += 1;
    else row.mentions += 1;
  }

  for (const conv of conversations) {
    const metrics = computeConversationMetrics(conv);
    if (metrics.firstResponseSeconds !== null) {
      ensure(conv.socialAccountId, conv.platform).firstResponses.push(metrics.firstResponseSeconds);
    }
  }

  return [...accounts.entries()]
    .map(([socialAccountId, r]) => ({
      socialAccountId,
      platform: r.platform,
      inboundMessages: r.inboundMessages,
      outboundMessages: r.outboundMessages,
      comments: r.comments,
      reviews: r.reviews,
      mentions: r.mentions,
      total: r.inboundMessages + r.outboundMessages + r.comments + r.reviews + r.mentions,
      medianFirstResponseSeconds: medianOf(r.firstResponses),
    }))
    .toSorted((a, b) => b.total - a.total || (a.socialAccountId < b.socialAccountId ? -1 : 1))
    .slice(0, Math.max(1, limit));
};
