import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { NetworkUnavailable } from "peal-domain-ads/Placement/NetworkErrors";
import { InternalApi as PublishingInternalApi } from "peal-domain-publishing/InternalApi.api";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { type Promoted, PromotedPosts } from "./Placings.ts";
import { promotableOf } from "./PostsLive.ts";

const unavailable = () =>
  Effect.fail(NetworkUnavailable.make({ code: "postsUnavailable", retryAfterMillis: null }));

/**
 * The post a boost's ad shows, over publishing's `Outgoing` view (the
 * target's id at its platform, as `promotableOf` judges it), the social
 * accounts' `Access` view (the platform) and the account's token set in
 * the vault, of which only the account's id at the platform is read (a
 * Page's id, an Instagram professional account's). Null when the post is
 * no longer promotable or its account no longer connected: the ad is
 * refused, nothing sent.
 */
export const PromotedPostsLive = Layer.effect(
  PromotedPosts,
  Effect.gen(function* () {
    const publishing = yield* PublishingInternalApi.Client;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const vault = yield* TokenVault;

    return PromotedPosts.of({
      of: (order) =>
        Effect.gen(function* () {
          const post = yield* publishing.Outgoing.get(order.postId, { atLeast: [] }).pipe(
            Effect.catch(unavailable),
          );
          const found = promotableOf(post ?? { _tag: "Absent" }, order.workspaceId, order.targetId);
          if (found._tag === "Refused") return null;
          const access = yield* socialAccounts.Access.get(found.socialAccountId, {
            atLeast: [],
          }).pipe(Effect.catch(unavailable));
          if (
            access === null ||
            access._tag !== "Connected" ||
            access.workspaceId !== order.workspaceId
          )
            return null;
          if (access.platform !== "facebook" && access.platform !== "instagram") return null;
          const set = yield* vault.current(found.socialAccountId);

          const platformAccountId = Option.getOrUndefined(set)?.secret.account?.id;
          if (platformAccountId === undefined) return null;
          const promoted: Promoted = {
            platform: access.platform,
            platformPostId: found.platformPostId,
            platformAccountId,
          };
          return promoted;
        }),
    });
  }),
);
