import { Internals } from "@alchemy.run/domain/Model";
import { PostSummary, WorkspacePosts } from "@peal/domain";
import { PostId } from "@peal/shared/Ids";
import type { WorkspaceId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

type PostSummary = typeof PostSummary.Type;
type Posts = Readonly<Record<string, PostSummary>>;

const decodePosts = Schema.decodeUnknownEffect(
  Schema.toCodecJson(Schema.Record(Schema.String, PostSummary)),
);

const UTC_ISO_MONTH = /^(\d{4}-\d{2})-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

const utcMonthKey = (timestamp: DateTime.Utc): string => {
  const { month, year } = DateTime.toPartsUtc(timestamp);

  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
};

const storedUtcMonthKey = (value: string): string | null => {
  const match = UTC_ISO_MONTH.exec(value);
  if (match?.[1] !== undefined) {
    return match[1];
  }

  const parsed = DateTime.make(value);

  return Option.isSome(parsed) ? utcMonthKey(parsed.value) : null;
};

const incrementMonthCount = (counts: Map<string, number>, month: string): void => {
  counts.set(month, (counts.get(month) ?? 0) + 1);
};

const StoredPostStatusDate = Schema.Struct({
  publishedAt: Schema.optional(Schema.NullOr(Schema.String)),
  scheduledAt: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.String),
});
type StoredPostStatusDate = typeof StoredPostStatusDate.Type;

const isStoredPostStatusDate = Schema.is(StoredPostStatusDate);
const EMPTY_MONTH_COUNTS: ReadonlyMap<string, number> = new Map();

const publishedMonthOf = (entry: StoredPostStatusDate): string | null => {
  if (entry.status !== "published" && entry.status !== "partialFailure") {
    return null;
  }

  const wentOutAt = entry.publishedAt ?? entry.scheduledAt;

  return wentOutAt !== undefined && wentOutAt !== null ? storedUtcMonthKey(wentOutAt) : null;
};

const recordPublishedMonth = (counts: Map<string, number>, entry: StoredPostStatusDate): void => {
  const month = publishedMonthOf(entry);
  if (month !== null) {
    incrementMonthCount(counts, month);
  }
};

const StoredPublishedPost = Schema.Struct({
  previewText: Schema.optional(Schema.String),
  publishedAt: Schema.optional(Schema.NullOr(Schema.String)),
  targets: Schema.Array(
    Schema.Struct({
      permalink: Schema.optional(Schema.NullOr(Schema.String)),
      platformPostId: Schema.optional(Schema.NullOr(Schema.String)),
      socialAccountId: Schema.String,
      status: Schema.optional(Schema.String),
    }),
  ),
  title: Schema.optional(Schema.NullOr(Schema.String)),
});

type StoredPublishedPost = typeof StoredPublishedPost.Type;

const isStoredPublishedPost = Schema.is(StoredPublishedPost);
const isPostId = Schema.is(PostId);

export interface PublishedPost {
  readonly postId: PostId;
  readonly previewText: string;
  readonly publishedAt: DateTime.Utc | null;
  readonly title: string;
}

interface PublishedTargetRef {
  readonly permalink: string | null;
  readonly platformPostId: string | null;
  readonly socialAccountId: string;
}

/** Finds the Peal post behind a post read from a network, if Peal published it. */
export type FindPublishedPost = (target: PublishedTargetRef) => Option.Option<PublishedPost>;

const permalinkRefs = (permalink: string): readonly string[] => {
  if (!URL.canParse(permalink)) {
    return [];
  }

  const { hostname, pathname, searchParams } = new URL(permalink);
  const params = [...searchParams].filter(([name]) => !name.startsWith("utm_"));
  const query = params.map(([name, value]) => `${name}=${value}`).join("&");
  const path = pathname.replace(/\/+$/u, "");
  const address = `${hostname.replace(/^(?:www|m)\./u, "")}${path}?${query}`;
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);

  // With a query, the path names a page such as `/watch` and not the post.
  return query.length > 0 || lastSegment.length === 0 ? [address] : [address, lastSegment];
};

/**
 * What a post can be recognized by. The end of the address counts too: a renamed handle changes the
 * rest of it, and Facebook lists a post under another address than the one it was published with.
 */
const targetKeys = ({
  permalink,
  platformPostId,
  socialAccountId,
}: PublishedTargetRef): readonly string[] =>
  [
    ...(platformPostId !== null ? [platformPostId] : []),
    ...(permalink !== null ? permalinkRefs(permalink) : []),
  ].map((ref) => `${socialAccountId}\0${ref}`);

const indexPublishedPosts = (
  posts: readonly (readonly [PostId, StoredPublishedPost])[],
): ReadonlyMap<string, PublishedPost> => {
  const index = new Map<string, PublishedPost>();
  for (const [postId, entry] of posts) {
    const published: PublishedPost = {
      postId,
      previewText: entry.previewText ?? "",
      publishedAt: Option.getOrNull(
        Option.map(DateTime.make(entry.publishedAt ?? ""), DateTime.toUtc),
      ),
      title: entry.title ?? "",
    };
    const keys = entry.targets
      .filter(({ status }) => status === "published")
      .flatMap(({ permalink = null, platformPostId = null, socialAccountId }) =>
        targetKeys({ permalink, platformPostId, socialAccountId }),
      );
    for (const key of keys) {
      index.set(key, published);
    }
  }

  return index;
};

export interface StoredPostsShape {
  readonly countPublishedInUtcMonth: (
    workspaceId: WorkspaceId,
    now: DateTime.Utc,
  ) => Effect.Effect<number>;
  /** The posts of the workspace among `postIds`, each as `WorkspacePosts` lists it. */
  readonly find: (workspaceId: WorkspaceId, postIds: readonly string[]) => Effect.Effect<Posts>;
  readonly publishedPostFinder: (workspaceId: WorkspaceId) => Effect.Effect<FindPublishedPost>;
}

/**
 * Reads what `WorkspacePosts` stores in process, for requests that need a few posts of a workspace
 * or a monthly count: `WorkspacePosts.get` decodes and copies every post in the list, several times
 * over. It checks no access, so whoever answers a caller must authorize the workspace first.
 */
export class StoredPosts extends Context.Service<StoredPosts, StoredPostsShape>()(
  "Peal/StoredPosts",
) {}

export const StoredPostsLive = Layer.effect(
  StoredPosts,
  Effect.gen(function* () {
    const { views } = yield* Internals;
    const monthlyCountsByState = new WeakMap<object, ReadonlyMap<string, number>>();
    const publishedPostsByState = new WeakMap<object, ReadonlyMap<string, PublishedPost>>();
    const read = (workspaceId: WorkspaceId) =>
      views.get(WorkspacePosts.viewName)?.read(workspaceId) ??
      Effect.die("The model hosts no list of posts");

    return {
      countPublishedInUtcMonth: (workspaceId, now) =>
        read(workspaceId).pipe(
          Effect.map(({ state }) => {
            if (!Predicate.isReadonlyObject(state)) {
              return 0;
            }
            const monthKey = utcMonthKey(now);
            const cached = monthlyCountsByState.get(state);
            if (cached !== undefined) {
              return cached.get(monthKey) ?? 0;
            }

            const posts = state["posts"];
            if (!Predicate.isReadonlyObject(posts)) {
              monthlyCountsByState.set(state, EMPTY_MONTH_COUNTS);

              return 0;
            }

            const counts = new Map<string, number>();
            for (const entry of Object.values(posts)) {
              if (isStoredPostStatusDate(entry)) {
                recordPublishedMonth(counts, entry);
              }
            }
            monthlyCountsByState.set(state, counts);

            return counts.get(monthKey) ?? 0;
          }),
        ),
      find: (workspaceId, postIds) => {
        if (postIds.length === 0) {
          return Effect.succeed({});
        }

        return read(workspaceId).pipe(
          Effect.flatMap(({ state }) => {
            if (!Predicate.isReadonlyObject(state)) {
              return Effect.succeed({});
            }
            const posts = state["posts"];
            if (!Predicate.isReadonlyObject(posts)) {
              return Effect.succeed({});
            }

            const picked = new Map<string, unknown>();
            for (const postId of postIds) {
              if (!picked.has(postId) && Object.hasOwn(posts, postId)) {
                picked.set(postId, posts[postId]);
              }
            }
            if (picked.size === 0) {
              return Effect.succeed({});
            }

            return decodePosts(Object.fromEntries(picked));
          }),
          Effect.orDie,
        );
      },
      publishedPostFinder: (workspaceId) =>
        Effect.map(read(workspaceId), ({ state }) => {
          if (!Predicate.isReadonlyObject(state) || !Predicate.isReadonlyObject(state["posts"])) {
            return () => Option.none();
          }

          const index =
            publishedPostsByState.get(state) ??
            indexPublishedPosts(
              Object.entries(state["posts"]).filter(
                (entry): entry is [PostId, StoredPublishedPost] =>
                  isPostId(entry[0]) && isStoredPublishedPost(entry[1]),
              ),
            );
          publishedPostsByState.set(state, index);

          return (target) =>
            pipe(
              targetKeys(target),
              Array.findFirst((key) => Option.fromNullishOr(index.get(key))),
            );
        }),
    };
  }),
);
