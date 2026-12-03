import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { maxMedia, maxTextLength } from "../Post/Content.ts";
import type { When } from "../Schedule/Schedule.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import { LocalDate, LocalTime } from "../Schedule/WallClock.ts";
import { parseCsv } from "./Csv.ts";

// From packages/peal-server/src/publishing/domain/post-import.ts on main.

/** The most rows one import takes, the line that names the columns apart. */
export const maxImportRows = 100;

/** The longest idempotency key a row or a request carries. */
export const maxKeyLength = 255;

/** The columns an import reads, as the file's first line names them. */
export const importColumns = [
  "text",
  "social_accounts",
  "media",
  "at",
  "time_zone",
  "allow_duplicate",
  "idempotency_key",
] as const;
export type ImportColumn = (typeof importColumns)[number];

// A file names all of these, even when some rows leave their cells empty.
const requiredColumns: ReadonlyArray<ImportColumn> = ["text", "social_accounts", "at"];

/** Why a file cannot be read as posts at all, and about which column. */
export interface ImportFault {
  readonly column: string | null;
  readonly problem:
    | "empty"
    | "missingColumn"
    | "repeatedColumn"
    | "strayQuote"
    | "tooManyRows"
    | "unknownColumn"
    | "unterminatedQuote";
}

/** A cell that is missing where its row needs it, or cannot be read. */
export interface CellProblem {
  readonly column: ImportColumn;
  readonly problem: "invalid" | "missing";
}

/**
 * A post as a row wrote it: its social accounts and files by the ids written,
 * which only the workspace tells apart, and its time as the model takes it.
 */
export interface ImportedPost {
  readonly text: string;
  readonly socialAccountIds: ReadonlyArray<string>;
  readonly media: ReadonlyArray<string>;
  readonly when: When;
  readonly allowDuplicate: boolean;
  readonly key: string | null;
}

/** A row under the first line, counted from 1, and what it says. */
export interface ImportRow {
  readonly row: number;
  /** How many cells the row has, when not as many as the first line names: such a row is not read at all. */
  readonly cellCount: { readonly expected: number; readonly found: number } | null;
  readonly post: Result.Result<ImportedPost, ReadonlyArray<CellProblem>>;
}

const isColumn = (name: string): name is ImportColumn =>
  (importColumns as ReadonlyArray<string>).includes(name);
const decodeZone = Schema.decodeUnknownOption(TimeZone);
const decodeDate = Schema.decodeUnknownOption(LocalDate);
const decodeTime = Schema.decodeUnknownOption(LocalTime);
const controlCharacter = /\p{Cc}/u;
const nul = String.fromCodePoint(0);

// Ids in one cell, separated by spaces, commas or semicolons.
const listed = (cell: string): ReadonlyArray<string> =>
  cell.split(/[\s,;]+/u).filter((id) => id !== "");

// An instant with its offset, as RFC 3339 writes one, a space allowed in place of the T.
const instant = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;

// A date and a time of day to the minute, with no offset.
const wallClock = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::00)?$/u;

const invalid = (column: ImportColumn): CellProblem => ({ column, problem: "invalid" });

// When the row's post goes out: now, the instant written with its offset,
// or a wall-clock time of the row's zone.
const whenOf = (cell: string, timeZone: TimeZone): Result.Result<When, CellProblem> => {
  if (cell === "") return Result.fail({ column: "at", problem: "missing" });
  if (cell.toLowerCase() === "now") return Result.succeed({ _tag: "Now", timeZone });
  if (instant.test(cell)) {
    return Option.match(DateTime.make(cell.replace(" ", "T")), {
      onNone: () => Result.fail(invalid("at")),
      onSome: (at) => Result.succeed({ _tag: "Instant", at: DateTime.toUtc(at), timeZone }),
    });
  }
  const parts = wallClock.exec(cell);
  if (parts === null) return Result.fail(invalid("at"));
  const [, year, month, day, hour, minute] = parts.map(Number);
  const date = decodeDate({ year, month, day });
  const time = decodeTime({ hour, minute });
  return Option.isSome(date) && Option.isSome(time)
    ? Result.succeed({ _tag: "WallClock", date: date.value, time: time.value, timeZone })
    : Result.fail(invalid("at"));
};

const flagOf = (cell: string): boolean | undefined => {
  const written = cell.toLowerCase();
  if (written === "" || written === "false") return false;
  return written === "true" ? true : undefined;
};

const postOf = (
  cellOf: (column: ImportColumn) => string,
): Result.Result<ImportedPost, ReadonlyArray<CellProblem>> => {
  const text = cellOf("text");
  const socialAccountIds = listed(cellOf("social_accounts"));
  const media = listed(cellOf("media"));
  const zone = decodeZone(cellOf("time_zone") || "UTC");
  const when = Option.isSome(zone)
    ? whenOf(cellOf("at").trim(), zone.value)
    : Result.fail(invalid("time_zone"));
  const allowDuplicate = flagOf(cellOf("allow_duplicate").trim());
  const key = cellOf("idempotency_key");
  const problems: ReadonlyArray<CellProblem> = [
    ...(text.length > maxTextLength || text.includes(nul) ? [invalid("text")] : []),
    ...(socialAccountIds.length === 0
      ? [{ column: "social_accounts", problem: "missing" } as const]
      : []),
    ...(media.length > maxMedia || new Set(media).size < media.length ? [invalid("media")] : []),
    ...(Result.isFailure(when) ? [when.failure] : []),
    ...(allowDuplicate === undefined ? [invalid("allow_duplicate")] : []),
    ...(key.length > maxKeyLength || controlCharacter.test(key)
      ? [invalid("idempotency_key")]
      : []),
  ];
  if (problems.length > 0 || Result.isFailure(when) || allowDuplicate === undefined)
    return Result.fail(problems);
  return Result.succeed({
    text,
    socialAccountIds,
    media,
    when: when.success,
    allowDuplicate,
    key: key === "" ? null : key,
  });
};

const fault = (problem: ImportFault["problem"], column: string | null = null) =>
  Result.fail<ImportFault>({ column, problem });

/**
 * The posts a CSV file lists, one per row under its first line, which names
 * the columns in any order (`importColumns`; `text`, `social_accounts` and `at` are
 * needed). A row's `at` is `now`, an instant with its offset, or a date and
 * time to the minute read on the wall clock of its `time_zone` (UTC when the
 * cell is empty). Each row is read on its own: one that cannot be read
 * keeps no other from being read. A row with more or fewer cells than the
 * first line names is unreadable, never read by guessing. Fails when the
 * file as a whole cannot be read. A row is a post of one part, with one text
 * for all its social accounts; threads, texts by social account and options go through a
 * batch.
 */
export const readImport = (file: string): Result.Result<ReadonlyArray<ImportRow>, ImportFault> => {
  const parsed = parseCsv(file);
  if (Result.isFailure(parsed)) return fault(parsed.failure);
  const [header, ...rows] = parsed.success;
  if (header === undefined) return fault("empty");
  const names = header.map((name) => name.trim().toLowerCase());
  const unknown = names.find((name) => !isColumn(name));
  if (unknown !== undefined) return fault("unknownColumn", unknown);
  const repeated = names.find((name, at) => names.indexOf(name) !== at);
  if (repeated !== undefined) return fault("repeatedColumn", repeated);
  const missing = requiredColumns.find((column) => !names.includes(column));
  if (missing !== undefined) return fault("missingColumn", missing);
  if (rows.length === 0) return fault("empty");
  if (rows.length > maxImportRows) return fault("tooManyRows");
  return Result.succeed(
    rows.map((cells, at): ImportRow =>
      cells.length === names.length
        ? {
            row: at + 1,
            cellCount: null,
            post: postOf((column) => cells[names.indexOf(column)] ?? ""),
          }
        : {
            row: at + 1,
            cellCount: { expected: names.length, found: cells.length },
            post: Result.fail([]),
          },
    ),
  );
};
