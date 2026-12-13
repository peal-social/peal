import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { ArticleState } from "peal-domain-blogs/Article/State";
import { InternalApi as BlogsInternalApi } from "peal-domain-blogs/InternalApi.api";

type Internal = typeof BlogsInternalApi.Client.Service;

/**
 * What the server's ports read of the blogs model while they serve it: an
 * article's `Outgoing` view (what a site is sent, the update pending, the
 * files a command shows). The ports are part of what hosts the model, so
 * its client cannot be built before them: the reader waits for it, and
 * {@link fillArticles} hands it the client once the model is up, in the
 * same build.
 */
export class ArticleReader extends Context.Service<
  ArticleReader,
  {
    readonly read: (articleId: ArticleId) => Effect.Effect<ArticleState>;
    /** Reads the article's live aggregate state directly, with no view lag (`ArticleSnapshot`). */
    readonly current: (articleId: ArticleId) => Effect.Effect<ArticleState>;
    readonly fill: (internal: Internal) => Effect.Effect<void>;
  }
>()("Peal/Blogs/ArticleReader") {}

/** An empty reader: one per build, as Layers are shared by reference. */
export const ArticleReaderSlot = Layer.effect(
  ArticleReader,
  Effect.map(Deferred.make<Internal>(), (client) =>
    ArticleReader.of({
      read: (articleId) =>
        Deferred.await(client).pipe(
          Effect.flatMap((internal) =>
            internal.Outgoing.get(articleId, { atLeast: [] }).pipe(Effect.orDie),
          ),
          Effect.map((state): ArticleState => state ?? { _tag: "Absent" }),
        ),
      current: (articleId) =>
        Deferred.await(client).pipe(
          Effect.flatMap((internal) => internal.ArticleSnapshot({ articleId }).pipe(Effect.orDie)),
        ),
      fill: (internal) => Deferred.succeed(client, internal).pipe(Effect.asVoid),
    }),
  ),
);

/** Hands the reader the blogs model's internal client. */
export const fillArticles = Layer.effectDiscard(
  Effect.gen(function* () {
    const reader = yield* ArticleReader;
    const blogs = yield* BlogsInternalApi.Client;
    yield* reader.fill(blogs);
  }),
);
