import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";

/** Where a page of a list ends, newest first: the last row's time, then its id. */
const PageEndSchema = Schema.Struct({ at: Schema.Finite, id: Schema.String });
export type PageEnd = typeof PageEndSchema.Type;

const PageCursor = pageCursor(PageEndSchema);

/** The cursor after a row. */
export const cursorOf = (row: { readonly at: DateTime.Utc; readonly id: string }): string =>
  PageCursor.encode({ at: DateTime.toEpochMillis(row.at), id: row.id });

/** Where the next page starts; none for a string that is no cursor of these lists. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/** Newest first, then by id, descending: the order every list of the inbox pages in. */
export const newestFirst = (
  a: { readonly at: DateTime.Utc; readonly id: string },
  b: { readonly at: DateTime.Utc; readonly id: string },
) => {
  const delta = DateTime.toEpochMillis(b.at) - DateTime.toEpochMillis(a.at);
  if (delta !== 0) return delta;
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
};

/** Whether a row comes after the page's end. */
export const afterEnd =
  (end: PageEnd) =>
  (row: { readonly at: DateTime.Utc; readonly id: string }): boolean => {
    const at = DateTime.toEpochMillis(row.at);
    return at < end.at || (at === end.at && row.id < end.id);
  };

/** How many rows a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 30;
export const maxPageSize = 100;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}
