import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ArticleIndex } from "peal-domain-blogs/Article/ArticleIndex";
import { InternalApi as BlogsInternalApi } from "peal-domain-blogs/InternalApi.api";
import { Attachments } from "peal-domain-media/Systems/Attachments.external";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { forgetInArticles } from "../Blogs/Cleanup.ts";

type Forget = (args: {
  readonly workspaceId: WorkspaceId;
  readonly assetId: MediaAssetId;
}) => Effect.Effect<void>;

/**
 * The media model's `Attachments`: the drafts that show a deleted file.
 * Articles lose it (`forgetInArticles`: `ForgetAsset` on each article of
 * the workspace that shows it, named after the file and the article).
 * Publishing has no command yet that drops a file from its drafts, so a
 * post's draft keeps showing a deleted file's id; once scheduled, the gate
 * refuses the part that shows it (`mediaRemoved`).
 *
 * Media is hosted before the blogs model, which holds its files through
 * media's client: `layer` gives media its port at once, and each deletion
 * waits until `fill`, built once blogs is up, hands it blogs' client. Call
 * it once per build: both share one slot by reference.
 */
export const attachmentsSlot = () => {
  class Slot extends Context.Service<
    Slot,
    {
      readonly forget: Deferred.Deferred<Forget>;
    }
  >()("Peal/Media/AttachmentsSlot") {}
  const slot = Layer.effect(
    Slot,
    Effect.map(Deferred.make<Forget>(), (forget) => ({ forget })),
  );
  const layer = Attachments.toLayer(
    Effect.map(Slot, ({ forget }) => ({
      forget: (args: Parameters<Forget>[0]) =>
        Deferred.await(forget).pipe(Effect.flatMap((live) => live(args))),
    })),
  ).pipe(Layer.provide(slot));
  const fill = Layer.effectDiscard(
    Effect.gen(function* () {
      const { forget } = yield* Slot;
      const context = yield* Effect.context<
        | ArticleIndex
        | Domain.Api.ClientKey<"blogs-internal">
        | typeof BlogsInternalApi.Client.Identifier
      >();
      yield* Deferred.succeed(forget, (args) =>
        forgetInArticles(args).pipe(Effect.provide(context)),
      );
    }),
  ).pipe(Layer.provide(slot));
  return { layer, fill };
};
