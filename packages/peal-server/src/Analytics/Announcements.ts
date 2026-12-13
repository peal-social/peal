import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Announcements } from "peal-domain-analytics/Announcements";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

/**
 * The analytics model's `Announcements`, over the webhooks model's internal
 * client: emits `analytics.synced` whenever fresh post or social-account
 * snapshots are stored, filtered by `socialAccountId` for subscribed endpoints.
 */
export const AnalyticsAnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Publishing>();

    return Announcements.of({
      synced: (fact) =>
        publishEvent({
          eventId: fact.eventId,
          workspaceId: fact.workspaceId,
          occurredAt: fact.syncedAt,
          resourceId: fact.targetId ?? fact.socialAccountId,
          socialAccountIds: [fact.socialAccountId],
          type: "analytics.synced",
          data: {
            kind: fact.kind,
            socialAccountId: fact.socialAccountId,
            platform: fact.platform,
            targetId: fact.targetId,
            syncedAt: fact.syncedAt,
          },
        }).pipe(Effect.provide(context)),
    });
  }),
);
