import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PartnerNotFound } from "./partner-not-found.ts";
import { TooManyWebhookEndpoints } from "./too-many-webhook-endpoints.ts";
import { TooManyWebhookSends } from "./too-many-webhook-sends.ts";
import { WebhookDeliveryNotFound } from "./webhook-delivery-not-found.ts";
import { WebhookEndpointDisabled } from "./webhook-endpoint-disabled.ts";
import { WebhookEndpointNotFound } from "./webhook-endpoint-not-found.ts";
import {
  SubscribableWebhookEventTypeSchema,
  WebhookEventTypeSchema,
} from "./webhook-events.ts";
import { WebhookFilterRefused } from "./webhook-filter-refused.ts";
import { WebhookHeaderValuesRequired } from "./webhook-header-values-required.ts";
import { WebhookHeadersRefused } from "./webhook-headers-refused.ts";
import { WebhookUrlRefused } from "./webhook-url-refused.ts";
import { WebhooksNotConfigured } from "./webhooks-not-configured.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** How many webhook endpoints a workspace may have, whatever its plan. */
export const maxWebhookEndpoints = 10;

/**
 * How many test events and deliveries sent again a workspace's members
 * may start in an hour.
 */
export const webhookManualSendsPerHour = 30;

/** The longest a webhook endpoint's address may be. */
export const maxWebhookUrlLength = 2048;

/** The longest a webhook endpoint's description may be. */
export const maxWebhookDescriptionLength = 200;

/** How many attempts a delivery gets, over about a day. */
export const maxWebhookAttempts = 8;

/** How many hours a rotated secret still signs beside the new one. */
export const webhookSecretOverlapHours = 24;

/** How many days of failed attempts turn an endpoint off. */
export const webhookFailingDays = 5;

/** How many days a delivery stays in its endpoint's log. */
export const webhookDeliveryRetentionDays = 30;

/** How many channels an endpoint may listen to. */
export const maxWebhookFilterChannels = 50;

/** How many workspaces a partner endpoint may listen to. */
export const maxWebhookFilterWorkspaces = 200;

/**
 * How many deliveries a workspace's members may send again by the many in
 * an hour, apart from the test events and single sends of
 * `webhookManualSendsPerHour`.
 */
export const webhookBulkRedeliveriesPerHour = 1000;

/** How many deliveries one call sends again at most. */
export const maxWebhookBulkRedelivery = 100;

/** How many headers of its own an endpoint's deliveries carry at most. */
export const maxWebhookHeaders = 5;

/** The longest a header's name may be. */
export const maxWebhookHeaderNameLength = 64;

/** The longest a header's value may be. */
export const maxWebhookHeaderValueLength = 1024;

/**
 * The header names an endpoint may not set, compared without case, beside
 * any that starts with one of `refusedWebhookHeaderPrefixes`: those Peal
 * sets, and those that change how the message is delivered or framed, or
 * how its answer is encoded.
 */
export const refusedWebhookHeaderNames: readonly string[] = [
  "accept-encoding",
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "expect",
  "host",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
];

export const WebhookDisabledReasonSchema = Schema.Literals([
  "manual",
  "failing",
  "gone",
]).annotate({
  description: `Why an endpoint is off. \`manual\`: a member turned it off; \`failing\`: every attempt failed for ${String(webhookFailingDays)} days; \`gone\`: the receiver answered 410 Gone.`,
  identifier: "WebhookDisabledReason",
});

export type WebhookDisabledReason = typeof WebhookDisabledReasonSchema.Type;

export const WebhookEndpointScopeSchema = Schema.Literals([
  "workspace",
  "partner",
]).annotate({
  description:
    "What an endpoint hears, chosen when it is created. `workspace`: the events of its own workspace; `partner`: in a partner account's home workspace, those of every workspace the partner owns too.",
  identifier: "WebhookEndpointScope",
});

export type WebhookEndpointScope = typeof WebhookEndpointScopeSchema.Type;

export const WebhookEndpointSchema = Schema.Struct({
  channelIds: Schema.Array(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The ids of the channels it hears about, as saved. Empty for every channel. An event about no channel (a file, a boost) reaches it whatever it lists.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the endpoint was created, in UTC (ISO 8601).",
  }),
  description: Schema.String.annotateKey({
    description: "What the endpoint is for. Empty when none was given.",
  }),
  disabledAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the endpoint was turned off, in UTC (ISO 8601). Null while it is on.",
  }),
  disabledReason: Schema.NullOr(WebhookDisabledReasonSchema).annotateKey({
    description: "Why the endpoint was turned off. Null while it is on.",
  }),
  enabled: Schema.Boolean.annotateKey({
    description:
      "Whether the endpoint is on. Off, it is sent nothing, and events that happen meanwhile are not kept for it.",
  }),
  eventTypes: Schema.Array(SubscribableWebhookEventTypeSchema).annotateKey({
    description: "The events the endpoint subscribes to.",
  }),
  failingSince: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "Since when every attempt has failed, in UTC (ISO 8601). Null once one succeeded.",
  }),
  headerNames: Schema.Array(Schema.String).annotateKey({
    description:
      "The names of the headers its deliveries carry beside Peal's own. Their values are never shown: send them again to change them.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The endpoint's id.",
  }),
  previousSecretExpiresAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "Until when the secret before the last rotation still signs deliveries beside the current one, in UTC (ISO 8601). Null when only the current one does.",
  }),
  scope: WebhookEndpointScopeSchema.annotateKey({
    description: "What the endpoint hears.",
  }),
  updatedAt: InstantSchema.annotateKey({
    description: "When the endpoint was last changed, in UTC (ISO 8601).",
  }),
  url: Schema.String.annotate({ format: "uri" }).annotateKey({
    description: "The HTTPS address Peal sends the events to.",
  }),
  workspaceIds: Schema.Array(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The ids of the workspaces a `partner` endpoint hears, as saved. Empty for every one it hears, and always empty on an endpoint of the `workspace` scope.",
  }),
}).annotate({
  description:
    "Where a workspace is told what happens in it. It never shows its signing secret, which is shown once, when it is created or rotated.",
  identifier: "WebhookEndpoint",
});

export type WebhookEndpoint = typeof WebhookEndpointSchema.Type;

const UrlSchema = Schema.String.check(
  Schema.isBetweenLength(1, maxWebhookUrlLength)
);

const DescriptionSchema = Schema.String.check(
  Schema.isMaxLength(maxWebhookDescriptionLength)
);

const EventTypesSchema = Schema.NonEmptyArray(
  SubscribableWebhookEventTypeSchema
);

// Ids are checked for their shape only: one that names nothing matches
// nothing.
const ChannelFilterSchema = Schema.Array(
  Schema.String.check(Schema.isUUID(7), Schema.isLowercased())
).check(Schema.isMaxLength(maxWebhookFilterChannels));

const WorkspaceFilterSchema = Schema.Array(
  Schema.String.check(Schema.isUUID(), Schema.isLowercased())
).check(Schema.isMaxLength(maxWebhookFilterWorkspaces));

/**
 * The prefixes of the header names an endpoint may not set: `webhook-`,
 * the Standard Webhooks specification's, and `content-`, the fields that
 * describe the body Peal sends.
 */
export const refusedWebhookHeaderPrefixes: readonly string[] = [
  "content-",
  "webhook-",
];

// An HTTP token (RFC 9110, section 5.1), not one Peal sets.
const HeaderNameSchema = Schema.String.check(
  Schema.isBetweenLength(1, maxWebhookHeaderNameLength),
  Schema.isPattern(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u, {
    expected:
      "a header name: letters, digits and ! # $ % & ' * + - . ^ _ ` | ~",
  }),
  Schema.makeFilter((name) => {
    const lowered = name.toLowerCase();

    return (
      (!refusedWebhookHeaderPrefixes.some((prefix) =>
        lowered.startsWith(prefix)
      ) &&
        !refusedWebhookHeaderNames.includes(lowered)) ||
      "Peal sets this header, or none may set it"
    );
  })
);

// Visible ASCII, spaces inside it but at neither end, on one line.
const HeaderValueSchema = Schema.String.check(
  Schema.isBetweenLength(1, maxWebhookHeaderValueLength),
  Schema.isPattern(/^[\u0021-\u007E](?:[\u0020-\u007E]*[\u0021-\u007E])?$/u, {
    expected:
      "a header value of visible ASCII on one line, spaces inside it but at neither end",
  })
);

const headerName = HeaderNameSchema.annotateKey({
  description: `The header's name: an HTTP token of ${String(maxWebhookHeaderNameLength)} characters at most, neither one Peal sets nor one that changes how the request is delivered.`,
});

const headerValue = `The header's value: visible ASCII on one line, ${String(maxWebhookHeaderValueLength)} characters at most, spaces inside it but at neither end. Write-only: sent with each delivery, never shown again.`;

export const WebhookHeaderSchema = Schema.Struct({
  name: headerName,
  value: HeaderValueSchema.annotateKey({ description: headerValue }),
}).annotate({
  description:
    "A header every delivery to the endpoint carries, as a gateway in front of the receiver may ask.",
  identifier: "WebhookHeader",
});

export type WebhookHeader = typeof WebhookHeaderSchema.Type;

// Each name once, whatever its case.
const namedOnce = Schema.makeFilter(
  (headers: readonly { readonly name: string }[]) =>
    new Set(headers.map(({ name }) => name.toLowerCase())).size ===
      headers.length || "Each header is named once, whatever its case"
);

const HeadersSchema = Schema.Array(WebhookHeaderSchema).check(
  Schema.isMaxLength(maxWebhookHeaders),
  namedOnce
);

export const WebhookHeaderChangeSchema = Schema.Struct({
  name: headerName,
  value: Schema.optionalKey(HeaderValueSchema).annotateKey({
    description: `${headerValue} Left out, the header keeps the value the endpoint has under that name, whatever its case.`,
  }),
}).annotate({
  description:
    "A header in a change of an endpoint's list. Without `value`, it keeps the value the endpoint has under that name.",
  identifier: "WebhookHeaderChange",
});

export type WebhookHeaderChange = typeof WebhookHeaderChangeSchema.Type;

const HeaderChangesSchema = Schema.Array(WebhookHeaderChangeSchema).check(
  Schema.isMaxLength(maxWebhookHeaders),
  namedOnce
);

const urlDescription = `The HTTPS address Peal sends the events to, ${String(maxWebhookUrlLength)} characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it.`;

const descriptionDescription = `What the endpoint is for, ${String(maxWebhookDescriptionLength)} characters at most.`;

export const NewWebhookEndpointSchema = Schema.Struct({
  channelIds: Schema.optionalKey(ChannelFilterSchema).annotateKey({
    description: `The ids of the channels the endpoint hears about, ${String(maxWebhookFilterChannels)} at most. Every channel when left out or empty. An event about no channel (a file, a boost) reaches it whatever it lists.`,
  }),
  description: Schema.optionalKey(DescriptionSchema).annotateKey({
    description: `${descriptionDescription} Empty when left out.`,
  }),
  enabled: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Whether the endpoint is on. On when left out.",
  }),
  eventTypes: EventTypesSchema.annotateKey({
    description: "The events the endpoint subscribes to: one at least.",
  }),
  headers: Schema.optionalKey(HeadersSchema).annotateKey({
    description: `Headers every delivery carries beside Peal's own, ${String(maxWebhookHeaders)} at most, each name once whatever its case. None when left out.`,
  }),
  scope: Schema.optionalKey(WebhookEndpointScopeSchema).annotateKey({
    description:
      "What the endpoint hears. `workspace` when left out; `partner` only in a partner account's home workspace.",
  }),
  url: UrlSchema.annotateKey({ description: urlDescription }),
  workspaceIds: Schema.optionalKey(WorkspaceFilterSchema).annotateKey({
    description: `The ids of the workspaces a \`partner\` endpoint hears, ${String(maxWebhookFilterWorkspaces)} at most, its home workspace only if listed. Every one when left out or empty. Refused on any other scope.`,
  }),
})
  // Before the check, which would otherwise keep the description from the
  // document.
  .annotate({
    description:
      "A new webhook endpoint: where Peal sends events, and which ones.",
  })
  .check(
    Schema.makeFilter(
      (endpoint) =>
        endpoint.scope === "partner" ||
        (endpoint.workspaceIds ?? []).length === 0 || {
          issue: "Only an endpoint of the `partner` scope takes workspaceIds",
          path: ["workspaceIds"],
        }
    )
  )
  .annotate({ identifier: "NewWebhookEndpoint" });

export type NewWebhookEndpoint = typeof NewWebhookEndpointSchema.Type;

export const WebhookEndpointChangeSchema = Schema.Struct({
  channelIds: Schema.optionalKey(ChannelFilterSchema).annotateKey({
    description: `The ids of the channels the endpoint hears about, ${String(maxWebhookFilterChannels)} at most. Empty for every channel again.`,
  }),
  description: Schema.optionalKey(DescriptionSchema).annotateKey({
    description: descriptionDescription,
  }),
  enabled: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether the endpoint is on. Turned off, it is sent nothing and its pending deliveries fail; turned back on, it forgets the failures that turned it off.",
  }),
  eventTypes: Schema.optionalKey(EventTypesSchema).annotateKey({
    description: "The events the endpoint subscribes to: one at least.",
  }),
  headers: Schema.optionalKey(HeaderChangesSchema).annotateKey({
    description: `The whole list of headers, ${String(maxWebhookHeaders)} at most, in place of those the endpoint had: \`[]\` removes them, and leaving it out keeps them.`,
  }),
  url: Schema.optionalKey(UrlSchema).annotateKey({
    description: `${urlDescription} On another origin, on an endpoint with headers, \`headers\` must come with it, each with its \`value\`, or \`[]\`.`,
  }),
  workspaceIds: Schema.optionalKey(WorkspaceFilterSchema).annotateKey({
    description: `The ids of the workspaces the endpoint hears, ${String(maxWebhookFilterWorkspaces)} at most. Empty for every one again. Only for an endpoint of the \`partner\` scope (422 \`WebhookFilterRefused\` on any other).`,
  }),
}).annotate({
  description:
    "What to change of a webhook endpoint: what is left out stays as it is, and an empty filter hears everything again.",
  identifier: "WebhookEndpointChange",
});

export type WebhookEndpointChange = typeof WebhookEndpointChangeSchema.Type;

export const WebhookEndpointSecretSchema = Schema.Struct({
  endpoint: WebhookEndpointSchema.annotateKey({
    description: "The endpoint.",
  }),
  secret: Schema.String.annotateKey({
    description:
      "The signing secret (`whsec_…`), shown this once: verify each delivery's `webhook-signature` with it.",
  }),
}).annotate({
  description:
    "A webhook endpoint with its signing secret, answered once, when the endpoint is created or its secret rotated.",
  identifier: "WebhookEndpointSecret",
});

export type WebhookEndpointSecret = typeof WebhookEndpointSecretSchema.Type;

export const WebhookDeliveryStatusSchema = Schema.Literals([
  "pending",
  "succeeded",
  "failed",
]).annotate({
  description:
    "Where a delivery is. `pending`: still being attempted; `succeeded`: the receiver took it; `failed`: given up.",
  identifier: "WebhookDeliveryStatus",
});

export type WebhookDeliveryStatus = typeof WebhookDeliveryStatusSchema.Type;

export const WebhookDeliveryFailureSchema = Schema.Literals([
  "exhausted",
  "gone",
  "endpointDisabled",
  "notConfigured",
]).annotate({
  description: `Why a delivery failed for good. \`exhausted\`: all ${String(maxWebhookAttempts)} attempts failed; \`gone\`: the receiver answered 410 Gone; \`endpointDisabled\`: its endpoint was turned off before it got through; \`notConfigured\`: the server can no longer read the endpoint's secret.`,
  identifier: "WebhookDeliveryFailure",
});

export type WebhookDeliveryFailure = typeof WebhookDeliveryFailureSchema.Type;

export const WebhookAttemptErrorSchema = Schema.Literals([
  "timeout",
  "connection",
  "refused",
]).annotate({
  description:
    "Why an attempt got no answer. `timeout`: none came in time; `connection`: the connection could not be made, or broke; `refused`: Peal did not send it, as the address is no longer HTTPS on a public host.",
  identifier: "WebhookAttemptError",
});

export type WebhookAttemptError = typeof WebhookAttemptErrorSchema.Type;

export const WebhookDeliverySchema = Schema.Struct({
  attempts: Schema.Int.annotateKey({
    description: `How many attempts were made so far, out of ${String(maxWebhookAttempts)}.`,
  }),
  completedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the delivery succeeded or failed for good, in UTC (ISO 8601). Null while it is pending.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the delivery was created, in UTC (ISO 8601).",
  }),
  durationMs: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "How long the last attempt took, in milliseconds. Null before the first attempt.",
  }),
  endpointId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the endpoint the delivery goes to.",
  }),
  error: Schema.NullOr(WebhookAttemptErrorSchema).annotateKey({
    description:
      "Why the last attempt got no answer, when it got none. Null otherwise.",
  }),
  eventId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The event's id, which the receiver gets as `webhook-id`.",
  }),
  eventType: WebhookEventTypeSchema.annotateKey({
    description: "The event's type.",
  }),
  failureReason: Schema.NullOr(WebhookDeliveryFailureSchema).annotateKey({
    description:
      "Why the delivery failed for good, once it has. Null otherwise.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The delivery's id.",
  }),
  lastAttemptAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the last attempt was made, in UTC (ISO 8601). Null before the first.",
  }),
  nextAttemptAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the next attempt is made, in UTC (ISO 8601), while one is left. Null otherwise.",
  }),
  redeliveryOf: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the delivery this one sends again. Null for an event's first delivery.",
  }),
  responseExcerpt: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The start of what the receiver answered the last attempt with, when that was not a success: one line, 256 characters at most. Null otherwise.",
  }),
  responseStatus: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The HTTP status the receiver answered the last attempt with. Null before the first attempt, and when the last one got no answer.",
  }),
  status: WebhookDeliveryStatusSchema.annotateKey({
    description: "Where the delivery is.",
  }),
  workspaceExternalId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "For a partner endpoint, the partner's own id for the workspace the event happened in. Null when the partner gave none, and for any other workspace.",
  }),
  workspaceId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the workspace the event happened in: for a partner endpoint, one of the partner's workspaces.",
  }),
}).annotate({
  description:
    "One event on its way to an endpoint, as the endpoint's log keeps it.",
  identifier: "WebhookDelivery",
});

export type WebhookDelivery = typeof WebhookDeliverySchema.Type;

export const WebhookDeliveryPageSchema = Schema.Struct({
  items: Schema.Array(WebhookDeliverySchema).annotateKey({
    description: "The page's deliveries, newest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Pass it as `cursor` for the next page. Null on the last page.",
  }),
}).annotate({
  description: "A page of webhook deliveries, newest first.",
  identifier: "WebhookDeliveryPage",
});

export type WebhookDeliveryPage = typeof WebhookDeliveryPageSchema.Type;

export const WebhookRedeliverySkipSchema = Schema.Literals([
  "alreadySent",
  "endpointDisabled",
  "notFound",
]).annotate({
  description:
    "Why a delivery asked for was not sent again. `alreadySent`: its event was sent again already, and that delivery is pending or went through, so calling again sends nothing twice; `endpointDisabled`: its endpoint is off; `notFound`: it is not one of the workspace's.",
  identifier: "WebhookRedeliverySkip",
});

export type WebhookRedeliverySkip = typeof WebhookRedeliverySkipSchema.Type;

export const WebhookBulkRedeliverySchema = Schema.Struct({
  redelivered: Schema.Array(WebhookDeliverySchema).annotateKey({
    description:
      "The new deliveries, still pending: one per delivery sent again.",
  }),
  remaining: Schema.Int.annotateKey({
    description:
      "How many more failed deliveries the selection holds: call again for them. 0 for a call by ids.",
  }),
  skipped: Schema.Array(
    Schema.Struct({
      deliveryId: Schema.String.annotate({ format: "uuid" }).annotateKey({
        description: "The id of the delivery that was not sent again.",
      }),
      reason: WebhookRedeliverySkipSchema.annotateKey({
        description: "Why it was not sent again.",
      }),
    }).annotate({
      description: "A delivery a call did not send again, and why.",
      identifier: "WebhookRedeliverySkipped",
    })
  ).annotateKey({
    description: "The deliveries asked for that were not sent again.",
  }),
}).annotate({
  description: "What a call to send many deliveries again did.",
  identifier: "WebhookBulkRedelivery",
});

export type WebhookBulkRedelivery = typeof WebhookBulkRedeliverySchema.Type;

export const WebhookRedeliveryRequestSchema = Schema.Union([
  Schema.Struct({
    deliveryIds: Schema.NonEmptyArray(
      Schema.String.annotate({ format: "uuid" })
    )
      .check(Schema.isMaxLength(maxWebhookBulkRedelivery))
      .annotateKey({
        description: `The ids of the deliveries to send again, from 1 to ${String(maxWebhookBulkRedelivery)}.`,
      }),
  }).annotate({
    description: "The deliveries to send again, by id.",
    identifier: "WebhookRedeliveryByIds",
  }),
  Schema.Struct({
    endpointId: Schema.String.annotate({ format: "uuid" }).annotateKey({
      description: "The id of the endpoint whose failed deliveries to send.",
    }),
    eventType: Schema.optionalKey(
      SubscribableWebhookEventTypeSchema
    ).annotateKey({
      description: "Only the deliveries of this event type. Any when left out.",
    }),
    since: Schema.optionalKey(InstantSchema).annotateKey({
      description:
        "Only the deliveries made at or after this instant, in UTC (ISO 8601).",
    }),
    until: Schema.optionalKey(InstantSchema).annotateKey({
      description:
        "Only the deliveries made before this instant, in UTC (ISO 8601).",
    }),
  }).annotate({
    description:
      "An endpoint's failed deliveries to send again, made in a time range, of a type.",
    identifier: "WebhookRedeliveryOfFailed",
  }),
]).annotate({
  description:
    "Which deliveries to send again: these (`deliveryIds`), or an endpoint's failed deliveries made in a time range, of a type.",
  identifier: "WebhookRedeliveryRequest",
});

export type WebhookRedeliveryRequest =
  typeof WebhookRedeliveryRequestSchema.Type;

/** How many deliveries a page holds, unless `limit` says otherwise. */
export const defaultWebhookDeliveryPageSize = 30;

/** The most deliveries a page holds. */
export const maxWebhookDeliveryPageSize = 100;

const endpoint = {
  endpointId: Schema.String.annotate({
    description: "The endpoint's id, as `webhooks.list` answers it.",
    format: "uuid",
  }),
};

const pageQuery = {
  cursor: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The `nextCursor` of the page before, for the next page. The first page when left out.",
    })
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({
        maximum: maxWebhookDeliveryPageSize,
        minimum: 1,
      })
    ).annotate({
      description: `How many deliveries to answer, from 1 to ${String(maxWebhookDeliveryPageSize)}. ${String(defaultWebhookDeliveryPageSize)} when left out.`,
    })
  ),
};

const logQuery = {
  ...pageQuery,
  eventType: Schema.optionalKey(WebhookEventTypeSchema).annotateKey({
    description: "Only the deliveries of this event type.",
  }),
  status: Schema.optionalKey(WebhookDeliveryStatusSchema).annotateKey({
    description: "Only the deliveries in this status.",
  }),
};

/**
 * A workspace's webhook endpoints: Peal sends each the events it subscribes
 * to, signed as the Standard Webhooks specification says, and keeps a log
 * of its deliveries.
 */
export class WebhooksApi extends HttpApiGroup.make("webhooks")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(WebhookEndpointSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's webhook endpoints, oldest first. Needs webhook:read.",
        summary: "List webhook endpoints",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        TooManyWebhookEndpoints,
        WebhookUrlRefused,
        WebhooksNotConfigured,
        PartnerNotFound,
        WebhookFilterRefused,
      ],
      headers: workspaceHeaders,

      payload: NewWebhookEndpointSchema,
      success: WebhookEndpointSecretSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Adds a webhook endpoint to the workspace, and answers with its signing secret, which is not shown again. Its address must be HTTPS on the default port, on a public host, without credentials; Peal follows no redirect from it. A workspace has ${maxWebhookEndpoints} endpoints at most, whatever its plan. With \`scope\` \`partner\`, in the home workspace of a partner account, the endpoint also hears what happens in every workspace the partner owns, each event naming its workspace and carrying the partner's own id for it (\`workspaceExternalId\`); any other workspace answers 404 \`PartnerNotFound\`. \`channelIds\` (${maxWebhookFilterChannels} at most) narrows it to the events about those channels: an event of one channel when it is listed, an event of a whole post when one of its channels is, and an event about no channel (a file, a boost) whatever it lists; leave such types out of \`eventTypes\` when they are not wanted. \`workspaceIds\` (${maxWebhookFilterWorkspaces} at most), on a \`partner\` endpoint only, narrows it to those workspaces, the home workspace only if listed. Ids are checked for their shape only: one that names nothing matches nothing, and a filter stays as saved when what it names is gone. Filters apply when each event happens. \`headers\` (${maxWebhookHeaders} at most) go with every delivery beside Peal's own, which they never replace, for a gateway in front of the receiver that wants a token: a name is an HTTP token, once whatever its case, neither \`host\`, \`user-agent\`, \`cookie\`, \`expect\`, \`accept-encoding\`, a connection's own, nor any \`content-\` or \`webhook-\` name; a value is visible ASCII on one line, ${maxWebhookHeaderValueLength} characters at most. Values are write-only: the endpoint shows their names (\`headerNames\`), never them, and sends them only to the origin (scheme, host and port) of the \`url\` they were given with. The signature does not cover them. Needs webhook:manage.`,
        summary: "Create a webhook endpoint",
      })
    ),
    // Declared before the routes of one endpoint, which `deliveries` is not.
    HttpApiEndpoint.get("searchDeliveries", "/deliveries", {
      error: [Forbidden, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        ...logQuery,
        endpointId: Schema.optionalKey(
          Schema.String.annotate({
            description: "Only the deliveries to this endpoint.",
            format: "uuid",
          })
        ),
        since: Schema.optionalKey(InstantSchema).annotateKey({
          description:
            "Only the deliveries made at or after this instant, in UTC (ISO 8601).",
        }),
        until: Schema.optionalKey(InstantSchema).annotateKey({
          description:
            "Only the deliveries made before this instant, in UTC (ISO 8601).",
        }),
      },
      success: WebhookDeliveryPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspace's deliveries across its endpoints, newest first, ${defaultWebhookDeliveryPageSize} a page unless \`limit\` (at most ${maxWebhookDeliveryPageSize}) says otherwise, filtered by \`status\`, \`endpointId\`, \`eventType\`, and when they were made: \`since\` (included) and \`until\` (excluded). The deliveries of a \`partner\` endpoint include those of the partner's other workspaces, each naming its workspace (\`workspaceId\`, \`workspaceExternalId\`). A delivery that failed for good (\`failed\`) stays ${webhookDeliveryRetentionDays} days, with the receiver's last answer: send it again with \`POST …/webhooks/deliveries/redeliver\`. Pass the page's \`nextCursor\` as \`cursor\` for the next one. Needs webhook:read.`,
        summary: "List deliveries across endpoints",
      })
    ),
    HttpApiEndpoint.post("redeliverMany", "/deliveries/redeliver", {
      error: [Forbidden, WebhookEndpointNotFound, TooManyWebhookSends],
      headers: workspaceHeaders,

      payload: WebhookRedeliveryRequestSchema,
      success: WebhookBulkRedeliverySchema.pipe(HttpApiSchema.status(202)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Sends many deliveries again, ${maxWebhookBulkRedelivery} a call at most: those named by \`deliveryIds\`, or the failed deliveries of the endpoint \`endpointId\` (made from \`since\`, before \`until\`, of \`eventType\`, each left out for any), oldest first, the last of each event only. Each goes to its own endpoint whatever the endpoint's filters are now, as a new delivery of the same event: the same \`webhook-id\` and body, signed anew. A delivery is skipped when its endpoint is off, when it is not the workspace's, and when its event was sent again since and that delivery is pending or went through, so calling again after a partial run sends nothing twice; \`remaining\` says how many more failed deliveries the selection holds. The new deliveries of an endpoint start a quarter of a second apart. A workspace sends ${webhookBulkRedeliveriesPerHour} deliveries again this way an hour, apart from the test events and single sends: a call that would pass it sends nothing (429 \`TooManyWebhookSends\`). Needs webhook:manage.`,
        summary: "Send many deliveries again",
      })
    ),
    HttpApiEndpoint.get("get", "/:endpointId", {
      error: [Forbidden, WebhookEndpointNotFound],
      headers: workspaceHeaders,
      params: endpoint,
      success: WebhookEndpointSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Shows one of the workspace's webhook endpoints. Needs webhook:read.",
        summary: "Get a webhook endpoint",
      })
    ),
    HttpApiEndpoint.patch("update", "/:endpointId", {
      error: [
        Forbidden,
        WebhookEndpointNotFound,
        WebhookUrlRefused,
        WebhookFilterRefused,
        WebhooksNotConfigured,
        WebhookHeadersRefused,
        WebhookHeaderValuesRequired,
      ],
      headers: workspaceHeaders,
      params: endpoint,
      payload: WebhookEndpointChangeSchema,
      success: WebhookEndpointSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Changes an endpoint's address, description, events, filters or headers, or turns it off or back on: what is left out stays as it is, and an empty filter hears everything again; `workspaceIds` is for an endpoint of the `partner` scope only (422 `WebhookFilterRefused`). `headers` replaces every header it had, `[]` removing them all: a header given without `value` keeps the value it has under that name, as none is ever shown, and one it does not have needs a value. A value is sent only to the origin (scheme, host and port) it was given for: a new `url` on another origin, on an endpoint with headers, needs `headers` in the same request, each with its `value`, or `[]` (422 `WebhookHeaderValuesRequired`). Filters apply to the events that happen after the change. Turned off, it is sent nothing, its pending deliveries fail, and events that happen meanwhile are not kept for it. Turning it back on forgets the failures that turned it off. Needs webhook:manage.",
        summary: "Update a webhook endpoint",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:endpointId", {
      error: [Forbidden, WebhookEndpointNotFound],
      headers: workspaceHeaders,
      params: endpoint,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes an endpoint, its secret and its delivery log: nothing more is sent to it. Needs webhook:manage.",
        summary: "Delete a webhook endpoint",
      })
    ),
    HttpApiEndpoint.post("rotateSecret", "/:endpointId/secret", {
      error: [Forbidden, WebhookEndpointNotFound, WebhooksNotConfigured],
      headers: workspaceHeaders,
      params: endpoint,
      success: WebhookEndpointSecretSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Replaces an endpoint's signing secret, and answers with the new one, which is not shown again. For ${webhookSecretOverlapHours} hours each delivery carries two signatures, one per secret, so the receiver changes its own without missing any; the old one then signs nothing more. Needs webhook:manage.`,
        summary: "Rotate a webhook endpoint's secret",
      })
    ),
    HttpApiEndpoint.post("sendTest", "/:endpointId/test", {
      error: [
        Forbidden,
        WebhookEndpointNotFound,
        WebhookEndpointDisabled,
        TooManyWebhookSends,
      ],
      headers: workspaceHeaders,
      params: endpoint,
      query: {
        eventType: Schema.optionalKey(
          SubscribableWebhookEventTypeSchema
        ).annotateKey({
          description:
            "Send a sample of this event type in place of `webhook.test`.",
        }),
      },
      success: WebhookDeliverySchema.pipe(HttpApiSchema.status(202)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Sends the endpoint a \`webhook.test\` event, or, with \`eventType\`, a sample of that type: its real shape, with ids that name nothing, the workspace's own id and \`sample: true\`, which the receiver must never act on. Either goes whatever the endpoint subscribes to or filters. It answers with the delivery, still pending: read the endpoint's deliveries to see how it ended. A workspace sends ${webhookManualSendsPerHour} test events and deliveries again an hour at most (429 \`TooManyWebhookSends\`). Needs webhook:manage.`,
        summary: "Send a test event",
      })
    ),
    HttpApiEndpoint.get("listDeliveries", "/:endpointId/deliveries", {
      error: [Forbidden, WebhookEndpointNotFound, HttpApiError.BadRequest],
      headers: workspaceHeaders,
      params: endpoint,
      query: logQuery,
      success: WebhookDeliveryPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the endpoint's deliveries, newest first, of a \`status\` and an \`eventType\` when given, ${defaultWebhookDeliveryPageSize} a page unless \`limit\` (at most ${maxWebhookDeliveryPageSize}) says otherwise: each one's status, the receiver's last answer, how many attempts were made and when the next one is. Pass the page's \`nextCursor\` as \`cursor\` for the next one. A delivery is kept ${webhookDeliveryRetentionDays} days. Needs webhook:read.`,
        summary: "List an endpoint's deliveries",
      })
    ),
    HttpApiEndpoint.post(
      "redeliver",
      "/:endpointId/deliveries/:deliveryId/redeliver",
      {
        error: [
          Forbidden,
          WebhookEndpointNotFound,
          WebhookDeliveryNotFound,
          WebhookEndpointDisabled,
          TooManyWebhookSends,
        ],
        headers: workspaceHeaders,
        params: {
          ...endpoint,
          deliveryId: Schema.String.annotate({
            description:
              "The delivery's id, as the endpoint's deliveries answer it.",
            format: "uuid",
          }),
        },
        success: WebhookDeliverySchema.pipe(HttpApiSchema.status(202)),
      }
    ).annotateMerge(
      OpenApi.annotations({
        description: `Sends the delivery's event to the endpoint again, as a new delivery of the same event: the receiver gets the same \`webhook-id\` and body, with a new timestamp and signature. A workspace sends ${webhookManualSendsPerHour} test events and deliveries again an hour at most (429 \`TooManyWebhookSends\`). Needs webhook:manage.`,
        summary: "Send a delivery again",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/webhooks") {}
