import * as DateTime from "effect/DateTime";
import {
  addCalendarDays,
  dayOfWeekInZone,
  formatDateKey,
  formatDateTimeInZone,
  parseLocalDateTimeInput,
  scheduledEpochMsOf,
  utcToLocalDateTimeInput,
  zonedPartsOfEpochMs,
} from "../app/ScheduleTime.ts";
import type { SamplePost, SampleWorkspace } from "./WorkspaceData.ts";

/** The day the sample data was written for. The demo moves it to the visitor's current day. */
const SAMPLE_TODAY = { day: 16, month: 12, year: 2026 } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const DATE_LABEL =
  /(?:(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)(, ))?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?:, (\d{4}))?/u;
const TIME_LABEL = /(\d{2}):(\d{2})(?::(\d{2}))?(?: ([AP]M))?$/u;

/**
 * Days from today for each demo post. Upcoming posts start tomorrow and past ones ended before
 * today, so their statuses hold at any hour. Past days match the webhook logs of the same posts.
 */
const POST_DAYS_FROM_TODAY: ReadonlyMap<string, number> = new Map([
  ["post_release_video", -5],
  ["post_fb_retry", -2],
  ["post_launch_carousel", 1],
  ["post_story_reel", 2],
]);

type CalendarDay = ReturnType<typeof addCalendarDays>;

const moveDay = (date: CalendarDay, days: number): CalendarDay =>
  addCalendarDays(date.year, date.month, date.day, days);

const noonUtcOf = (date: CalendarDay): DateTime.Utc =>
  DateTime.makeUnsafe({ ...date, hour: 12, minute: 0, second: 0 });

const weekDayOf = (date: CalendarDay): number => DateTime.toPartsUtc(noonUtcOf(date)).weekDay;

const monthLabelOf = (date: CalendarDay): string => MONTHS[date.month - 1] ?? "Jan";

const dayLabelOf = (date: CalendarDay): string => `${monthLabelOf(date)} ${String(date.day)}`;

const dateInLabel = (label: string): CalendarDay | null => {
  const match = DATE_LABEL.exec(label);
  if (match === null) {
    return null;
  }

  return {
    day: Number(match[3]),
    month: MONTHS.findIndex((month) => month === match[2]) + 1,
    year: Number(match[4] ?? SAMPLE_TODAY.year),
  };
};

/** Moves the date inside a label and keeps the parts the label shows: weekday, year, and time. */
const moveLabel = (label: string, days: number): string => {
  const date = dateInLabel(label);
  if (date === null) {
    return label;
  }

  const moved = moveDay(date, days);

  return label.replace(
    DATE_LABEL,
    (_match, weekday: string | undefined, _month: string, _day: string, year: string | undefined) =>
      `${weekday === undefined ? "" : `${WEEKDAYS[weekDayOf(moved)] ?? "Mon"}, `}${dayLabelOf(moved)}${year === undefined ? "" : `, ${String(moved.year)}`}`,
  );
};

/** Turns a log's label into the instant it names, as real logs carry, so years sort correctly. */
const moveLogTime = (label: string, days: number, timeZone: string): string => {
  const date = dateInLabel(label);
  const time = TIME_LABEL.exec(label);
  if (date === null || time === null) {
    return label;
  }

  const moved = moveDay(date, days);
  const hour =
    time[4] === undefined ? Number(time[1]) : (Number(time[1]) % 12) + (time[4] === "PM" ? 12 : 0);
  const utc = parseLocalDateTimeInput(
    `${formatDateKey(moved.year, moved.month, moved.day)}T${String(hour).padStart(2, "0")}:${time[2] ?? "00"}:${time[3] ?? "00"}`,
    timeZone,
  );

  return utc === null ? label : DateTime.formatIso(utc);
};

const movePost = (post: SamplePost, today: CalendarDay, timeZone: string): SamplePost => {
  const daysFromToday = POST_DAYS_FROM_TODAY.get(post.id);
  const time = utcToLocalDateTimeInput(post.scheduledAt, timeZone).split("T")[1];
  if (daysFromToday === undefined || time === undefined) {
    return post;
  }

  const date = moveDay(today, daysFromToday);
  const utc = parseLocalDateTimeInput(
    `${formatDateKey(date.year, date.month, date.day)}T${time}`,
    timeZone,
  );
  if (utc === null) {
    return post;
  }

  return {
    ...post,
    dayOfWeek: dayOfWeekInZone(utc, timeZone),
    scheduledAt: DateTime.formatIso(utc),
    scheduledAtLabel: formatDateTimeInZone(utc, timeZone),
    sortOrder: scheduledEpochMsOf(utc) ?? post.sortOrder,
  };
};

/**
 * Moves every date in the demo workspace so it reads as current on the day of `nowMs`. What already
 * happened lands before today and what is still to come lands after it, whatever the time of day.
 */
export const moveDemoDatesToToday = (
  workspace: SampleWorkspace,
  nowMs: number,
): SampleWorkspace => {
  const { timezone } = workspace;
  const { day, month, year } = zonedPartsOfEpochMs(nowMs, timezone);
  const today: CalendarDay = { day, month, year };
  const daysMoved = Math.round(
    (DateTime.toEpochMillis(noonUtcOf(today)) - DateTime.toEpochMillis(noonUtcOf(SAMPLE_TODAY))) /
      DAY_MS,
  );
  const past = daysMoved - 1;
  const upcoming = daysMoved + 1;
  const tomorrow = moveDay(today, 1);
  const reviewWeekStart = moveDay(tomorrow, -((weekDayOf(tomorrow) + 6) % 7));

  return {
    ...workspace,
    apiKeys: workspace.apiKeys.map((key) => ({
      ...key,
      createdAt: moveLabel(key.createdAt, past),
    })),
    auditLogs: workspace.auditLogs.map((entry) => ({
      ...entry,
      timestamp: moveLogTime(entry.timestamp, past, timezone),
    })),
    connectLinks: workspace.connectLinks?.map((link) => ({
      ...link,
      expiresAtLabel: moveLabel(link.expiresAtLabel, upcoming),
    })),
    developerLogs: workspace.developerLogs.map((entry) => ({
      ...entry,
      timestamp: moveLogTime(entry.timestamp, past, timezone),
    })),
    invitations: workspace.invitations.map((invite) => ({
      ...invite,
      validity: moveLabel(invite.validity, upcoming),
    })),
    invoices: workspace.invoices.map((invoice, monthsAgo) => {
      const monthIndex = year * 12 + month - 1 - monthsAgo;
      const issued: CalendarDay = {
        day: 1,
        month: (monthIndex % 12) + 1,
        year: Math.floor(monthIndex / 12),
      };

      return {
        ...invoice,
        date: `${dayLabelOf(issued)}, ${String(issued.year)}`,
        period: `${monthLabelOf(issued)} ${String(issued.year)} · Agency`,
      };
    }),
    oauthApps: workspace.oauthApps.map((app) => ({
      ...app,
      createdAt: moveLabel(app.createdAt, past),
    })),
    organicMetrics: workspace.organicMetrics.map((metric) => ({
      ...metric,
      publishedDate: moveLabel(metric.publishedDate, past),
    })),
    posts: workspace.posts.map((post) => movePost(post, today, timezone)),
    reviewBatches: workspace.reviewBatches?.map((batch) => ({
      ...batch,
      expiresAtLabel: moveLabel(batch.expiresAtLabel, upcoming),
      title: batch.title.replace(DATE_LABEL, dayLabelOf(reviewWeekStart)),
    })),
  };
};
