import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Payload, version } from "./Catalogue.ts";
import type { EventId } from "./Event.id.ts";

const PayloadJson = Schema.toCodecJson(Payload);
const Envelope = Schema.Struct({
  type: Schema.String,
  data: Schema.Record(Schema.String, Schema.Json),
});

// The payload as JSON, read back as the object it is: its type and its data.
const encode = (payload: Payload) =>
  Schema.encodeEffect(PayloadJson)(payload).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Envelope)),
  );

/** What a body is written from: the event as it was published. */
export interface Published {
  readonly eventId: EventId;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly payload: Payload;
  readonly sample: boolean;
}

/**
 * The request body of an event, the same text on every attempt and every
 * resend: what the Standard Webhooks specification has a payload hold (its
 * `type`, its `data` with the workspace's id, the `timestamp` it happened
 * at), with its `id` (also the `webhook-id` header), the `version` of its
 * data and `workspaceExternalId`, kept null until workspaces a partner owns
 * exist again. A test event of a type adds `sample: true`. The signature
 * covers this text byte for byte. A payload its catalogue cannot write is
 * a defect.
 */
export const bodyOf = (event: Published): Effect.Effect<string> =>
  encode(event.payload).pipe(
    Effect.map(({ type, data }) => {
      const fields = {
        type,
        data: { workspaceId: event.workspaceId, ...data },
        id: event.eventId,
        timestamp: DateTime.formatIso(event.occurredAt),
        version,
        workspaceExternalId: null,
      };
      return JSON.stringify(event.sample ? { ...fields, sample: true } : fields);
    }),
    Effect.orDie,
  );
