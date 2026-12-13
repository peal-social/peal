import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { type PageEnd, pageOf } from "../Cursor.ts";
import { oldestConnectionAt } from "../Retention.ts";
import type { Connection } from "./Connection.ts";

/** Which connections an authority's request reaches. */
export interface JournalFilter {
  /** Those of these people, */
  readonly userIds: ReadonlyArray<string>;
  /** or in these workspaces, */
  readonly workspaceIds: ReadonlyArray<string>;
  /** made from this instant, when the request names one, */
  readonly since: Option.Option<DateTime.Utc>;
  /** up to this one, included. */
  readonly until: DateTime.Utc;
}

/**
 * The connection journal: one line per request that created, changed or
 * deleted content, written by the server's middleware on the content
 * models' Apis, never as events. Its retention is a rule of the port: a
 * read at `now` never returns a connection made more than a year before
 * (`oldestConnectionAt`), whatever is still stored; and each day's
 * `JournalDay`, once its year is over, deletes what is that old
 * (`removeBefore`). Production keeps it in a Postgres schema of its own,
 * apart from the event store; stories, in memory.
 */
export class Journal extends Context.Service<
  Journal,
  {
    /** Keeps one connection, once by its id. The server's middleware writes it after the command answered. */
    readonly record: (connection: Connection) => Effect.Effect<void>;
    /** The connections a request reaches, still kept at `now`, oldest first. */
    readonly find: (
      filter: JournalFilter,
      now: DateTime.Utc,
    ) => Effect.Effect<ReadonlyArray<Connection>>;
    /** One page of a person's own connections still kept at `now`, newest first. */
    readonly page: (
      userId: string,
      now: DateTime.Utc,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<Connection>>;
    /** Deletes every connection made before `instant`. */
    readonly removeBefore: (instant: DateTime.Utc) => Effect.Effect<void>;
  }
>()("Peal/Legal/Journal") {}

const millis = DateTime.toEpochMillis;

/**
 * A journal in memory, for stories and tests, holding `lines` as the
 * middleware wrote them. The map is the store: a test reads it to see what
 * is still kept.
 */
export const memoryJournal = (lines: Map<string, Connection> = new Map()) => {
  const kept = (now: DateTime.Utc) => {
    const oldest = now.pipe(oldestConnectionAt, millis);
    return [...lines.values()].filter((c) => millis(c.at) >= oldest);
  };
  return Layer.succeed(Journal, {
    record: (connection) =>
      Effect.sync(() => {
        if (!lines.has(connection.id)) lines.set(connection.id, connection);
      }),
    find: (filter, now) =>
      Effect.sync(() =>
        kept(now)
          .filter(
            (c) =>
              ((c.userId !== null && filter.userIds.includes(c.userId)) ||
                (c.workspaceId !== null && filter.workspaceIds.includes(c.workspaceId))) &&
              Option.match(filter.since, {
                onNone: () => true,
                onSome: (since) => millis(c.at) >= millis(since),
              }) &&
              millis(c.at) <= millis(filter.until),
          )
          .sort((a, b) => millis(a.at) - millis(b.at) || Order.String(a.id, b.id)),
      ),
    page: (userId, now, page) =>
      Effect.sync(() =>
        pageOf(
          kept(now).filter((c) => c.userId === userId),
          (c) => c,
          page,
        ),
      ),
    removeBefore: (instant) =>
      Effect.sync(() => {
        for (const [id, c] of lines) if (millis(c.at) < millis(instant)) lines.delete(id);
      }),
  });
};

/** A fresh journal in memory each time it is built. */
export const MemoryJournal = Layer.suspend(() => memoryJournal());
