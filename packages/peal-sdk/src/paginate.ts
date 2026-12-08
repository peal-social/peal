// `paginate`: reads every item of a listing, page after page, by its cursor.

/** What `paginate` hands the page reader: no cursor first, then the previous page's. */
export interface PageQuery {
  readonly cursor?: string;
}

/** A page of a listing, as every paged operation answers it. */
export interface PageOf<TItem> {
  readonly items: readonly TItem[];
  readonly nextCursor: string | null;
}

const finished = (): IteratorReturnResult<undefined> => ({
  done: true,
  value: undefined,
});

/**
 * Iterates over every item of a paged listing. `readPage` reads one page:
 * merge the `page` it receives into the call's query and pass
 * `throwOnError: true`, so the result is the page itself, not a
 * `data | error` union:
 *
 * ```ts
 * for await (const post of paginate((page) =>
 *   peal.posts.list({ query: { ...page, limit: 100 }, throwOnError: true })
 * )) {
 *   console.log(post.id);
 * }
 * ```
 *
 * The first page is read with `{}`, each later one with the previous page's
 * `nextCursor`, until it is `null`. A page is read only when the items
 * before it are used up, so a `break` stops further reads. An error thrown
 * by `readPage` rejects the loop. Do not call `next()` again before the
 * previous call settled.
 */
export const paginate = <TItem>(
  readPage: (page: PageQuery) => Promise<{ readonly data: PageOf<TItem> }>
): AsyncIterableIterator<TItem> => {
  // The items of the last page read that were not handed out yet.
  let buffer: Iterator<TItem> = [][Symbol.iterator]();
  // `undefined` before the first page, a cursor while pages remain, `null` once done.
  let cursor: string | null | undefined;

  const next = async (): Promise<IteratorResult<TItem>> => {
    const buffered = buffer.next();

    if (buffered.done !== true) {
      return buffered;
    }

    if (cursor === null) {
      return finished();
    }

    const { data } = await readPage(cursor === undefined ? {} : { cursor });

    buffer = data.items[Symbol.iterator]();
    // A page without the field ends the listing, as `null` does.
    cursor = data.nextCursor ?? null;

    return await next();
  };

  const iterator: AsyncIterableIterator<TItem> = {
    [Symbol.asyncIterator]: () => iterator,
    next,
    return: async () => {
      buffer = [][Symbol.iterator]();
      cursor = null;

      return await Promise.resolve(finished());
    },
  };

  return iterator;
};
