import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Announcements } from "peal-domain-webhooks/Announcements";
import { type Issuing, issueNotice } from "../Notifications/Issue.ts";

/** The endpoint's host, when the model gave one. */
const hostOf = (host: string | null) => (host === null || host === "" ? {} : { host });

/**
 * The webhooks' `Announcements`, over the notifications' internal client:
 * an endpoint Peal turned off, and deliveries to one that failed for good,
 * each a notice the members who manage webhooks read
 * (`webhooks:<fact>:<eventId>`), naming the endpoint by its host when the
 * model still knows it.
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
              ? {
                  _tag: "WebhookEndpointDisabled",
                  endpointId: fact.endpointId,
                  ...hostOf(fact.host),
                  reason: fact.reason,
                }
              : {
                  _tag: "WebhookDeliveriesFailing",
                  endpointId: fact.endpointId,
                  ...hostOf(fact.host),
                },
        }).pipe(Effect.provide(context)),
    });
  }),
);
