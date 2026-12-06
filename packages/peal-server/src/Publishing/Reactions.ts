import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { Audience } from "peal-domain-notifications/Notice/Audience";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { Notices } from "peal-domain-publishing/Post/Notices";
import type { Settlement } from "peal-domain-publishing/Post/Target";
import { Watching } from "peal-domain-publishing/Post/Watching";
import { type SettledRound, Webhooks } from "peal-domain-publishing/Post/Webhooks";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Told } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { trackLive } from "../Analytics/Reactions.ts";
import { AutomationsEventBridge, factsFromAnnouncement } from "../Automations/EventBridge.ts";
import { emitProductEvents, eventForSettledRound } from "../ProductAnalytics/DomainEvents.ts";

/**
 * Publishing's ports to the models that hear of a post's rounds, over
 * their in-process internal clients, each command under an id derived
 * from publishing's event or target, so a policy that runs twice acts
 * once: `webhook:<eventId>` (webhooks), the notice id (notifications),
 * `follow:<targetId>` (inbox), `track:<targetId>` (analytics).
 */

/** The platform of a social account, as its model knows it now; none once it is forgotten. */
const platformOf = (socialAccountId: SocialAccountId) =>
  Effect.flatMap(SocialAccountsInternalApi.Client, (accounts) =>
    accounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
      Effect.orDie,
      Effect.map((access) =>
        access === null || access._tag === "Unknown" ? null : access.platform,
      ),
    ),
  );

const decodeTold = Schema.decodeUnknownEffect(Told);

/** The webhook event a settled round tells, as the catalogue spells it. */
const toldOf = (round: SettledRound, platform: string | null) => {
  const target = { socialAccountId: round.socialAccountId, platform, targetId: round.targetId };
  const onSocialAccount = {
    postId: round.postId,
    ...target,
    parts: round.parts,
    round: round.round,
  };
  const settlement: Settlement = round.settlement;
  switch (settlement._tag) {
    case "Published":
      return {
        type: "post.published",
        data: {
          ...onSocialAccount,
          permalink: settlement.permalink,
          publishedAt: settlement.publishedAt,
        },
      };
    case "Failed":
      return {
        type: "post.failed",
        data: { ...onSocialAccount, failedAt: round.occurredAt, reason: settlement.reason },
      };
    case "Unconfirmed":
      return {
        type: "post.unconfirmed",
        data: {
          ...onSocialAccount,
          attemptedAt: settlement.attemptedAt,
          reason: settlement.reason,
        },
      };
    case "Cancelled":
      return {
        type: "post.cancelled",
        data: {
          postId: round.postId,
          cancelledAt: round.occurredAt,
          scope: "target",
          targets: [target],
        },
      };
  }
};

/** `Webhooks` over the webhooks model's `PublishEvent`. */
export const WebhooksLive = Layer.effect(
  Webhooks,
  Effect.gen(function* () {
    const webhooks = yield* WebhooksInternalApi.Client;
    const context = yield* Effect.context<
      | Domain.Api.ClientKey<"webhooks-internal">
      | Domain.Api.ClientKey<"social-accounts-internal">
      | typeof SocialAccountsInternalApi.Client.Identifier
    >();
    return Webhooks.of({
      settled: (round) =>
        Effect.gen(function* () {
          const platform = yield* platformOf(round.socialAccountId);
          const payload = yield* decodeTold(toldOf(round, platform)).pipe(Effect.orDie);
          const eventId = EventId.make(round.eventId);
          yield* webhooks
            .PublishEvent(
              {
                eventId,
                workspaceId: round.workspaceId,
                occurredAt: round.occurredAt,
                resourceId: round.postId,
                socialAccountIds: [round.socialAccountId],
                payload,
              },
              { commandId: `webhook:${eventId}` },
            )
            .pipe(Effect.orDie);
          const productEvent = eventForSettledRound(round, platform);
          if (Option.isSome(productEvent)) {
            yield* emitProductEvents([productEvent.value]);
          }
          const bridge = yield* Effect.serviceOption(AutomationsEventBridge);
          if (Option.isSome(bridge)) {
            yield* bridge.value.dispatch({
              eventId,
              workspaceId: round.workspaceId,
              type: payload.type,
              occurredAt: round.occurredAt,
              resourceId: round.postId,
              facts: factsFromAnnouncement(
                payload.type,
                payload.data as unknown as Record<string, unknown>,
              ),
            });
          }
        }).pipe(Effect.provide(context)),
    });
  }),
);

/** `Notices` over the notifications model's `IssueNotice`: the post's author, and whoever may act. */
export const NoticesLive = Layer.effect(
  Notices,
  Effect.gen(function* () {
    const notifications = yield* NotificationsInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"notifications-internal">>();
    return Notices.of({
      failed: (round) => {
        const noticeId = NoticeId.make(round.noticeId);
        const audience: Audience = {
          author: round.authorId,
          followers: [],
          except: null,
          everyoneWhoMayAct: false,
        };
        return notifications
          .IssueNotice(
            {
              noticeId,
              workspaceId: round.workspaceId,
              kind: {
                _tag: "PostFailed",
                postId: round.postId,
                socialAccountId: round.socialAccountId,
                reason: round.reason,
              },
              audience,
            },
            { commandId: noticeId },
          )
          .pipe(Effect.orDie, Effect.asVoid, Effect.provide(context));
      },
    });
  }),
);

const isInboxPlatform = Schema.is(InboxPlatform);

/** `Watching` over the inbox's `FollowThread` and analytics' `TrackPost`. */
export const WatchingLive = Layer.effect(
  Watching,
  Effect.gen(function* () {
    const inbox = yield* InboxInternalApi.Client;
    const context = yield* Effect.context<
      | Domain.Api.ClientKey<"inbox-internal">
      | Domain.Api.ClientKey<"analytics-internal">
      | Domain.Api.ClientKey<"social-accounts-internal">
      | typeof SocialAccountsInternalApi.Client.Identifier
      | typeof AnalyticsInternalApi.Client.Identifier
    >();
    return Watching.of({
      follow: (live) =>
        Effect.gen(function* () {
          if (live.story) return;
          const platform = yield* platformOf(live.socialAccountId);
          if (platform === null || !isInboxPlatform(platform)) return;
          yield* inbox
            .FollowThread(
              {
                threadId: ThreadId.make(live.targetId),
                workspaceId: live.workspaceId,
                socialAccountId: live.socialAccountId,
                postId: live.postId,
                platformPostId: live.platformPostId,
                platform,
                publishedAt: live.publishedAt,
              },
              { commandId: `follow:${live.targetId}` },
            )
            .pipe(Effect.orDie);
        }).pipe(Effect.provide(context)),
      track: (live) =>
        Effect.gen(function* () {
          const platform = yield* platformOf(live.socialAccountId);
          yield* Option.match(Option.fromNullishOr(platform), {
            onNone: () => Effect.void,
            onSome: (name) => trackLive({ ...live, platform: name }),
          });
        }).pipe(Effect.provide(context)),
    });
  }),
);
