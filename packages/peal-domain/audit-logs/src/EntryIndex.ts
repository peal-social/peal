import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Action, EntryActor, EntryResult, Reason, Surface, Targets } from "./Entry.ts";

/** One audit log, as the index keeps it and the list answers it. */
export const EntryRow = Schema.Struct({
  /** `${book}:${seq}`: the event it came from, so a replay writes the same row. */
  id: Schema.String,
  workspaceId: WorkspaceId,
  /** The book it is on, so a book removed takes its rows. */
  day: Schema.String,
  occurredAt: Schema.DateTimeUtc,
  action: Action,
  result: EntryResult,
  reason: Reason,
  surface: Surface,
  actor: EntryActor,
  targets: Targets,
  requestId: Schema.NullOr(Schema.String),
});
export type EntryRow = typeof EntryRow.Type;

/** Where a page ends, newest first: the last log's time, then its id. */
const PageEnd = Schema.Struct({ occurredAt: Schema.Finite, id: Schema.String });
type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

export const cursorOf = (row: EntryRow): string =>
  PageCursor.encode({ occurredAt: DateTime.toEpochMillis(row.occurredAt), id: row.id });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/** Which of a workspace's audit logs the list answers. */
export interface EntryFilter {
  /** A member's user id, or an API key's id. */
  readonly actorId: Option.Option<string>;
  readonly action: Option.Option<string>;
}

/**
 * The audit log index outside the model: the `EntryLedger` projection
 * writes it and the `List` query reads it. Production backs it with
 * Postgres; stories and tests with memory.
 */
export class EntryIndex extends Context.Service<
  EntryIndex,
  {
    /** Keeps the rows, leaving any the index has as they are. */
    readonly insert: (rows: ReadonlyArray<EntryRow>) => Effect.Effect<void>;
    /** Deletes every row of a day's book. */
    readonly removeDay: (day: string) => Effect.Effect<void>;
    /** Deletes every row of a workspace: its erasure. */
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
    /** One page of a workspace's audit logs, newest first. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: EntryFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<EntryRow>>;
  }
>()("Peal/EntryIndex") {}

const newestFirst = (a: EntryRow, b: EntryRow): number => {
  const byTime = DateTime.toEpochMillis(b.occurredAt) - DateTime.toEpochMillis(a.occurredAt);
  if (byTime !== 0) return byTime;
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
};

const after =
  (end: PageEnd) =>
  (row: EntryRow): boolean => {
    const at = DateTime.toEpochMillis(row.occurredAt);
    return at < end.occurredAt || (at === end.occurredAt && row.id < end.id);
  };

/** An index in memory, for stories and tests. */
export const memoryEntryIndex = () => {
  const rows = new Map<string, EntryRow>();
  return Layer.succeed(EntryIndex, {
    insert: (written) =>
      Effect.sync(() => {
        for (const row of written) if (!rows.has(row.id)) rows.set(row.id, row);
      }),
    removeDay: (day) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.day === day) rows.delete(id);
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.workspaceId === workspaceId) rows.delete(id);
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              Option.match(filter.actorId, {
                onNone: () => true,
                onSome: (id) => id === row.actor.id,
              }) &&
              Option.match(filter.action, {
                onNone: () => true,
                onSome: (action) => action === row.action,
              }),
          )
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries,
          cursor: found.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryEntryIndex = Layer.suspend(memoryEntryIndex);
