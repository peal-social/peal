import * as Effect from "effect/Effect";
import { NotPromotable, Posts, PostsUnavailable } from "peal-domain-ads/Placement/Posts.external";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";

type Reason = NotPromotable["reason"];

/**
 * Whether a post's target can be promoted, as publishing has it: the
 * workspace's, published, and a feed post (a story leaves after a day, and
 * a reel is known by its video's id, which no ad promotes). It answers the
 * social account it went out on and the platform's id of its first part.
 * The platform is the social accounts model's to say.
 */
export const promotableOf = (
  post: PostState,
  workspaceId: WorkspaceId,
  targetId: PostTargetId,
):
  | { readonly _tag: "Refused"; readonly reason: Reason }
  | {
      readonly _tag: "Promotable";
      readonly socialAccountId: SocialAccountId;
      readonly platformPostId: string;
    } => {
  if (post._tag !== "Created" || post.workspaceId !== workspaceId)
    return { _tag: "Refused", reason: "notFound" };
  const target = post.targets.find((each) => each.targetId === targetId);
  if (target === undefined) return { _tag: "Refused", reason: "notFound" };
  // A post found by hand may have no id at its platform: nothing an ad can name.
  if (target.status._tag !== "Published" || target.status.platformPostId === null) {
    return { _tag: "Refused", reason: "notPublished" };
  }
  const options = target.options;
  const format =
    options !== undefined && (options.platform === "facebook" || options.platform === "instagram")
      ? options.format
      : undefined;
  if (format !== undefined && format !== "feed") return { _tag: "Refused", reason: "notFeedPost" };
  return {
    _tag: "Promotable",
    socialAccountId: target.socialAccountId,
    platformPostId: target.status.platformPostId,
  };
};

/**
 * The model's `Posts`, over publishing's and the social accounts' internal
 * Apis, acting as the server. `hold` reads the post (`Outgoing`) and the
 * social account (`Access`), then takes publishing's hold under a command
 * id named after the boost (`ads-hold:<boostId>`), so the placement's
 * later attempts hold once; publishing then refuses to delete or change the
 * post on its platforms. `release` lets the hold go (`ads-release:<boostId>`).
 * A model that does not answer, or a post whose edit on its platform is
 * under way, is unavailable for now: the placement tries again later, and
 * the release policy runs again.
 */
export const PostsLive = Posts.toLayer(
  Effect.gen(function* () {
    const publishing = yield* PublishingInternalApi.Client;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;

    const unavailable = () => Effect.fail(PostsUnavailable.make());
    return {
      hold: ({ boostId, workspaceId, postId, targetId }) =>
        Effect.gen(function* () {
          const post = yield* publishing.Outgoing.get(postId, { atLeast: [] }).pipe(
            Effect.catch(unavailable),
          );
          const found = promotableOf(post ?? { _tag: "Absent" }, workspaceId, targetId);
          if (found._tag === "Refused") return yield* NotPromotable.make({ reason: found.reason });
          const access = yield* socialAccounts.Access.get(found.socialAccountId, {
            atLeast: [],
          }).pipe(Effect.catch(unavailable));
          if (
            access === null ||
            access._tag !== "Connected" ||
            access.workspaceId !== workspaceId
          ) {
            return yield* NotPromotable.make({ reason: "notFound" });
          }
          if (access.platform !== "facebook" && access.platform !== "instagram") {
            return yield* NotPromotable.make({ reason: "platform" });
          }
          yield* publishing
            .TakeHold({ postId, holdId: boostId }, { commandId: `ads-hold:${boostId}` })
            .pipe(
              Effect.catchTags({
                PostNotFound: () => Effect.fail(NotPromotable.make({ reason: "notFound" })),
                RemovalUnderWay: () => Effect.fail(NotPromotable.make({ reason: "notPublished" })),
              }),
              // An edit of the post on its platform ends within minutes: the placement holds it on a later attempt.
              Effect.catchTag(
                ["EditUnderWay", "RpcClientError", "ConsistencyTimeout"],
                unavailable,
              ),
              // The id names the boost, whose post never changes: a reuse is a bug.
              Effect.catchTag("CommandIdReused", Effect.die),
            );

          return {
            platform: access.platform,
            platformPostId: found.platformPostId,
            socialAccountId: found.socialAccountId,
          };
        }),
      release: ({ boostId, postId }) =>
        publishing
          .ReleaseHold({ postId, holdId: boostId }, { commandId: `ads-release:${boostId}` })
          .pipe(Effect.asVoid, Effect.catch(unavailable)),
    };
  }),
);
