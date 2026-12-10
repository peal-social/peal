import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Delivery } from "peal-domain-shared/WebhookEvents";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type Payload, version } from "./Catalogue.ts";
import type { EventId } from "./Event.id.ts";

const writeJson = Schema.encodeUnknownEffect(Schema.toCodecJson(Delivery));

/** What a body is written from: the event as it was published. */
export interface Published {
  readonly eventId: EventId;
  readonly workspaceId: WorkspaceId;
  readonly workspaceExternalId?: string | null | undefined;
  readonly occurredAt: DateTime.Utc;
  readonly payload: Payload;
  readonly sample: boolean;
}

/**
 * The request body of an event, the same text on every attempt and every
 * resend: what the Standard Webhooks specification has a payload hold (its
 * `type`, its `data` with the workspace's id, the `timestamp` it happened
 * at), with its `id` (also the `webhook-id` header), the `version` of its
 * data and `workspaceExternalId` (the partner's own customer id when the
 * workspace belongs to a partner, otherwise null). A test event of a type
 * adds `sample: true`. The signature covers this text byte for byte. It is
 * written through the catalogue's `Delivery` schema, the one the public API
 * documents; a payload that schema cannot write is a defect.
 */
export const bodyOf = (event: Published): Effect.Effect<string> => {
  const fields = {
    type: event.payload.type,
    // The event's own workspace wins over any key of the payload.
    data: { ...event.payload.data, workspaceId: event.workspaceId },
    id: event.eventId,
    timestamp: event.occurredAt,
    version,
    workspaceExternalId: event.workspaceExternalId ?? null,
  };
  return writeJson(event.sample ? { ...fields, sample: true } : fields).pipe(
    Effect.map((body) => JSON.stringify(body)),
    Effect.orDie,
  );
};
