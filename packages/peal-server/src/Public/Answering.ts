import * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { authorizeAds, manageAds, readAds, spendAds } from "peal-domain-ads/Permissions";
import { readMedia, uploadMedia } from "peal-domain-media/Grants";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import {
  approvePosts,
  createPosts,
  deletePosts,
  publishPosts,
  readPosts,
  schedulePosts,
  updatePosts,
} from "peal-domain-publishing/Permissions";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import type { Permission } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { connectSocialAccounts, readSocialAccounts } from "peal-domain-social-accounts/Permissions";

// A command of the public API answers what it changed, whole: the post it
// wrote or scheduled, the file it uploaded, the social account it renamed.
// The contract names the permission each command needs (`post:create`, and
// `post:schedule` to give a time) and no other; the answer is read through
// a view that asks for the read permission (`post:read`), so a key holding
// only what the contract asks for had its command applied, then got 403
// for the answer, and a script sent it again (production's first
// changelog posts, 2026-12-01). The answer is read here instead, by the
// same caller, as the same session authenticates them, with the read
// permission of what they just changed added: never for a caller who holds
// none of the group's command permissions, and only after their command
// was accepted (each handler reads its answer through these clients and
// nothing else).

/** What a member's actor reads an answer as: their own permissions, and the reads given, where they hold one of `holds`. */
export const widened =
  (holds: ReadonlyArray<Permission>, reads: ReadonlyArray<Permission>) =>
  (actor: Actor): Actor =>
    actor._tag === "Member" && holds.some((permission) => actor.permissions.includes(permission))
      ? { ...actor, permissions: [...new Set([...actor.permissions, ...reads])] }
      : actor;

/** The session an answer is read under: the server's own, then the actor {@link widened}. */
const answeringSession = (holds: ReadonlyArray<Permission>, reads: ReadonlyArray<Permission>) =>
  Layer.effect(
    Session,
    Effect.map(
      Effect.service(Session),
      (session): Session["Service"] =>
        (effect, options) =>
          session(
            Effect.gen(function* () {
              const actor = yield* CurrentActor;
              return yield* Effect.provideService(
                effect,
                CurrentActor,
                widened(holds, reads)(actor),
              );
            }),
            options,
          ),
    ),
  );

/** Publishing, as a post command's answer is read: `post:read`, for a caller who may change posts. */
export class PostAnswers extends Context.Service<
  PostAnswers,
  Domain.Api.ClientOf<typeof PublishingApi>
>()("Peal/Public/PostAnswers") {}

/** Media, as an upload's answer is read: `media:read`, for a caller who may upload. */
export class MediaAnswers extends Context.Service<
  MediaAnswers,
  Domain.Api.ClientOf<typeof MediaApi>
>()("Peal/Public/MediaAnswers") {}

/**
 * The social accounts, as a command's answer is read, or a lookup's
 * account: `social-accounts:read`, for a caller who may connect accounts or
 * write posts.
 */
export class SocialAccountAnswers extends Context.Service<
  SocialAccountAnswers,
  Domain.Api.ClientOf<typeof SocialAccountsApi>
>()("Peal/Public/SocialAccountAnswers") {}

/** Ads, as a command's answer or dry-run check is read: `ads:read`, for a caller who may manage, spend or authorize ads. */
export class AdsAnswers extends Context.Service<AdsAnswers, Domain.Api.ClientOf<typeof AdsApi>>()(
  "Peal/Public/AdsAnswers",
) {}

/**
 * Each answering client over its model's host, served in process by that
 * host with the answering session in place of its own. A host is the same
 * Layer value the server built: in one build it is built once.
 */
export const postAnswers = <P, E, R>(publishing: Layer.Layer<P, E, R>) =>
  Layer.effect(PostAnswers, PublishingApi.client).pipe(
    Layer.provide(Domain.protocolInProcess(PublishingApi)),
    Layer.provide(
      Layer.merge(
        publishing,
        answeringSession(
          [createPosts, schedulePosts, updatePosts, deletePosts, publishPosts, approvePosts],
          [readPosts],
        ).pipe(Layer.provide(publishing)),
      ),
    ),
  );

export const mediaAnswers = <P, E, R>(media: Layer.Layer<P, E, R>) =>
  Layer.effect(MediaAnswers, MediaApi.client).pipe(
    Layer.provide(Domain.protocolInProcess(MediaApi)),
    Layer.provide(
      Layer.merge(media, answeringSession([uploadMedia], [readMedia]).pipe(Layer.provide(media))),
    ),
  );

export const socialAccountAnswers = <P, E, R>(socialAccounts: Layer.Layer<P, E, R>) =>
  Layer.effect(SocialAccountAnswers, SocialAccountsApi.client).pipe(
    Layer.provide(Domain.protocolInProcess(SocialAccountsApi)),
    Layer.provide(
      Layer.merge(
        socialAccounts,
        answeringSession(
          [connectSocialAccounts, createPosts, readPosts, updatePosts],
          [readSocialAccounts],
        ).pipe(Layer.provide(socialAccounts)),
      ),
    ),
  );

export const adsAnswers = <P, E, R>(ads: Layer.Layer<P, E, R>) =>
  Layer.effect(AdsAnswers, AdsApi.client).pipe(
    Layer.provide(Domain.protocolInProcess(AdsApi)),
    Layer.provide(
      Layer.merge(
        ads,
        answeringSession([manageAds, spendAds, authorizeAds], [readAds]).pipe(Layer.provide(ads)),
      ),
    ),
  );
