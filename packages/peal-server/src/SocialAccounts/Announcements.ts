import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { Announcements, type Fact } from "peal-domain-social-accounts/Announcements";
import { trackConnected, untrackDisconnected } from "../Analytics/Reactions.ts";
import { ReviewLocations } from "../Inbox/ReviewLocations.ts";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

/** The webhook event a fact tells, as the catalogue spells it. */
const typeOf = (fact: Fact): string => {
  switch (fact._tag) {
    case "Connected":
      return "social_account.connected";
    case "Disconnected":
      return "social_account.disconnected";
    case "Disabled":
      return "social_account.disabled";
    case "Enabled":
      return "social_account.enabled";
    case "ReconnectNeeded":
      return "social_account.reconnect_needed";
    case "Expiring":
      return "social_account.expiring";
  }
};

const dataOf = (fact: Fact): Record<string, unknown> => {
  const base = { socialAccountId: fact.socialAccountId, platform: fact.platform };
  switch (fact._tag) {
    case "Connected":
      return { ...base, reconnected: fact.reconnected };
    case "Expiring":
      return { ...base, expiresAt: fact.expiresAt };
    default:
      return base;
  }
};

/**
 * The social accounts model's `Announcements`, over the other models'
 * internal clients, each command under an id made from the fact's event:
 *
 * - every fact: the webhook event of its type (`webhook:<eventId>`);
 * - `ReconnectNeeded`, `Expiring`: the notice whoever may reconnect it
 *   reads (`social-accounts:<fact>:<eventId>`);
 * - `Connected`: analytics tracks the social account (`track:<id>`);
 * - `Disconnected`: analytics lets it go (`untrack:<id>`), and the inbox
 *   ends what it followed on it (`gone:<eventId>`).
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const inbox = yield* InboxInternalApi.Client;
    const reviewLocations = yield* Effect.serviceOption(ReviewLocations);
    const context = yield* Effect.context<
      | Publishing
      | Issuing
      | Domain.Api.ClientKey<"inbox-internal">
      | Domain.Api.ClientKey<"analytics-internal">
      | typeof AnalyticsInternalApi.Client.Identifier
    >();
    return Announcements.of({
      announce: (fact) =>
        Effect.gen(function* () {
          yield* publishEvent({
            eventId: fact.eventId,
            workspaceId: fact.workspaceId,
            occurredAt: fact.occurredAt,
            resourceId: fact.socialAccountId,
            socialAccountIds: [fact.socialAccountId],
            type: typeOf(fact),
            data: dataOf(fact),
          });
          switch (fact._tag) {
            case "ReconnectNeeded":
              return yield* issueNotice({
                noticeId: `social-accounts:reconnect:${fact.eventId}`,
                workspaceId: fact.workspaceId,
                kind: {
                  _tag: "SocialAccountReconnectRequired",
                  socialAccountId: fact.socialAccountId,
                },
              });
            case "Expiring":
              return yield* issueNotice({
                noticeId: `social-accounts:expiring:${fact.eventId}`,
                workspaceId: fact.workspaceId,
                kind: {
                  _tag: "SocialAccountReconnectSoon",
                  socialAccountId: fact.socialAccountId,
                  expiresAt: fact.expiresAt,
                },
              });
            case "Connected":
              if (
                Option.isSome(reviewLocations) &&
                (fact.platform === "googleBusiness" || fact.platform === "facebook")
              ) {
                yield* reviewLocations.value.follow(
                  fact.socialAccountId,
                  fact.workspaceId,
                  fact.occurredAt,
                );
              }
              return yield* trackConnected(fact);
            case "Disconnected":
              if (Option.isSome(reviewLocations)) {
                yield* reviewLocations.value.forget(fact.socialAccountId);
              }
              yield* untrackDisconnected(fact.socialAccountId, fact.cause);
              return yield* inbox
                .ForgetSocialAccount(
                  { socialAccountId: fact.socialAccountId },
                  { commandId: `gone:${fact.eventId}` },
                )
                .pipe(Effect.orDie, Effect.asVoid);
            default:
              return;
          }
        }).pipe(Effect.provide(context)),
    });
  }),
);
