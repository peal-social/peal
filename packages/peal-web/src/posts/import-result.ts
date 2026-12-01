import type { CheckedRow as ModelCheckedRow } from "peal-domain-publishing/Import/CheckImport.query";
import type { Progress } from "peal-domain-publishing/Import/ImportState";
import type { RowRejection } from "peal-domain-publishing/Import/RecordRow.command";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";

// What a CSV import came to, row by row, as the screen shows it. The
// publishing model is the one reader of CSV: the browser sends the file's
// text whole. Its dry run (`CheckImport`) checks each row as a save would
// and against the rows before it; its import (`ImportPosts`) sends each
// row's post in order, and `ImportProgress` tells what each came to.

/**
 * What `SendPost` refused one row for, which keeps no other from being
 * made: every row refusal but the importer's role or membership, which
 * fails the import whole.
 */
export type SendRejection = Exclude<
  RowRejection,
  { readonly _tag: "MissingPermission" | "StarterGone" }
>;

/** Why a row cannot be made. */
export type RowRefusal =
  // The check found what a save would refuse.
  | { readonly _tag: "Checked"; readonly verdict: Verdict }
  // It sends what an earlier row sends, to some of its channels, near its time.
  | { readonly _tag: "RepeatsRow"; readonly earlier: number }
  // The import sent it, and the model refused it.
  | { readonly _tag: "Rejected"; readonly rejection: SendRejection };

/** A cell that could not be read, and how. */
export interface CellProblem {
  readonly column: string;
  readonly problem: "invalid" | "missing";
}

/** What became of one row, by its place under the first line, from 1. */
export type ImportRowResult =
  | { readonly _tag: "created"; readonly row: number; readonly postId: string }
  | { readonly _tag: "valid"; readonly row: number }
  | {
      readonly _tag: "refused";
      readonly row: number;
      readonly refusal: RowRefusal;
    }
  | {
      readonly _tag: "unreadable";
      readonly row: number;
      readonly problems: readonly CellProblem[];
      /** A row with more or fewer cells than the first line names. */
      readonly cells?: { readonly expected: number; readonly found: number };
    };

/** What a check or an import came to: one result per row, in the file's order. */
export interface ImportResult {
  /** How many posts it made, or answered again. */
  readonly created: number;
  readonly rows: readonly ImportRowResult[];
}

/** Why the file cannot be read as posts at all. */
export type ImportProblem =
  | "empty"
  | "missingColumn"
  | "repeatedColumn"
  | "strayQuote"
  | "tooManyRows"
  | "unknownColumn"
  | "unterminatedQuote";

/** A file the model cannot read as posts: the import's whole failure. */
export interface ImportUnreadable {
  readonly _tag: "ImportUnreadable";
  readonly column: string | null;
  readonly problem: ImportProblem;
}

/** One row read, as the check judged it. */
export interface CheckedRow {
  readonly row: number;
  readonly verdict: Verdict;
  /** The row number of an earlier row it repeats; null for none. */
  readonly repeats: number | null;
}

/** A row the model could not read. */
export interface UnreadableRow {
  readonly row: number;
  readonly problems: readonly CellProblem[];
  readonly cellCount: {
    readonly expected: number;
    readonly found: number;
  } | null;
}

/** An unreadable row as the screen shows it. */
export const unreadableResult = (row: UnreadableRow): ImportRowResult =>
  row.cellCount === null
    ? { _tag: "unreadable", problems: row.problems, row: row.row }
    : {
        _tag: "unreadable",
        cells: row.cellCount,
        problems: row.problems,
        row: row.row,
      };

/** A checked row as the screen shows it: valid, or why it would be refused. */
export const checkedResult = (checked: CheckedRow): ImportRowResult => {
  if (!checked.verdict.sendable) {
    return {
      _tag: "refused",
      refusal: { _tag: "Checked", verdict: checked.verdict },
      row: checked.row,
    };
  }

  return checked.repeats === null
    ? { _tag: "valid", row: checked.row }
    : {
        _tag: "refused",
        refusal: { _tag: "RepeatsRow", earlier: checked.repeats },
        row: checked.row,
      };
};

/** How many rows a result made. */
export const createdIn = (rows: readonly ImportRowResult[]): number =>
  rows.filter(({ _tag }) => _tag === "created").length;

/** The dry run's rows as the screen shows them. */
export const checkResultOf = (
  rows: readonly ModelCheckedRow[]
): ImportResult => ({
  created: 0,
  rows: rows.map((row) =>
    row._tag === "Unreadable"
      ? unreadableResult(row)
      : checkedResult({
          repeats: row.repeats?.earlier ?? null,
          row: row.row,
          verdict: row.verdict,
        })
  ),
});

/**
 * An import's rows as the screen shows them once each has its outcome;
 * `forbidden` when a row was refused for the importer's role or
 * membership, which fails the import whole, as a request refused would.
 */
export const importResultOf = (
  progress: Extract<Progress, { readonly _tag: "Accepted" }>
): ImportResult | "forbidden" => {
  const rows: ImportRowResult[] = [];

  for (const outcome of progress.outcomes) {
    if (outcome._tag === "Sent") {
      rows.push({ _tag: "created", postId: outcome.postId, row: outcome.row });
    } else if (
      outcome.rejection._tag === "MissingPermission" ||
      outcome.rejection._tag === "StarterGone"
    ) {
      return "forbidden";
    } else {
      rows.push({
        _tag: "refused",
        refusal: { _tag: "Rejected", rejection: outcome.rejection },
        row: outcome.row,
      });
    }
  }

  return { created: createdIn(rows), rows };
};
