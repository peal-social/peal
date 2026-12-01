import { Duration, Match } from "effect";
import { duplicateWindow } from "peal-domain-publishing/Duplicates/Digest";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";
import { horizonDays } from "peal-domain-publishing/Queue/Queue.aggregate";
import type { Violation } from "peal-domain-publishing/Rules/Violation";

import type {
  CellProblem,
  ImportProblem,
  RowRefusal,
  SendRejection,
} from "./import-result.ts";

// Why a row of a CSV import was refused, or why the file or a row could
// not be read, as message keys of the catalogues and their arguments: the
// composer's words where the refusal is the same as in the composer, the
// import's own where a row of a file says it otherwise. A check can find
// several problems in one row: each is said.

/** The hours within which the same content twice is a duplicate. */
export const duplicateHours = Duration.toHours(duplicateWindow);

export type ImportRefusalWords =
  | {
      readonly key: "Posts.Composer.errors.content";
      readonly violations: readonly Violation[];
    }
  | {
      readonly key: "Posts.Composer.errors.queueNoRoom";
      readonly reason: "noSlots" | "full";
      readonly days: number;
    }
  | {
      readonly key:
        | "Posts.Composer.errors.emptyPart"
        | "Posts.Composer.errors.generic"
        | "Posts.Composer.errors.inPast"
        | "Posts.Composer.errors.planLimit"
        | "Posts.Composer.errors.queueNotFound"
        | "Posts.Import.refusal.duplicateInFile"
        | "Posts.Import.refusal.keyTaken"
        | "Posts.Import.refusal.repeatedChannel";
    }
  | {
      readonly key: "Posts.Import.refusal.duplicate";
      readonly hours: number;
    }
  | {
      readonly key:
        | "Posts.Import.refusal.unknownChannels"
        | "Posts.Import.refusal.unknownMedia";
      readonly ids: string;
    };

// Contextual typing keeps each key a literal.
const words = (chosen: ImportRefusalWords): ImportRefusalWords => chosen;

const listed = (ids: readonly string[]): string => ids.join(", ");

const noRoom = (reason: "noSlots" | "full") =>
  words({
    days: horizonDays,
    key: "Posts.Composer.errors.queueNoRoom",
    reason,
  });

// What the check found, each problem once, in the order a member fixes them.
const verdictWords = (verdict: Verdict): readonly ImportRefusalWords[] => [
  ...(verdict.status === null
    ? []
    : [words({ key: "Posts.Import.refusal.keyTaken" })]),
  ...(verdict.repeats
    ? [words({ key: "Posts.Import.refusal.repeatedChannel" })]
    : []),
  ...(verdict.unknownSocialAccounts.length === 0
    ? []
    : [
        words({
          ids: listed(verdict.unknownSocialAccounts),
          key: "Posts.Import.refusal.unknownChannels",
        }),
      ]),
  ...(verdict.unknownMedia.length === 0
    ? []
    : [
        words({
          ids: listed(verdict.unknownMedia),
          key: "Posts.Import.refusal.unknownMedia",
        }),
      ]),
  ...(verdict.emptyParts.length === 0
    ? []
    : [words({ key: "Posts.Composer.errors.emptyPart" })]),
  ...(verdict.violations.length === 0
    ? []
    : [
        words({
          key: "Posts.Composer.errors.content",
          violations: verdict.violations,
        }),
      ]),
  ...(verdict.time?._tag === "InPast"
    ? [words({ key: "Posts.Composer.errors.inPast" })]
    : []),
  ...(verdict.queue === null
    ? []
    : Match.valueTags(verdict.queue, {
        NeedsTime: () => [words({ key: "Posts.Composer.errors.generic" })],
        NoRoom: ({ reason }) => [noRoom(reason)],
        NotFound: () => [words({ key: "Posts.Composer.errors.queueNotFound" })],
        Slot: () => [],
        Taken: () => [words({ key: "Posts.Composer.errors.generic" })],
      })),
  ...(verdict.duplicates.length === 0
    ? []
    : [
        words({ hours: duplicateHours, key: "Posts.Import.refusal.duplicate" }),
      ]),
];

/**
 * The words for what the model refused a row for when it was sent. The
 * match is exhaustive: a refusal `SendPost` adds does not compile until it
 * has words.
 */
const rejectionWords = (rejection: SendRejection): ImportRefusalWords =>
  Match.valueTags(rejection, {
    ContentRejected: ({ violations }) =>
      words({ key: "Posts.Composer.errors.content", violations }),
    DuplicatePost: () =>
      words({ hours: duplicateHours, key: "Posts.Import.refusal.duplicate" }),
    DuplicateSocialAccount: () =>
      words({ key: "Posts.Import.refusal.repeatedChannel" }),
    EmptyPart: () => words({ key: "Posts.Composer.errors.emptyPart" }),
    // A row always names a social account; one that names none is refused as unreadable first.
    NoSocialAccounts: () => words({ key: "Posts.Composer.errors.generic" }),
    PlanLimitReached: () => words({ key: "Posts.Composer.errors.planLimit" }),
    PostExists: () => words({ key: "Posts.Import.refusal.keyTaken" }),
    QueueHasNoRoom: ({ reason }) => noRoom(reason),
    QueueNotFound: () => words({ key: "Posts.Composer.errors.queueNotFound" }),
    ScheduleInPast: () => words({ key: "Posts.Composer.errors.inPast" }),
    SlotNeedsTime: () => words({ key: "Posts.Composer.errors.generic" }),
    SlotTaken: () => words({ key: "Posts.Composer.errors.generic" }),
    UnknownMedia: ({ assetIds }) =>
      words({
        ids: listed(assetIds),
        key: "Posts.Import.refusal.unknownMedia",
      }),
    UnknownSocialAccounts: ({ socialAccountIds }) =>
      words({
        ids: listed(socialAccountIds),
        key: "Posts.Import.refusal.unknownChannels",
      }),
  });

/** The words for why a row cannot be made: each problem it has. */
export const importRefusalWords = (
  refusal: RowRefusal
): readonly ImportRefusalWords[] =>
  Match.valueTags(refusal, {
    Checked: ({ verdict }) => {
      const found = verdictWords(verdict);

      // A verdict that is not sendable says why; one it cannot name reads
      // as the generic words rather than as nothing.
      return found.length === 0
        ? [words({ key: "Posts.Composer.errors.generic" })]
        : found;
    },
    Rejected: ({ rejection }) => [rejectionWords(rejection)],
    RepeatsRow: () => [words({ key: "Posts.Import.refusal.duplicateInFile" })],
  });

/** The words for a file the model cannot read as posts at all. */
export interface UnreadableWords {
  // The column the problem is about, or "" with `named` "no".
  readonly column: string;
  readonly key: `Posts.Import.unreadable.${ImportProblem}`;
  readonly named: "no" | "yes";
}

// One key a problem: a record over every problem, so a new one does not
// compile until it has words.
const unreadableKeys: Readonly<Record<ImportProblem, UnreadableWords["key"]>> =
  {
    empty: "Posts.Import.unreadable.empty",
    missingColumn: "Posts.Import.unreadable.missingColumn",
    repeatedColumn: "Posts.Import.unreadable.repeatedColumn",
    strayQuote: "Posts.Import.unreadable.strayQuote",
    tooManyRows: "Posts.Import.unreadable.tooManyRows",
    unknownColumn: "Posts.Import.unreadable.unknownColumn",
    unterminatedQuote: "Posts.Import.unreadable.unterminatedQuote",
  };

export const unreadableWords = (
  problem: ImportProblem,
  column: string | null
): UnreadableWords => ({
  column: column ?? "",
  key: unreadableKeys[problem],
  named: column === null ? "no" : "yes",
});

/** The words for a row that could not be read, cell by cell or whole. */
export type CellWords =
  | {
      readonly column: string;
      readonly key: "Posts.Import.cell.invalid" | "Posts.Import.cell.missing";
    }
  | {
      readonly expected: number;
      readonly found: number;
      readonly key: "Posts.Import.cell.count";
    };

// One key a cell problem: a record over every problem, so a new one does
// not compile until it has words.
const cellKeys: Readonly<
  Record<
    CellProblem["problem"],
    "Posts.Import.cell.invalid" | "Posts.Import.cell.missing"
  >
> = {
  invalid: "Posts.Import.cell.invalid",
  missing: "Posts.Import.cell.missing",
};

export const cellWords = (
  problem: CellProblem | { readonly expected: number; readonly found: number }
): CellWords =>
  "column" in problem
    ? { column: problem.column, key: cellKeys[problem.problem] }
    : {
        expected: problem.expected,
        found: problem.found,
        key: "Posts.Import.cell.count",
      };
