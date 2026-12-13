import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { Action, EntryResult, Reason, Surface, Targets } from "../Entry.ts";

/** One entry of the staff's audit log, as the index keeps it and the list answers it. */
export const StaffRow = Schema.Struct({
  /** `${book}:${seq}`: the event it came from, so a replay writes the same row. */
  id: Schema.String,
  /** The book it is on, so a book removed takes its rows. */
  day: Schema.String,
  occurredAt: Schema.DateTimeUtc,
  staffId: Schema.String,
  action: Action,
  reason: Schema.NullOr(StaffReason),
  result: EntryResult,
  refusal: Reason,
  surface: Surface,
  targets: Targets,
  requestId: Schema.NullOr(Schema.String),
});
export type StaffRow = typeof StaffRow.Type;

/** Where a page ends, newest first: the last entry's time, then its id. */
const PageEnd = Schema.Struct({ occurredAt: Schema.Finite, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

export const staffCursorOf = (row: StaffRow): string =>
  PageCursor.encode({ occurredAt: DateTime.toEpochMillis(row.occurredAt), id: row.id });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseStaffCursor = Schema.decodeUnknownOption(PageCursor.codec);

/** Which entries the list answers. */
export interface StaffFilter {
  /** What one staff member did, by their user id. */
  readonly staffId: Option.Option<string>;
  /** What was done to one thing: any target with this id (a workspace, a link's code, a user). */
  readonly targetId: Option.Option<string>;
}

/**
 * The staff's audit log index outside the model: the `StaffLedger`
 * projection writes it and the `StaffEntries` query reads it. Production
 * backs it with Postgres; stories and tests with memory.
 */
export class StaffIndex extends Context.Service<
  StaffIndex,
  {
    /** Keeps the rows, leaving any the index has as they are. */
    readonly insert: (rows: ReadonlyArray<StaffRow>) => Effect.Effect<void>;
    /** Deletes every row of a day's book. */
    readonly removeDay: (day: string) => Effect.Effect<void>;
    /** One page of the staff's audit log, newest first. */
    readonly page: (
      filter: StaffFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<StaffRow>>;
  }
>()("Peal/StaffIndex") {}

const newestFirst = (a: StaffRow, b: StaffRow): number => {
  const delta = DateTime.toEpochMillis(b.occurredAt) - DateTime.toEpochMillis(a.occurredAt);
  if (delta !== 0) return delta;
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
};

const after =
  (end: PageEnd) =>
  (row: StaffRow): boolean => {
    const at = DateTime.toEpochMillis(row.occurredAt);
    return at < end.occurredAt || (at === end.occurredAt && row.id < end.id);
  };

/** Whether a row is one the filter keeps. */
export const kept =
  (filter: StaffFilter) =>
  (row: StaffRow): boolean =>
    Option.match(filter.staffId, { onNone: () => true, onSome: (id) => id === row.staffId }) &&
    Option.match(filter.targetId, {
      onNone: () => true,
      onSome: (id) => row.targets.some((target) => target.id === id),
    });

/** An index in memory, for stories and tests. */
export const memoryStaffIndex = () => {
  const rows = new Map<string, StaffRow>();
  return Layer.succeed(StaffIndex, {
    insert: (written) =>
      Effect.sync(() => {
        for (const row of written) if (!rows.has(row.id)) rows.set(row.id, row);
      }),
    removeDay: (day) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.day === day) rows.delete(id);
      }),
    page: (filter, page) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(kept(filter))
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries,
          cursor: found.length > page.take && last !== undefined ? staffCursorOf(last) : null,
        };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryStaffIndex = Layer.suspend(memoryStaffIndex);
