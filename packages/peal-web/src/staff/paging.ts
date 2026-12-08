import { Option, Schema } from "effect";

const decodeText = Schema.decodeUnknownOption(Schema.String);

/** A search parameter, as Next hands it to pages. */
export type SearchParameter = string | readonly string[] | undefined;

/** A search's text, from its `query` parameter, if one was typed. */
export const queryOf = (value: SearchParameter): string | undefined =>
  decodeText(value).pipe(
    Option.map((text) => text.trim()),
    Option.filter((text) => text !== "" && text.length <= 200),
    Option.getOrUndefined,
  );

/**
 * Where a console list's page starts, from its `after` parameter: the
 * cursor the previous page ended with, which the model reads (a cursor it
 * does not know is its `InvalidCursor`); none for the first page.
 */
export const afterOf = (value: SearchParameter): string | undefined =>
  decodeText(value).pipe(
    Option.filter((text) => /^[\w-]{1,512}$/u.test(text)),
    Option.getOrUndefined,
  );

/** The address of the page after this one, keeping the page's other parameters. */
export const nextPageHref = (
  pathname: string,
  cursor: string,
  kept: Readonly<Record<string, string | undefined>> = {},
): string => {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(kept)) {
    if (value !== undefined) {
      query.set(key, value);
    }
  }

  query.set("after", cursor);

  return `${pathname}?${query.toString()}`;
};

/**
 * Reads a non-negative integer offset from a console `after` search parameter
 * (for offset-paged HTTP staff routes like `/staff/users?offset=`).
 */
export const offsetOfCursor = (value: SearchParameter): number => {
  const cursor = afterOf(value);

  if (cursor === undefined || !/^\d+$/u.test(cursor)) {
    return 0;
  }

  const parsed = Number.parseInt(cursor, 10);

  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
};
