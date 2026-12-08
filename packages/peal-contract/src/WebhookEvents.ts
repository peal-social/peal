import * as Schema from "effect/Schema";
import { Deliveries, type EventType } from "peal-domain-shared/WebhookEvents";
import { webhookEventTypes } from "./WebhooksGroup.ts";

// The body of every event Peal sends to a webhook endpoint, as component
// schemas of the document, and their union `WebhookEvent`. Each is the
// catalogue's `Delivery` schema for its type, the one the server writes
// every body through, so the document cannot drift from what is sent. No
// operation refers to them: the API adds them with `HttpApi.AdditionalSchemas`.

/** The name of an event type's schema: "post.unpublish_failed" gives "PostUnpublishFailedWebhookEvent". */
export const webhookEventSchemaName = (type: EventType): string =>
  `${type
    .split(/[._]/u)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("")}WebhookEvent`;

const descriptions: ReadonlyMap<string, string> = new Map([
  ...webhookEventTypes.map(({ type, description }) => [type, description] as const),
  [
    "webhook.test",
    "A test event. Peal sends it when a member tests an endpoint without choosing a type.",
  ],
]);

/** The documented body of every event type, named after its type, in the catalogue's order. */
export const WebhookEventSchemas = Deliveries.map((schema) =>
  schema.annotate({
    identifier: webhookEventSchemaName(schema.fields.type.literal),
    description: descriptions.get(schema.fields.type.literal) ?? schema.fields.type.literal,
  }),
);

/** Any event Peal sends to a webhook endpoint, named `WebhookEvent` in the document. */
export const WebhookEventSchema = Schema.Union(WebhookEventSchemas).annotate({
  identifier: "WebhookEvent",
  description: `An event Peal sends to a webhook endpoint. Its \`type\` tells which one it is, and which fields its \`data\` holds. Types and fields are added over time without a new \`version\`, so ignore a type or a field you do not know.`,
});
