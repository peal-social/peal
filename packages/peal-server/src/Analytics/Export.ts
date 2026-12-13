import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import type { Range } from "peal-domain-analytics/Range";
import type { PostRow, SocialAccountDayRow } from "peal-domain-analytics/Snapshots";

// An analytics report as a file: a line a post or a social account's day,
// as CSV or as one JSON object a line. From the old server's
// analytics-export.ts and shared/api/csv.ts on main.

/** What an export lists: the posts published over the range, or each social account's days. */
export type ExportKind = "posts" | "days";

/** How it is written: CSV (RFC 4180) or one JSON object a line. */
export type ExportFormat = "csv" | "ndjson";

/** A cell: text, a number, or nothing where a platform gives none. */
export type Cell = number | string | null;

/** Each kind's columns, in order: the CSV's header and the JSON objects' keys. */
export const exportColumns = {
  posts: [
    "publishedAt",
    "postId",
    "targetId",
    "socialAccountId",
    "platform",
    "permalink",
    "likes",
    "comments",
    "shares",
    "quotes",
    "impressions",
    "clicks",
    "reach",
    "saves",
    "views",
    "refreshedAt",
  ],
  days: [
    "date",
    "socialAccountId",
    "platform",
    "followers",
    "following",
    "posts",
    "views",
    "reach",
  ],
} as const satisfies Readonly<Record<ExportKind, ReadonlyArray<string>>>;

/** The media type of each format. */
export const contentTypes = {
  csv: "text/csv; charset=utf-8",
  ndjson: "application/x-ndjson",
} as const satisfies Readonly<Record<ExportFormat, string>>;

// What a spreadsheet takes for the start of a formula, as OWASP lists it:
// the signs, their full-width forms, and the controls before them; at the
// start of a cell, or after a semicolon, where a spreadsheet in a locale
// that separates cells with one (the French) splits it.
const formulaStart = "[=+\\-@\\t\\r\\n\\uFF1D\\uFF0B\\uFF0D\\uFF20]";
const startsFormula = new RegExp(`^${formulaStart}|;\\s*${formulaStart}`, "u");

const cellText = (cell: Cell): string => {
  if (cell === null) return "";
  if (Predicate.isNumber(cell)) return String(cell);
  const safe = startsFormula.test(cell) ? `'${cell}` : cell;
  // Every text in quotes, so no separator inside it starts another cell.
  return `"${safe.replaceAll('"', '""')}"`;
};

/**
 * A line of CSV as RFC 4180 writes it: cells between commas, every text in
 * quotes with its quotes doubled, numbers as they are, nothing for null,
 * CRLF at the end. Text a spreadsheet would take for a formula, at its
 * start or after a semicolon, gets an apostrophe first (OWASP's advice for
 * CSV injection), so a file opened there runs nothing.
 */
export const csvLine = (cells: ReadonlyArray<Cell>): string =>
  `${cells.map(cellText).join(",")}\r\n`;

/** A line of JSON: one object, its keys the columns in order. */
export const ndjsonLine = (columns: ReadonlyArray<string>, cells: ReadonlyArray<Cell>): string =>
  `${JSON.stringify(Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? null])))}\n`;

/** A post's cells, in the order of the posts' columns: its latest metrics, null where none was counted. */
export const postCells = (row: PostRow): ReadonlyArray<Cell> => [
  DateTime.formatIso(row.publishedAt),
  row.postId,
  row.targetId,
  row.socialAccountId,
  row.platform,
  row.permalink,
  row.latest?.likes ?? null,
  row.latest?.comments ?? null,
  row.latest?.shares ?? null,
  row.latest?.quotes ?? null,
  row.latest?.impressions ?? null,
  row.latest?.clicks ?? null,
  row.latest?.reach ?? null,
  row.latest?.saves ?? null,
  row.latest?.views ?? null,
  row.refreshedAt === null ? null : DateTime.formatIso(row.refreshedAt),
];

/** A social account's day, in the order of the days' columns. */
export const dayCells = (row: SocialAccountDayRow): ReadonlyArray<Cell> => [
  row.day,
  row.socialAccountId,
  row.platform,
  row.followers,
  row.following,
  row.posts,
  row.views,
  row.reach,
];

const lineOf = (kind: ExportKind, format: ExportFormat, cells: ReadonlyArray<Cell>) =>
  format === "csv" ? csvLine(cells) : ndjsonLine(exportColumns[kind], cells);

/**
 * A report as the lines of a file, read through the member Api with the
 * caller's own headers, so their session and `analytics:read` are judged
 * as for any read: the header first (CSV only), then a line a row, the
 * posts a page of 500 at a time. A refusal (a range too long, a missing
 * permission) fails the stream before its first line.
 */
export const exportLines = (
  kind: ExportKind,
  format: ExportFormat,
  range: Range,
  headers: Headers.Headers,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const analytics = yield* AnalyticsApi.Client;
      const header = format === "csv" ? Stream.make(csvLine(exportColumns[kind])) : Stream.empty;
      if (kind === "days") {
        const { days } = yield* analytics.Days(range, { headers });
        return Stream.concat(
          header,
          Stream.fromIterable(days.map((row) => lineOf(kind, format, dayCells(row)))),
        );
      }
      const first = yield* analytics.Posts({ ...range, after: null }, { headers });

      const pages = Stream.paginate(first, (page) =>
        Effect.gen(function* () {
          const next: Option.Option<typeof first> =
            page.cursor === null
              ? Option.none()
              : yield* analytics
                  .Posts({ ...range, after: page.cursor }, { headers })
                  .pipe(Effect.asSome);

          return [page.posts.map((row) => lineOf(kind, format, postCells(row))), next] as const;
        }),
      );
      return Stream.concat(header, pages);
    }),
  );
