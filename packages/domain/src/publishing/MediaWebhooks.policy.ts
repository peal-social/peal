import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { retryPolicyDeliveryOrDie } from "../shared/PolicyRetry.ts";
import { MediaAsset } from "./MediaAsset.aggregate.ts";
import { MediaMarkedReady } from "./MediaAsset.command.ts";
import { PublishDispatcher } from "./PublishDispatcher.external.ts";

/** Emits `media.ready` Standard Webhooks when a media upload finishes and is marked ready. */
export class MediaWebhooks extends Domain.Policy("MediaWebhooks", {
  from: MediaAsset,
  on: [MediaMarkedReady],
}) {}

export const MediaWebhooksLive = MediaWebhooks.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ envelope, event }) {
      if (event.contentType === undefined) {
        yield* Effect.logWarning(
          "MediaWebhooks skipped: missing contentType on legacy MediaMarkedReady",
        ).pipe(
          Effect.annotateLogs({
            mediaId: event.mediaId,
            workspaceId: event.workspaceId,
          }),
        );
        return;
      }

      yield* retryPolicyDeliveryOrDie(
        "MediaWebhooks.emitWorkspaceEvent",
        {
          eventType: "media.ready",
          mediaId: event.mediaId,
          workspaceId: event.workspaceId,
        },
        dispatcher.emitWorkspaceEvent({
          event: {
            data: {
              contentType: event.contentType,
              mediaId: event.mediaId,
            },
            type: "media.ready",
          },
          eventIdentity: "ready",
          occurredAt: envelope.at,
          subjectId: event.mediaId,
          workspaceId: event.workspaceId,
        }),
      );
    });
  }),
);
