import { Internals } from "@alchemy.run/domain/Model";
import { WorkspacePosts } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { StoredPostsLive } from "../../src/runtime/StoredPosts.ts";

/** `StoredPosts` over lists that hold `posts`, in the form they are stored in. */
export const storedPostsHolding = (posts: Readonly<Record<string, Schema.Json>>) =>
  Layer.fresh(StoredPostsLive).pipe(
    Layer.provide(
      Layer.effect(
        Internals,
        Effect.map(Internals, (internals) => ({
          ...internals,
          views: new Map(
            [...internals.views].map(([name, view]) => [
              name,
              name === WorkspacePosts.viewName
                ? {
                    ...view,
                    read: (key: string) =>
                      Effect.map(view.read(key), (snapshot) => ({ ...snapshot, state: { posts } })),
                  }
                : view,
            ]),
          ),
        })),
      ),
    ),
  );
