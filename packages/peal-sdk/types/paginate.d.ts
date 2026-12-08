/** What `paginate` hands the page reader: no cursor first, then the previous page's. */
export interface PageQuery {
    readonly cursor?: string;
}
/** A page of a listing, as every paged operation answers it. */
export interface PageOf<TItem> {
    readonly items: ReadonlyArray<TItem>;
    readonly nextCursor: string | null;
}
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
export declare const paginate: <TItem>(readPage: (page: PageQuery) => Promise<{
    readonly data: PageOf<TItem>;
}>) => AsyncIterableIterator<TItem>;
