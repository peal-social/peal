import { Announcements } from "peal-domain-webhooks/Announcements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";

/**
 * The webhooks' `Announcements`, over the notifications' internal client:
 * an endpoint Peal turned off, and deliveries to one that failed for good,
 * each a notice the members who manage webhooks read
 * (`webhooks:<fact>:<eventId>`).
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Issuing>();
    return Announcements.of({
      announce: (fact) =>
        issueNotice({
          noticeId: `webhooks:${fact._tag}:${fact.eventId}`,
          workspaceId: fact.workspaceId,
          kind:
            fact._tag === "Disabled"
              ? { _tag: "WebhookEndpointDisabled", endpointId: fact.endpointId, reason: fact.reason }
              : { _tag: "WebhookDeliveriesFailing", endpointId: fact.endpointId },
        }).pipe(Effect.provide(context)),
    });
  }),
);
