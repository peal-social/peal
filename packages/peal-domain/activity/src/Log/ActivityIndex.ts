import type * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActivityActor, ActivityApplication, ActivityVia, ObjectIds, Operation } from "./ActivityEntry.ts";

/** One entry of a workspace's log, as the index keeps it and the list answers it. */
export const ActivityRow = Schema.Struct({
  /** `${book}:${seq}`: the event it came from, so a replay writes the same row. */
  id: Schema.String,
  workspaceId: WorkspaceId,
  /** The book it is on, so a book removed takes its rows. */
  day: Schema.String,
  occurredAt: Schema.DateTimeUtc,
  operation: Operation,
  status: Schema.NullOr(Schema.Int),
  errorCode: Schema.NullOr(Schema.String),
  actor: ActivityActor,
  via: ActivityVia,
  application: Schema.NullOr(ActivityApplication),
  impersonated: Schema.Boolean,
  objectIds: ObjectIds,
  requestId: Schema.NullOr(Schema.String),
});
export type ActivityRow = typeof ActivityRow.Type;

/** Where a page ends, newest first: the last entry's time, then its id. */
const PageEnd = Schema.Struct({ occurredAt: Schema.Number, id: Schema.String });
type PageEnd = typeof PageEnd.Type;
const PageCursor = Schema.StringFromBase64Url.pipe(Schema.decodeTo(Schema.fromJsonString(PageEnd)));

export const cursorOf = (row: ActivityRow): string =>
  Schema.encodeSync(PageCursor)({ occurredAt: DateTime.toEpochMillis(row.occurredAt), id: row.id });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor);

/** Which of a workspace's entries the list answers. */
export interface ActivityFilter {
  /** A member's user id, or an API key's id. */
  readonly actorId: Option.Option<string>;
  readonly operation: Option.Option<string>;
}

/**
 * The activity index outside the model: the `ActivityLedger` projection
 * writes it and the `ActivityList` query reads it. Production backs it with
 * Postgres; stories and tests with memory.
 */
export class ActivityIndex extends Context.Service<
  ActivityIndex,
  {
    /** Keeps the rows, leaving any the index has as they are. */
    readonly insert: (rows: ReadonlyArray<ActivityRow>) => Effect.Effect<void>;
    /** Deletes every row of a day's book. */
    readonly removeDay: (day: string) => Effect.Effect<void>;
    /** One page of a workspace's entries, newest first. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: ActivityFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ActivityRow>>;
  }
>()("Peal/ActivityIndex") {}

const actorIdOf = (row: ActivityRow): string | null =>
  row.actor._tag === "apiKey" ? row.actor.apiKeyId : row.actor.userId;

const newestFirst = (a: ActivityRow, b: ActivityRow): number =>
  DateTime.toEpochMillis(b.occurredAt) - DateTime.toEpochMillis(a.occurredAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

const after = (end: PageEnd) => (row: ActivityRow): boolean => {
  const at = DateTime.toEpochMillis(row.occurredAt);
  return at < end.occurredAt || (at === end.occurredAt && row.id < end.id);
};

/** An index in memory, for stories and tests. */
export const memoryActivityIndex = () => {
  const rows = new Map<string, ActivityRow>();
  return Layer.succeed(ActivityIndex, {
    insert: (written) =>
      Effect.sync(() => {
        for (const row of written) if (!rows.has(row.id)) rows.set(row.id, row);
      }),
    removeDay: (day) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.day === day) rows.delete(id);
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              Option.match(filter.actorId, { onNone: () => true, onSome: (id) => id === actorIdOf(row) }) &&
              Option.match(filter.operation, { onNone: () => true, onSome: (op) => op === row.operation }),
          )
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return { entries, cursor: found.length > page.take && last !== undefined ? cursorOf(last) : null };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryActivityIndex = Layer.suspend(memoryActivityIndex);
