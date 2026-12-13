import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { Announcements, type Fact } from "peal-domain-social-accounts/Announcements";
import { trackConnected, untrackDisconnected } from "../Analytics/Reactions.ts";
import { ReviewLocations } from "../Inbox/ReviewLocations.ts";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

const webhookTypeByTag: Readonly<Record<Fact["_tag"], string>> = {
  Connected: "social_account.connected",
  Disconnected: "social_account.disconnected",
  Disabled: "social_account.disabled",
  Enabled: "social_account.enabled",
  ReconnectNeeded: "social_account.reconnect_needed",
  Expiring: "social_account.expiring",
};

/** The webhook event a fact tells, as the catalogue spells it. */
const typeOf = (fact: Fact): string => webhookTypeByTag[fact._tag];

const dataOf = (fact: Fact) => {
  const base = { socialAccountId: fact.socialAccountId, platform: fact.platform };
  return Match.value(fact).pipe(
    Match.tags({
      Connected: ({ reconnected }) => ({ ...base, reconnected }),
      Expiring: ({ expiresAt }) => ({ ...base, expiresAt }),
    }),
    Match.orElse(() => base),
  );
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
          return yield* Match.valueTags(fact, {
            ReconnectNeeded: (f) =>
              issueNotice({
                noticeId: `social-accounts:reconnect:${f.eventId}`,
                workspaceId: f.workspaceId,
                kind: {
                  _tag: "SocialAccountReconnectRequired",
                  socialAccountId: f.socialAccountId,
                },
              }),
            Expiring: (f) =>
              issueNotice({
                noticeId: `social-accounts:expiring:${f.eventId}`,
                workspaceId: f.workspaceId,
                kind: {
                  _tag: "SocialAccountReconnectSoon",
                  socialAccountId: f.socialAccountId,
                  expiresAt: f.expiresAt,
                },
              }),
            Connected: (f) => {
              const follow =
                Option.isSome(reviewLocations) &&
                (f.platform === "googleBusiness" || f.platform === "facebook")
                  ? reviewLocations.value.follow(f.socialAccountId, f.workspaceId, f.occurredAt)
                  : Effect.void;
              return follow.pipe(Effect.andThen(trackConnected(f)));
            },
            Disconnected: (f) => {
              const forget = Option.isSome(reviewLocations)
                ? reviewLocations.value.forget(f.socialAccountId)
                : Effect.void;
              return forget.pipe(
                Effect.andThen(untrackDisconnected(f.socialAccountId, f.cause)),
                Effect.andThen(
                  inbox
                    .ForgetSocialAccount(
                      { socialAccountId: f.socialAccountId },
                      { commandId: `gone:${f.eventId}` },
                    )
                    .pipe(Effect.orDie, Effect.asVoid),
                ),
              );
            },
            Disabled: () => Effect.void,
            Enabled: () => Effect.void,
          });
        }).pipe(Effect.provide(context)),
    });
  }),
);
