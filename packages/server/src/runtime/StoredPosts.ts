import { Internals } from "@alchemy.run/domain/Model";
import { PostSummary, WorkspacePosts } from "@peal/domain";
import type { WorkspaceId } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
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

export interface StoredPostsShape {
  readonly countPublishedInUtcMonth: (
    workspaceId: WorkspaceId,
    now: DateTime.Utc,
  ) => Effect.Effect<number>;
  /** The posts of the workspace among `postIds`, each as `WorkspacePosts` lists it. */
  readonly find: (workspaceId: WorkspaceId, postIds: readonly string[]) => Effect.Effect<Posts>;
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
    };
  }),
);
