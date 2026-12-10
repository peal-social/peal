import { Option, Schema } from "effect";
import type { DateTime } from "effect";
import { Result, Sort } from "peal-domain-publishing/Post/PostIndex";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { PostStatus } from "#posts/shapes.ts";

/** How a finished post ended. */
export type PostOutcome = Result;

/**
 * What the publishing model's `List` is asked: its filters (a list of ids
 * matches a post that has one of them), a range of the posts' time and
 * the order.
 */
export interface ListInput {
  readonly status?: PostRow["status"];
  readonly result?: PostOutcome;
  readonly socialAccountIds?: readonly SocialAccountId[];
  readonly tagIds?: readonly TagId[];
  readonly queueIds?: readonly QueueId[];
  readonly from?: DateTime.Utc;
  readonly before?: DateTime.Utc;
  readonly sort?: Sort;
}

/** A post's status, by the catalogues' words, as the address writes it. */
export const PostStatusSchema = Schema.Literals([
  "draft",
  "awaitingApproval",
  "scheduled",
  "publishing",
  "finished",
  "cancelled",
]);

/**
 * What the posts list shows, kept in the page's query string so a link
 * shows the same list. An outcome is a filter on finished posts only. The
 * model's list applies every one of them (`listInputOf`).
 */
export interface PostListFilters {
  readonly channelId?: string;
  readonly outcome?: PostOutcome;
  readonly queueId?: string;
  readonly sort?: Sort;
  readonly status?: PostStatus;
  readonly tagId?: string;
}

/** Every post, newest first. */
export const noFilters: PostListFilters = {};

/** What the query string holds, as `URLSearchParams` reads it. */
interface QueryString {
  readonly get: (name: string) => string | null;
}

const read = <A>(schema: Schema.Codec<A, string>, value: string | null): Option.Option<A> =>
  value === null || value === "" ? Option.none() : Schema.decodeOption(schema)(value);

type Writable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * The filters a query string names. A value it does not know, as a link
 * written by hand may hold, is ignored, and so is an outcome without the
 * finished status.
 */
export const filtersOf = (query: QueryString): PostListFilters => {
  const status = read(PostStatusSchema, query.get("status"));
  const outcome = read(Result, query.get("outcome"));
  const channelId = read(Schema.String, query.get("channel"));
  const tagId = read(Schema.String, query.get("tag"));
  const queueId = read(Schema.String, query.get("queue"));
  const sort = read(Sort, query.get("sort"));

  const filters: Writable<PostListFilters> = {};

  if (Option.isSome(status)) {
    filters.status = status.value;
  }

  if (Option.isSome(outcome) && filters.status === "finished") {
    filters.outcome = outcome.value;
  }

  if (Option.isSome(channelId)) {
    filters.channelId = channelId.value;
  }

  if (Option.isSome(tagId)) {
    filters.tagId = tagId.value;
  }

  if (Option.isSome(queueId)) {
    filters.queueId = queueId.value;
  }

  if (Option.isSome(sort) && sort.value !== "createdDesc") {
    filters.sort = sort.value;
  }

  return filters;
};

/** The query string of the filters, without the defaults. */
export const queryOf = (filters: PostListFilters): string =>
  new URLSearchParams([
    ...(filters.status === undefined ? [] : [["status", filters.status]]),
    ...(filters.outcome === undefined ? [] : [["outcome", filters.outcome]]),
    ...(filters.channelId === undefined ? [] : [["channel", filters.channelId]]),
    ...(filters.tagId === undefined ? [] : [["tag", filters.tagId]]),
    ...(filters.queueId === undefined ? [] : [["queue", filters.queueId]]),
    ...(filters.sort === undefined || filters.sort === "createdDesc"
      ? []
      : [["sort", filters.sort]]),
  ]).toString();

/** The status the model's list is asked for, by its own names. */
export const listedOf = (status: PostStatus | undefined): PostRow["status"] | undefined =>
  status === "awaitingApproval" ? "pendingApproval" : status;

/**
 * What the model's list is asked for: every filter, which the model
 * applies (a channel taken off a post no longer lists it), newest first.
 */
export const listInputOf = (filters: PostListFilters): ListInput => {
  const input: Writable<ListInput> = {};
  const status = listedOf(filters.status);

  if (status !== undefined) {
    input.status = status;
  }

  if (filters.outcome !== undefined) {
    input.result = filters.outcome;
  }

  if (filters.channelId !== undefined) {
    input.socialAccountIds = [SocialAccountId.make(filters.channelId)];
  }

  if (filters.tagId !== undefined) {
    input.tagIds = [TagId.make(filters.tagId)];
  }

  if (filters.queueId !== undefined) {
    input.queueIds = [QueueId.make(filters.queueId)];
  }

  if (filters.sort !== undefined) {
    input.sort = filters.sort;
  }

  return input;
};

/** Whether the filters narrow the list. */
export const isFiltering = (filters: PostListFilters): boolean =>
  filters.status !== undefined ||
  filters.channelId !== undefined ||
  filters.tagId !== undefined ||
  filters.queueId !== undefined;

/** A filter of the query string, by its name there. */
export type FilterName = "channel" | "outcome" | "queue" | "sort" | "status" | "tag";

/**
 * The filters with one changed, or taken off with `undefined`: read back
 * from the query string, so a value the list does not know is dropped, and
 * so is an outcome once the status is not "finished".
 */
export const withFilter = (
  filters: PostListFilters,
  name: FilterName,
  value: string | undefined,
): PostListFilters => {
  const query = new URLSearchParams(queryOf(filters));

  if (value === undefined) {
    query.delete(name);
  } else {
    query.set(name, value);
  }

  return filtersOf(query);
};

/**
 * The posts list's views, its tabs (DESIGN.md, "Filters and display"): all
 * of them, then the states people open most, each a status.
 */
export const postViews = [
  { status: undefined, view: "all" },
  { status: "draft", view: "drafts" },
  { status: "scheduled", view: "scheduled" },
  { status: "awaitingApproval", view: "approval" },
] as const satisfies readonly {
  readonly status: PostStatus | undefined;
  readonly view: string;
}[];

/** A tab of the posts list. */
export type PostView = (typeof postViews)[number]["view"];

/**
 * Where a tab of the posts list is, under its workspace: `/posts` with the
 * tab's status in the query, as the tab's own link writes it.
 */
export const postViewPath = (view: PostView): string => {
  const status = postViews.find((listed) => listed.view === view)?.status;

  return status === undefined ? "/posts" : `/posts?${queryOf({ ...noFilters, status })}`;
};

/** Whether a tab shows the list's status, so no chip repeats it. */
export const isViewStatus = (status: PostStatus | undefined): boolean =>
  postViews.some((view) => view.status === status && status !== undefined);

/**
 * Whether the filters narrow the list beyond its tab: a status a tab
 * shows is the view, not a filter.
 */
export const isFilteringView = (filters: PostListFilters): boolean => {
  const { status, ...rest } = filters;

  return isFiltering(isViewStatus(status) ? rest : filters);
};
