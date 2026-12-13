import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { Content } from "peal-domain-publishing/Post/Content";
import { DraftDestinations } from "peal-domain-publishing/Post/CreatePost.command";
import { namedBy } from "peal-domain-publishing/Rules/Check";
import { Directory } from "peal-domain-publishing/Rules/Directory.external";
import { type Facts, Known } from "peal-domain-publishing/Rules/Known.context";
import { LookUp } from "peal-domain-publishing/Rules/LookUp.middleware";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { shownName } from "peal-domain-social-accounts/Account/Shown.view";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { isSocial } from "peal-domain-social-accounts/Platform";
import { OutgoingReader } from "./OutgoingReader.ts";

interface LookUpArgs {
  readonly workspaceId: WorkspaceId;
  readonly socialAccountIds: ReadonlyArray<SocialAccountId>;
  readonly assetIds: ReadonlyArray<MediaAssetId>;
}

/**
 * What the social accounts and media models know of the social accounts and files a
 * post names, read through their internal Apis: a social account of the
 * workspace that is connected and takes posts (`Access`), and a file of
 * the workspace that is ready and not audio (`Delivery`). One left out is
 * not the workspace's, is gone, or is not ready. It only reads.
 */
export class PostFacts extends Context.Service<
  PostFacts,
  { readonly lookUp: (args: LookUpArgs) => Effect.Effect<Facts> }
>()("Peal/Publishing/PostFacts") {}

export const PostFactsLive = Layer.effect(
  PostFacts,
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const media = yield* MediaInternalApi.Client;
    const shortLinks = yield* ShortLinksInternalApi.Client;
    const context = yield* Effect.context<
      | Domain.Api.ClientKey<"social-accounts-internal">
      | Domain.Api.ClientKey<"media-internal">
      | Domain.Api.ClientKey<"short-links-internal">
    >();

    return PostFacts.of({
      lookUp: ({ workspaceId, socialAccountIds, assetIds }) =>
        Effect.gen(function* () {
          const uniqueAccounts = [...new Set(socialAccountIds)];
          const uniqueAssets = [...new Set(assetIds)];
          const [known, files, setting] = yield* Effect.all(
            [
              Effect.forEach(
                uniqueAccounts,
                (socialAccountId) =>
                  socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
                    Effect.orDie,
                    Effect.flatMap((access) => {
                      if (
                        access === null ||
                        access._tag !== "Connected" ||
                        access.workspaceId !== workspaceId
                      )
                        return Effect.succeed([]);
                      const { platform, login } = access;
                      if (!isSocial(platform)) return Effect.succeed([]);
                      // The name it shows under, which a review page names it by.
                      return socialAccounts.Shown.get(socialAccountId, { atLeast: [] }).pipe(
                        Effect.orDie,
                        Effect.map((shown) => [
                          {
                            socialAccountId,
                            platform,
                            login,
                            name: shown === null ? null : shownName(shown),
                          },
                        ]),
                      );
                    }),
                  ),
                { concurrency: 8 },
              ),
              Effect.forEach(
                uniqueAssets,
                (assetId) =>
                  media.Delivery({ workspaceId, assetId, minutes: 1 }, { atLeast: [] }).pipe(
                    Effect.map((file) => [
                      {
                        assetId,
                        type: file.contentType,
                        byteSize: file.byteSize,
                        durationMs: file.metadata.durationMs,
                        width: file.metadata.width,
                        height: file.metadata.height,
                      },
                    ]),
                    Effect.catchTag(["AssetNotFound", "NotPublishable"], () => Effect.succeed([])),
                    Effect.orDie,
                  ),
                { concurrency: 8 },
              ),
              // The workspace's default for its new posts' links, as the short links model keeps it.
              shortLinks.Setting.get(workspaceId, { atLeast: [] }).pipe(Effect.orDie),
            ],
            { concurrency: 3 },
          );

          return {
            socialAccounts: known.flat(),
            files: files.flat(),
            shortenLinks: setting?.byDefault === true,
          };
        }).pipe(Effect.provide(context)),
    });
  }),
);

/** The publishing model's `Directory`, over {@link PostFacts}. */
export const DirectoryLive = Directory.toLayer(
  Effect.gen(function* () {
    const facts = yield* PostFacts;

    return { lookUp: facts.lookUp };
  }),
);

const Named = Schema.Struct({
  input: Schema.Struct({
    workspaceId: WorkspaceId,
    postId: PostId,
    content: Schema.optional(Content),
    targets: Schema.optional(DraftDestinations),
  }),
});
const namedOf = Schema.decodeUnknownOption(Named);

/**
 * The `LookUp` middleware, as the model's documentation lays it out: the
 * social accounts and files of the command's `targets` and `content`, or, for a
 * command that names only a post (`SchedulePost`), those of the post as its
 * live aggregate state (`PostSnapshot`) holds them; then what the two models
 * know of them, as the `Known` the decision checks.
 */
export const LookUpLive = Layer.effect(
  LookUp,
  Effect.gen(function* () {
    const facts = yield* PostFacts;
    const outgoing = yield* OutgoingReader;

    return (effect, { payload }) =>
      Effect.gen(function* () {
        const call = namedOf(payload);
        if (Option.isNone(call))
          return yield* Effect.die(new Error("LookUp needs workspaceId and postId"));
        const { workspaceId, postId, content, targets } = call.value.input;
        const named =
          content !== undefined && targets !== undefined
            ? namedBy(content, targets)
            : yield* Effect.map(outgoing.current(postId), (post) =>
                post._tag === "Created"
                  ? namedBy(post.content, post.targets)
                  : { socialAccountIds: [], assetIds: [] },
              );
        const known = yield* facts.lookUp({ workspaceId, ...named });
        return yield* Effect.provideService(effect, Known, known);
      });
  }),
);
