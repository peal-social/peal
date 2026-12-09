/** What `paginate` hands the page reader: no cursor first, then the previous page's. */
export interface PageQuery {
    readonly cursor?: string;
}
/** A page of a listing, as every paged operation answers it. */
export interface PageOf<TItem> {
    readonly items: readonly TItem[];
    readonly nextCursor: string | null;
}
/** What a page reader answers: a generated method's result, with or without `throwOnError`. */
export interface PageAnswer {
    readonly data?: PageOf<unknown> | undefined;
    readonly error?: unknown;
    readonly response?: Response;
}
/** The page type in a reader's answer. */
export type PageDataOf<R> = Extract<R extends {
    readonly data?: infer D;
} ? D : never, PageOf<unknown>>;
/** The item type of the pages in a reader's answer. */
export type PageItemOf<R> = PageDataOf<R>["items"][number];
/** One page read by `paginatePages`. */
export interface ListPage<R extends PageAnswer> {
    readonly items: readonly PageItemOf<R>[];
    /** The cursor of the next page, `null` on the last one. Save it to start from there later. */
    readonly nextCursor: string | null;
    /** The whole page, extra fields such as `period` or `partialFailures` included. */
    readonly data: PageDataOf<R>;
    /** The HTTP answer the page came in, when the reader's result has one. */
    readonly response: Response | undefined;
}
export interface PaginateOptions {
    /**
     * A `nextCursor` saved earlier: reading starts at that page instead of
     * the first. `null`, saved from the last page, means nothing is left to
     * read.
     */
    readonly cursor?: string | null;
}
export interface CollectAllOptions {
    /** The most values to collect: reading stops once it has them. A positive whole number. */
    readonly max: number;
}
/**
 * Iterates over the pages of a paged listing. `readPage` reads one page:
 * merge the `page` it receives into the call's query and return the
 * method's result, with or without `throwOnError`:
 *
 * ```ts
 * for await (const page of paginatePages((page) =>
 *   peal.posts.list({ query: { ...page, limit: 100 } })
 * )) {
 *   console.log(page.items.length, page.nextCursor);
 * }
 * ```
 *
 * The first page is read with `{}`, or with `options.cursor` when given
 * (nothing is read when it is `null`), each later one with the previous page's `nextCursor`, until it is
 * `null`. A page is read only when the loop asks for it, so a `break`
 * stops further reads. A result with an `error` rejects the loop with
 * that error. Do not call `next()` again before the previous call settled.
 */
export declare const paginatePages: <R extends PageAnswer>(readPage: (page: PageQuery) => Promise<R>, options?: PaginateOptions) => AsyncIterableIterator<ListPage<R>>;
/**
 * Iterates over every item of a paged listing, page after page, as
 * `paginatePages` reads them:
 *
 * ```ts
 * for await (const post of paginate((page) =>
 *   peal.posts.list({ query: { ...page, limit: 100 } })
 * )) {
 *   console.log(post.id);
 * }
 * ```
 *
 * A page is read only when the items before it are used up, so a `break`
 * stops further reads.
 */
export declare const paginate: <R extends PageAnswer>(readPage: (page: PageQuery) => Promise<R>, options?: PaginateOptions) => AsyncIterableIterator<PageItemOf<R>>;
/**
 * Gathers the values of `source` into an array, `max` of them at most.
 * Once it has `max`, it stops the source, so `paginate` reads no further
 * page: a result of exactly `max` values may mean the list has more.
 * `max` counts values, not reads: empty pages do not count toward it.
 */
export declare const collectAll: <T>(source: AsyncIterable<T>, options: CollectAllOptions) => Promise<T[]>;
