import { DateTime, Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import type { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { Written } from "peal-domain-publishing/Post/PostState";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import type { WeeklyTime } from "peal-domain-publishing/Schedule/Week";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, newCommandId, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";
import { listFilterOf } from "#posts/calendar-filter.ts";
import type { CalendarFilter } from "#posts/calendar-filter.ts";
import { filtersOf, listInputOf, queryOf } from "#posts/post-list-filter.ts";
import type { ListInput, PostListFilters } from "#posts/post-list-filter.ts";
import { postOf } from "#posts/shapes.ts";
import type { Post } from "#posts/shapes.ts";
import { postsChanged } from "#publishing/atoms.ts";
import { keepWrites, lastWrites, waitingFor } from "#publishing/written.ts";
import type { Tag } from "#tags/post-tags.ts";

// The posts list and the calendar as they read the publishing model: a
// post as a row shows it (`ListedPost`), its tags beside it, a page of the
// list, the posts of a span of time, and the workspace's tags and queues
// the filters name. Posts are the shapes of `#posts/shapes.ts`. The
// model's list applies every filter and the calendar's span itself: what
// is read here is what shows.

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
  tagIds: readonly string[]
): readonly ListedPost[] =>
  post === null
    ? []
    : [{ ...postOf(row.postId, post), createdAt: row.createdAt, tagIds }];

/** Removed from every platform it went out on: kept, dimmed. */
export const isRemovedEverywhere = (post: {
  readonly targets: readonly Pick<
    Post["targets"][number],
    "removedAt" | "status"
  >[];
}): boolean => {
  const live = post.targets.filter(({ status }) => status === "published");

  return live.length > 0 && live.every(({ removedAt }) => removedAt !== null);
};

/** What a decision on a post names, while it waits for an approval. */
export const decisionOf = (
  post: Pick<Post, "written">
): {
  readonly requestId: RequestId;
  readonly subjectHash: string;
} | null => {
  const { status } = post.written;

  return status._tag === "PendingApproval"
    ? { requestId: status.requestId, subjectHash: status.subjectHash }
    : null;
};

type Publishing = typeof PublishingApi.Client.Service;

/** One post's details and tags, beside its row. */
const readListed = (
  publishing: Publishing,
  row: PostRow,
  workspaceId: string
) => {
  const options = inWorkspace(workspaceId);

  return Effect.all(
    [
      publishing.Details.get(row.postId, options).pipe(
        Effect.map((state) => (state?._tag === "Created" ? state : null)),
        Effect.catch(() => Effect.succeed(null))
      ),
      publishing.PostTagList.get(row.postId, options).pipe(
        Effect.map((tags): readonly string[] => tags?.tagIds ?? []),
        // A post never tagged has no list.
        Effect.catch(() => Effect.succeed<readonly string[]>([]))
      ),
    ],
    { concurrency: 2 }
  ).pipe(Effect.map(([post, tagIds]) => listedPostOf(row, post, tagIds)));
};

/** What reads the list and the calendar again once a change lands. */
export const listingChanged = (workspaceId: string): readonly string[] => [
  ...postsChanged(workspaceId),
  `tags:${workspaceId}`,
  `queues:${workspaceId}`,
];

// A key's parts, apart: none of them holds a "|" (a query string writes it %7C).
const keyParts = (key: string): readonly string[] => key.split("|");

/** The key of a page of the list: its workspace, its filters, the cursor. */
export const listPageKey = (
  workspaceId: string,
  filters: PostListFilters,
  after: string | null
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

/** How many posts a page of the list holds. */
export const listPageSize = 30;

/** A page of the list, and where the next one starts. */
export interface ListPage {
  readonly entries: readonly ListedPost[];
  readonly cursor: string | null;
}

/**
 * A page of the workspace's posts, newest first, as the filters ask the
 * model's list, each with its details and tags, read a few at a time.
 */
export const listPageAtom = Atom.family((key: string) => {
  const { after, filters, workspaceId } = pageOfKey(key);
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom((get) =>
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing
            .List(
              listInputOf(filters),
              after === null
                ? {
                    ...options,
                    ...waitingFor(get(lastWrites(workspaceId))),
                    take: listPageSize,
                  }
                : { ...options, after, take: listPageSize }
            )
            .pipe(
              Effect.flatMap((page) =>
                Effect.forEach(
                  page.entries,
                  (row) => readListed(publishing, row, workspaceId),
                  { concurrency: 6 }
                ).pipe(
                  Effect.map((entries): ListPage => ({
                    cursor: page.cursor,
                    entries: entries.flat(),
                  }))
                )
              )
            )
        )
      )
    )
    .pipe(Atom.withReactivity(listingChanged(workspaceId)));
});

/** The key of the calendar's span: its workspace, its bounds, then the filter. */
export const spanKey = (
  workspaceId: string,
  from: DateTime.Utc,
  to: DateTime.Utc,
  filter: CalendarFilter
): string =>
  [
    workspaceId,
    String(DateTime.toEpochMillis(from)),
    String(DateTime.toEpochMillis(to)),
    filter.channelIds.join(","),
    filter.tagIds.join(","),
    filter.queueIds.join(","),
  ].join("|");

const idsOf = (written: string): readonly string[] =>
  written === "" ? [] : written.split(",");

/** What a span's key names: its workspace, its bounds and the filter. */
export interface SpanAsked {
  readonly workspaceId: string;
  readonly from: number;
  readonly to: number;
  readonly filter: CalendarFilter;
}

/** What a span's key names. */
export const spanOfKey = (key: string): SpanAsked => {
  const [
    workspaceId = "",
    from = "0",
    to = "0",
    channels = "",
    tags = "",
    queues = "",
  ] = keyParts(key);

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

/** How many posts a page of the calendar's span holds. */
const spanPageSize = 100;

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
  rows: readonly PostRow[]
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
              status:
                row.status === "pendingApproval"
                  ? "awaitingApproval"
                  : row.status,
            },
          },
        ]
  );

/**
 * The posts of a span the calendar shows, and the rows of every post the
 * span holds, the filter's hidden ones included: what says how many it
 * hides, and which queue slots are held (`slotHolders`).
 */
export interface SpanRead {
  readonly posts: readonly ListedPost[];
  readonly everyRow: readonly PostRow[];
}

/**
 * The posts with a time within a span, as the calendar shows them: the
 * model's list asked for the span and the filter, soonest first, page
 * after page to its end (a span is a day, a week or a month's weeks, so
 * its pages end), each read with its details and tags. While a filter
 * narrows it, the span's rows alone are read too, unfiltered.
 */
export const spanAtom = Atom.family((key: string) => {
  const { filter, from, to, workspaceId } = spanOfKey(key);
  const options = inWorkspace(workspaceId);

  const span: ListInput = {
    before: DateTime.makeUnsafe(to),
    from: DateTime.makeUnsafe(from),
    sort: "scheduledAsc",
  };

  const rows = (
    publishing: Publishing,
    input: ListInput,
    after: string | null,
    writes: ReturnType<typeof waitingFor>
  ): Effect.Effect<readonly PostRow[], unknown> =>
    publishing
      .List(
        input,
        after === null
          ? { ...options, ...writes, take: spanPageSize }
          : { ...options, after, take: spanPageSize }
      )
      .pipe(
        Effect.flatMap((page) => {
          const here = page.entries.filter(isPlaced);

          return page.cursor === null
            ? Effect.succeed(here)
            : rows(publishing, input, page.cursor, writes).pipe(
                Effect.map((rest) => [...here, ...rest])
              );
        })
      );

  const asked = { ...span, ...listFilterOf(filter) };
  const filtering = Object.keys(asked).length > Object.keys(span).length;

  return domainRuntime
    .atom((get) => {
      const writes = waitingFor(get(lastWrites(workspaceId)));

      return PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          Effect.all(
            [
              rows(publishing, asked, null, writes),
              filtering
                ? rows(publishing, span, null, writes)
                : Effect.succeed<readonly PostRow[] | null>(null),
            ],
            { concurrency: 2 }
          ).pipe(
            Effect.flatMap(([found, all]) =>
              Effect.forEach(
                found,
                (row) => readListed(publishing, row, workspaceId),
                { concurrency: 6 }
              ).pipe(
                Effect.map((posts): SpanRead => ({
                  everyRow: all ?? found,
                  posts: posts.flat(),
                }))
              )
            )
          )
        )
      );
    })
    .pipe(Atom.withReactivity(listingChanged(workspaceId)));
});

/** A queue as the filters and the day view read it. */
export interface ListedQueue {
  readonly id: string;
  readonly name: string;
  readonly week: readonly WeeklyTime[];
  readonly timeZone: string;
}

/** What the filters name of what the workspace saved: its tags and queues. */
export interface Saved {
  readonly queues: readonly ListedQueue[];
  readonly tags: readonly Tag[];
}

/** Nothing saved: what the filters offer while it is read. */
export const nothingSaved: Saved = { queues: [], tags: [] };

/** The workspace's tags and queues, oldest first, each read from its card. */
export const savedAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          publishing.Shelf.get(key, options).pipe(
            Effect.flatMap((shelf) =>
              Effect.all(
                [
                  Effect.forEach(
                    shelf?.tag ?? [],
                    (id) =>
                      publishing.TagCard.get(TagId.make(id), options).pipe(
                        Effect.map((card): readonly Tag[] =>
                          card?._tag === "Kept"
                            ? [{ colour: card.colour, id, name: card.name }]
                            : []
                        ),
                        Effect.catch(() => Effect.succeed<readonly Tag[]>([]))
                      ),
                    { concurrency: 6 }
                  ),
                  Effect.forEach(
                    shelf?.queue ?? [],
                    (id) =>
                      publishing.Timetable.get(QueueId.make(id), options).pipe(
                        Effect.map((queue): readonly ListedQueue[] =>
                          queue?._tag === "Kept"
                            ? [
                                {
                                  id,
                                  name: queue.name,
                                  timeZone: queue.timeZone,
                                  week: queue.week,
                                },
                              ]
                            : []
                        ),
                        Effect.catch(() =>
                          Effect.succeed<readonly ListedQueue[]>([])
                        )
                      ),
                    { concurrency: 6 }
                  ),
                ],
                { concurrency: 2 }
              )
            ),
            Effect.map(([tags, queues]): Saved => ({
              queues: queues.flat(),
              tags: tags.flat(),
            }))
          )
        )
      )
    )
    .pipe(Atom.withReactivity(listingChanged(workspaceId)));
});

interface Sent {
  readonly workspaceId: string;
  readonly commandId?: string;
}

/** Files a post under these tags, instead of those it has. */
export const setPostTags = domainRuntime.fn(
  (
    input: Sent & {
      readonly postId: string;
      readonly tagIds: readonly string[];
    },
    get
  ) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce(
          (commandId) =>
            publishing.TagPost(
              {
                postId: PostId.make(input.postId),
                tagIds: input.tagIds.map((id) => TagId.make(id)),
                workspaceId: WorkspaceId.make(input.workspaceId),
              },
              {
                ...inWorkspace(input.workspaceId),
                commandId,
                consistency: "strong",
              }
            ),
          input.commandId
        )
      ),
      Effect.tap(keepWrites(get, input.workspaceId))
    ).pipe(Reactivity.mutation(listingChanged(input.workspaceId)))
);

/**
 * Starts a thread on a post, about the whole post: what changes are
 * wanted, told to its author before it goes back to draft.
 */
export const commentOnPost = domainRuntime.fn(
  (input: Sent & { readonly postId: string; readonly text: string }) =>
    PublishingApi.Client.pipe(
      Effect.flatMap((publishing) =>
        sendOnce(
          (commandId) =>
            publishing.AddComment(
              {
                anchor: null,
                postId: PostId.make(input.postId),
                text: input.text,
                threadId: ThreadId.make(newCommandId()),
              },
              {
                ...inWorkspace(input.workspaceId),
                commandId,
                consistency: "strong",
              }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(listingChanged(input.workspaceId)))
);
