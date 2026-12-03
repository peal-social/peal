import type * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { InvalidCursor } from "./InvalidCursor.rejection.ts";

/** Where a page ends, newest first: the last row's time, then its id. */
export const PageEnd = Schema.Struct({ at: Schema.Number, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;

const PageCursor = pageCursor(PageEnd);

/** The cursor of the page after a row. */
export const cursorOf = (at: DateTime.Utc, id: string): string =>
  PageCursor.encode({ at: DateTime.toEpochMillis(at), id });

/** Where the next page starts; none for a string that is no cursor of these lists. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/** One page of rows, newest first, after `after`. Rows carry their time and id. */
export const pageOf = <Row>(
  rows: ReadonlyArray<Row>,
  key: (row: Row) => { readonly at: DateTime.Utc; readonly id: string },
  page: { readonly after: Option.Option<PageEnd>; readonly take: number },
): Domain.Query.Page<Row> => {
  const millis = (row: Row) => DateTime.toEpochMillis(key(row).at);
  const found = [...rows]
    .sort(
      (a, b) =>
        millis(b) - millis(a) || (key(a).id < key(b).id ? 1 : key(a).id > key(b).id ? -1 : 0),
    )
    .filter((row) =>
      Option.match(page.after, {
        onNone: () => true,
        onSome: (end) => millis(row) < end.at || (millis(row) === end.at && key(row).id < end.id),
      }),
    );
  const entries = found.slice(0, page.take);
  const last = entries.at(-1);
  return {
    entries,
    cursor:
      found.length > page.take && last !== undefined ? cursorOf(key(last).at, key(last).id) : null,
  };
};

/** The page end a query's `after` names, or none for the first page; InvalidCursor for anything else. */
export const pageEndOf = (
  after: string | undefined,
): Effect.Effect<Option.Option<PageEnd>, InvalidCursor> => {
  if (after === undefined) return Effect.succeedNone;
  const end = parseCursor(after);
  return Option.isNone(end) ? Effect.fail(InvalidCursor.make()) : Effect.succeed(end);
};
