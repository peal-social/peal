import { DateTime } from "effect";
import type { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Written } from "peal-domain-publishing/Post/PostState";
import type { CalendarFilter } from "#posts/calendar-filter.ts";
import { filtersOf, queryOf } from "#posts/post-list-filter.ts";
import type { PostListFilters } from "#posts/post-list-filter.ts";
import { postOf } from "#posts/shapes.ts";
import type { Post } from "#posts/shapes.ts";

/**
 * A post as the list and the calendar show it: the post as its screens
 * read it (`#posts/shapes.ts`), its tags, and when it was written.
 */
export interface ListedPost extends Post {
  readonly tagIds: readonly string[];
  readonly createdAt: DateTime.Utc;
}

/**
 * A post as the list shows it, from its row, what it says and its tags:
 * none when it could not be read (deleted meanwhile).
 */
export const listedPostOf = (
  row: PostRow,
  post: Written | null,
  tagIds: readonly string[],
): readonly ListedPost[] =>
  post === null ? [] : [{ ...postOf(row.postId, post), createdAt: row.createdAt, tagIds }];

/** Removed from every platform it went out on: kept, dimmed. */
export const isRemovedEverywhere = (post: {
  readonly targets: readonly Pick<Post["targets"][number], "removedAt" | "status">[];
}): boolean => {
  const live = post.targets.filter(({ status }) => status === "published");

  return live.length > 0 && live.every(({ removedAt }) => removedAt !== null);
};

/** What a decision on a post names, while it waits for an approval. */
export const decisionOf = (
  post: Pick<Post, "written">,
): {
  readonly requestId: RequestId;
  readonly subjectHash: string;
} | null => {
  const { status } = post.written;

  return status._tag === "PendingApproval"
    ? { requestId: status.requestId, subjectHash: status.subjectHash }
    : null;
};

// A key's parts, apart: none of them holds a "|" (a query string writes it %7C).
const keyParts = (key: string): readonly string[] => key.split("|");

/** The key of a page of the list: its workspace, its filters, the cursor. */
export const listPageKey = (
  workspaceId: string,
  filters: PostListFilters,
  after: string | null,
): string => [workspaceId, queryOf(filters), after ?? ""].join("|");

/** What a page's key names: its workspace, its filters and its cursor. */
export interface ListPageAsked {
  readonly workspaceId: string;
  readonly filters: PostListFilters;
  readonly after: string | null;
}

/** What a page's key names. */
export const pageOfKey = (key: string): ListPageAsked => {
  const [workspaceId = "", query = "", after = ""] = keyParts(key);

  return {
    after: after === "" ? null : after,
    filters: filtersOf(new URLSearchParams(query)),
    workspaceId,
  };
};

/** The key of the calendar's span: its workspace, its bounds, then the filter. */
export const spanKey = (
  workspaceId: string,
  from: DateTime.Utc,
  to: DateTime.Utc,
  filter: CalendarFilter,
): string =>
  [
    workspaceId,
    String(DateTime.toEpochMillis(from)),
    String(DateTime.toEpochMillis(to)),
    filter.channelIds.join(","),
    filter.tagIds.join(","),
    filter.queueIds.join(","),
  ].join("|");

const idsOf = (written: string): readonly string[] => (written === "" ? [] : written.split(","));

/** What a span's key names: its workspace, its bounds and the filter. */
export interface SpanAsked {
  readonly workspaceId: string;
  readonly from: number;
  readonly to: number;
  readonly filter: CalendarFilter;
}

/** What a span's key names. */
export const spanOfKey = (key: string): SpanAsked => {
  const [workspaceId = "", from = "0", to = "0", channels = "", tags = "", queues = ""] =
    keyParts(key);

  return {
    filter: {
      channelIds: idsOf(channels),
      queueIds: idsOf(queues),
      tagIds: idsOf(tags),
    },
    from: Number(from),
    to: Number(to),
    workspaceId,
  };
};

/**
 * Whether the calendar places a row the span holds: a post with a time,
 * never a draft, which keeps the time it lost.
 */
export const isPlaced = (row: PostRow): boolean =>
  row.scheduledAt !== null && row.status !== "draft";

/**
 * Every post a span's rows place, the filter's hidden ones included, by
 * the words the calendar's posts use: a cancelled one no longer goes out.
 */
export const everyPlaced = (
  rows: readonly PostRow[],
): readonly {
  readonly at: DateTime.Utc;
  readonly post: {
    readonly id: string;
    readonly queueId: string | null;
    readonly status: string;
  };
}[] =>
  rows.flatMap((row) =>
    row.scheduledAt === null || !isPlaced(row) || row.status === "cancelled"
      ? []
      : [
          {
            at: row.scheduledAt,
            post: {
              id: row.postId,
              queueId: row.queueId,
              status: row.status === "pendingApproval" ? "awaitingApproval" : row.status,
            },
          },
        ],
  );
