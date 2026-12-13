import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Announcements } from "peal-domain-media/Announcements";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

/**
 * The media model's `Announcements`, over the webhooks model's internal
 * client: `media.ready` and `media.failed`, each under `webhook:<eventId>`.
 * A file is about no social account, so every endpoint's filter passes it.
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Publishing>();

    return Announcements.of({
      announce: (fact) =>
        publishEvent({
          eventId: fact.eventId,
          workspaceId: fact.workspaceId,
          occurredAt: fact.occurredAt,
          resourceId: fact.assetId,
          socialAccountIds: null,
          ...(fact._tag === "Ready"
            ? {
                type: "media.ready",
                data: { mediaId: fact.assetId, contentType: fact.contentType },
              }
            : { type: "media.failed", data: { mediaId: fact.assetId, reason: fact.reason } }),
        }).pipe(Effect.provide(context)),
    });
  }),
);
