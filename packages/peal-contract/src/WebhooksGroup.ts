import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  IdempotencyKeyReused,
  InvalidCursor,
  InvalidWebhookUrl,
  LimitReached,
  TooManyWebhookTests,
  WebhookAlreadyCreated,
  WebhookHeadersRefused,
  WebhookHeaderValuesRequired,
  WebhookNotEnabled,
  WebhookNotFound,
  WebhookUrlNotDeliverable,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageOf, pageQuery } from "./Page.ts";
import { notReplayed } from "./Replay.ts";

// A workspace's webhook endpoints, `/api/v1/webhooks`: the addresses Peal
// sends the workspace's events to, signed with each one's secret. The
// secret is drawn by the server and answered once, by the create and the
// rotate routes. What a delivery's body holds is the `WebhookEvent` schema
// of each type (`WebhookEvents.ts`), and the docs' Webhooks pages.

/** How many endpoints a workspace may have: the webhooks model's own `maxEndpoints`. */
export const maxWebhooks = 10;
/** How many social accounts an endpoint may listen to: the model's `maxSocialAccountFilter`. */
export const maxWebhookSocialAccounts = 50;
/** How long an endpoint's description may be: the model's `maxDescriptionLength`. */
export const maxWebhookDescriptionLength = 200;
/** How many headers of its own an endpoint may carry: the model's `maxHeaders`. */
export const maxWebhookHeaders = 5;
/** How long a header's name may be: the model's `maxHeaderNameLength`. */
export const maxWebhookHeaderNameLength = 64;
/** How long an endpoint's address may be: the model's `maxUrlLength`. */
export const maxWebhookUrlLength = 2048;
/** How long a header's value may be: the model's `maxHeaderValueLength`. */
export const maxWebhookHeaderValueLength = 4096;
/** How many test events and resends a workspace may send in an hour: the model's `manualSendsPerHour`. */
export const webhookTestsPerHour = 30;
export const maxWebhookPageSize = 100;
export const defaultWebhookPageSize = 50;

/**
 * Every event type an endpoint can subscribe to, with what it tells, in the
 * catalogue's order: the webhooks model's `SubscribableType`, which the
 * server's `test/Contract.test.ts` pairs with this list. Types are added,
 * never renamed or removed.
 */
export const webhookEventTypes = [
  { type: "post.scheduled", description: "A post was given its time, or moved to another time." },
  { type: "post.unscheduled", description: "A post that waited was taken back to draft." },
  { type: "post.published", description: "A post went live on a social account." },
  { type: "post.failed", description: "A post did not go out on a social account." },
  {
    type: "post.unconfirmed",
    description: "Peal cannot tell whether a post went live on a social account.",
  },
  {
    type: "post.cancelled",
    description: "A post, or what was left of it on some social accounts, was cancelled.",
  },
  {
    type: "post.finished",
    description: "Every social account of a post has its result.",
  },
  { type: "post.unpublished", description: "A post was deleted from a social account's platform." },
  {
    type: "post.unpublish_failed",
    description: "Peal could not delete a post from a social account's platform.",
  },
  {
    type: "post.edited",
    description: "A live post's text was edited on a social account's platform.",
  },
  { type: "post.edit_failed", description: "Peal could not edit a live post's text." },
  { type: "post.approval_requested", description: "A post waits for an approval." },
  { type: "post.approved", description: "A post that waited was approved." },
  { type: "post.changes_requested", description: "Changes were asked for on a post that waited." },
  {
    type: "social_account.connected",
    description: "A social account was connected, or connected again.",
  },
  { type: "social_account.disconnected", description: "A social account was disconnected." },
  {
    type: "social_account.reconnect_needed",
    description: "A social account's sign-in stopped working.",
  },
  { type: "social_account.disabled", description: "A member turned a social account off." },
  { type: "social_account.enabled", description: "A member turned a social account back on." },
  {
    type: "social_account.expiring",
    description: "A social account's sign-in ends soon, and cannot be renewed.",
  },
  { type: "media.ready", description: "A file was read, and can go in posts." },
  { type: "media.failed", description: "A file was refused, or could not be read." },
  { type: "comment.received", description: "Peal read a new comment under a live post." },
  { type: "comment.replied", description: "A reply to a comment went out from Peal." },
  {
    type: "review.received",
    description: "Peal read a new review or recommendation on a location or Facebook Page.",
  },
  { type: "review.replied", description: "A reply to a review went out from Peal." },
  {
    type: "mention.received",
    description:
      "Someone mentioned or tagged a connected Instagram, Facebook Page, or LinkedIn Organization account.",
  },
  {
    type: "message.received",
    description: "Someone sent a direct message to a social account.",
  },
  { type: "message.sent", description: "A direct message went out from Peal." },
  {
    type: "message.delivered",
    description: "The platform confirmed delivery of a direct message.",
  },
  {
    type: "message.read",
    description: "The recipient read direct messages up to the reported watermark.",
  },
  {
    type: "message.failed",
    description: "A direct message queued in Peal failed to deliver.",
  },
  { type: "boost.started", description: "A boost was made and runs." },
  { type: "boost.paused", description: "A boost was paused." },
  { type: "boost.resumed", description: "A paused boost runs again." },
  { type: "boost.stopped", description: "A boost was stopped for good." },
  { type: "boost.ended", description: "A boost reached its end date." },
  { type: "boost.failed", description: "A boost could not be made, and nothing ran." },
  {
    type: "boost.unconfirmed",
    description: "Peal cannot tell whether a boost runs: it may be spending.",
  },
  {
    type: "boost.budget_reached",
    description: "A boost spent its whole total budget. Not sent yet.",
  },
  { type: "article.published", description: "An article went to its website." },
  { type: "article.failed", description: "An article did not go to its website." },
  {
    type: "analytics.synced",
    description: "Fresh metrics were synced for a tracked post or social account.",
  },
  {
    type: "lead.received",
    description:
      "A lead form submission arrived for a workspace ad account (IDs and timestamp only; fetch lead fields via the Ads API).",
  },
  {
    type: "workflow.run.started",
    description: "A chat workflow execution started.",
  },
  {
    type: "workflow.run.completed",
    description: "A chat workflow execution completed.",
  },
  {
    type: "workflow.run.failed",
    description: "A chat workflow execution failed.",
  },
] as const satisfies ReadonlyArray<{ readonly type: string; readonly description: string }>;

/** The name of an event type, built from {@link webhookEventTypes}, never written out apart. */
export const WebhookEventNameSchema = Schema.Literals(
  webhookEventTypes.map(({ type }) => type),
).annotate({
  identifier: "WebhookEventName",
  description: "A type of event an endpoint can be sent.",
});

export const WebhookEventTypeSchema = Schema.Struct({
  /** The type, as an endpoint's `eventTypes` and a delivery's `type` name it. */
  type: WebhookEventNameSchema,
  description: Schema.String.annotate({
    description: "When Peal sends it, in one sentence of English.",
  }),
}).annotate({ identifier: "WebhookEventType" });

export const WebhookEventTypeListSchema = Schema.Struct({
  items: Schema.Array(WebhookEventTypeSchema),
}).annotate({
  identifier: "WebhookEventTypeList",
});

export const WebhookStatusSchema = Schema.Literals(["enabled", "disabled"]).annotate({
  identifier: "WebhookStatus",
  description:
    "`enabled` while Peal sends it events, `disabled` while it sends it nothing (`disabledReason` says why).",
});

export const WebhookDisabledReasonSchema = Schema.Literals(["manual", "failing", "gone"]).annotate({
  identifier: "WebhookDisabledReason",
  description:
    "Why the endpoint is disabled: a member turned it off (`manual`), every attempt failed for five days (`failing`), or the receiver answered 410 Gone (`gone`).",
});

export const WebhookSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String.annotate({
    description:
      "Where deliveries go: an HTTPS address on the default port. Its path and query may hold a token of the receiver's.",
  }),
  description: Schema.String.annotate({ description: "What the endpoint is for; may be empty." }),
  eventTypes: Schema.Array(Schema.String).annotate({
    description: "The event types it is sent, in the catalogue's order.",
  }),
  socialAccountIds: Schema.Array(Schema.String).annotate({
    description: "The social accounts it listens to; empty for every one.",
  }),
  headerNames: Schema.Array(Schema.String).annotate({
    description:
      "The names of its own headers, sent with every delivery. Their values are never shown.",
  }),
  status: WebhookStatusSchema,
  disabledReason: Schema.NullOr(WebhookDisabledReasonSchema).annotate({
    description: "Why it is disabled; null while it is enabled.",
  }),
  disabledAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When it was disabled; null while it is enabled.",
  }),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "Webhook" });

export const WebhookPageSchema = pageOf(WebhookSchema, "WebhookPage");

export const WebhookWithSecretSchema = Schema.Struct({
  webhook: WebhookSchema,
  secret: Schema.String.annotate({
    description:
      "The signing secret, `whsec_` and the base64 of 32 random bytes. Shown in this answer only: keep it with your other secrets. Deliveries are signed with it as the Standard Webhooks specification says.",
  }),
}).annotate({ identifier: "WebhookWithSecret" });

const HeaderName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxWebhookHeaderNameLength),
);
const eventTypesField = Schema.NonEmptyArray(WebhookEventNameSchema).annotate({
  description:
    "The event types the endpoint is sent, one at least: `GET /api/v1/webhooks/event-types` lists them.",
});
const socialAccountIdsField = Schema.Array(Schema.String)
  .check(Schema.isMaxLength(maxWebhookSocialAccounts))
  .annotate({
    description: `Only events about these social accounts, ${maxWebhookSocialAccounts} at most; empty or left out for every one. Events about no social account (files, boosts) are sent whatever it lists.`,
  });
const descriptionField = Schema.String.check(
  Schema.isMaxLength(maxWebhookDescriptionLength),
).annotate({
  description: `What the endpoint is for, ${maxWebhookDescriptionLength} characters at most.`,
});

// What a header's value may be, which the server checks and answers `WebhookHeadersRefused` for.
const headerValueRule = `Each value is 1 to ${maxWebhookHeaderValueLength} characters of visible ASCII, spaces and tabs, with no space or tab at either end (an HTTP field value, RFC 9110).`;

export const NewWebhookSchema = Schema.Struct({
  url: Schema.String.annotate({
    description: `Where Peal sends deliveries: an HTTPS URL on the default port (443), on a public host, without a user name or a password, ${maxWebhookUrlLength.toLocaleString("en-US")} characters at most. A \`#fragment\` is dropped.`,
  }),
  eventTypes: eventTypesField,
  socialAccountIds: Schema.optionalKey(socialAccountIdsField),
  description: Schema.optionalKey(descriptionField),
  enabled: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Whether it starts enabled; true by default." }),
  ),
  headers: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: HeaderName, value: Schema.String })).annotate({
      description: `Up to ${maxWebhookHeaders} headers of your own sent with every delivery, such as a gateway's token. ${headerValueRule} Their values are kept encrypted and never shown again.`,
    }),
  ),
}).annotate({ identifier: "NewWebhook" });

export const WebhookChangeSchema = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  eventTypes: Schema.optionalKey(eventTypesField),
  socialAccountIds: Schema.optionalKey(socialAccountIdsField),
  description: Schema.optionalKey(descriptionField),
  enabled: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true turns the endpoint back on, and forgets the failures that turned it off.",
    }),
  ),
  headers: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: HeaderName, value: Schema.NullOr(Schema.String) })).annotate(
      {
        description: `The whole list that replaces the endpoint's headers; \`[]\` removes them all. A header given with \`value: null\` keeps the value it has under that name, on the same origin only. ${headerValueRule}`,
      },
    ),
  ),
}).annotate({ identifier: "WebhookChange" });

/** The query of a test: the type of a made-up event to send instead of `webhook.test`. */
const webhookTestQuery = {
  type: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "An event type to send a made-up event of, marked `sample: true`; `webhook.test` when left out.",
    }),
  ),
};

export const SentWebhookTestSchema = Schema.Struct({
  eventId: Schema.String.annotate({
    description:
      "The test event's id, as its delivery's `webhook-id` header and its body's `id` give it.",
  }),
}).annotate({ identifier: "SentWebhookTest" });

const webhookId = { webhookId: Schema.String };
const webhookErrors = [...workspaceErrors, WebhookNotFound];
const addressErrors = [InvalidWebhookUrl, WebhookUrlNotDeliverable, WebhookHeadersRefused];

/** How a delivery is signed, which every description that answers a secret repeats. */
const signing =
  "Each delivery is a POST of a JSON body with three headers: `webhook-id` (the event's id), `webhook-timestamp` (the attempt's time, in seconds since the epoch) and `webhook-signature`, `v1,` and the base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the bytes the secret holds in base64 after `whsec_`; after a rotation, one such signature per secret still signing, separated by spaces.";

export class WebhooksGroup extends HttpApiGroup.make("webhooks")
  .add(
    HttpApiEndpoint.get("eventTypes", "/event-types", {
      headers: workspaceHeaders,
      success: WebhookEventTypeListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the event types",
        description:
          "Lists every event type an endpoint can subscribe to, each with when Peal sends it, in one page. New types are added over time; none is renamed or removed. Needs a credential of the workspace, and no permission.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: pageQuery(maxWebhookPageSize),
      success: WebhookPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the webhook endpoints",
        description: `Lists the workspace's webhook endpoints (${maxWebhooks} at most), by id, ${defaultWebhookPageSize} a page unless \`limit\` says otherwise. Never a secret or a header's value. Needs webhooks:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: NewWebhookSchema,
      success: WebhookWithSecretSchema,
      error: [
        ...workspaceErrors,
        ...addressErrors,
        LimitReached,
        WebhookAlreadyCreated,
        IdempotencyKeyReused,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Create a webhook endpoint",
          description: `Registers an endpoint that Peal sends the workspace's events of the types named, and answers it with its signing secret, shown this once. Peal checks that the address's host resolves to public addresses, now and before every delivery. A workspace has ${maxWebhooks} endpoints at most. Under an \`Idempotency-Key\`, the endpoint's id is drawn from the key, which never expires for this route: sent again, the request makes nothing and is refused with \`WebhookAlreadyCreated\`, which names the endpoint, since its secret is never shown twice; once that endpoint is deleted, with \`IdempotencyKeyReused\`. ${signing} Needs webhooks:manage.`,
        }),
      )
      .annotateMerge(
        notReplayed(
          "runsAgain",
          "Its answer holds the endpoint's signing secret, which Peal never keeps: sent again, the request is refused with `WebhookAlreadyCreated`.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:webhookId", {
      headers: workspaceHeaders,
      params: webhookId,
      success: WebhookSchema,
      error: webhookErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a webhook endpoint",
        description:
          "Answers one endpoint: its address, event types, social accounts, header names and whether it is enabled. Never its secret or a header's value. Needs webhooks:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:webhookId", {
      headers: commandHeaders,
      params: webhookId,
      payload: WebhookChangeSchema,
      success: WebhookSchema,
      error: [...webhookErrors, ...addressErrors, WebhookHeaderValuesRequired],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change a webhook endpoint",
        description:
          "Changes the fields sent; what is left out stays, so sending the same change again changes nothing more. A body with no field is refused (`InvalidRequest`). `enabled: true` turns a disabled endpoint back on. A new `url` on another origin, on an endpoint with headers, needs every header's value again, or `headers: []`. Needs webhooks:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/:webhookId", {
      headers: commandHeaders,
      params: webhookId,
      success: HttpApiSchema.NoContent,
      error: webhookErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a webhook endpoint",
        description:
          "Deletes an endpoint and its signing secrets: nothing more is sent to it, and a delivery on its way is dropped. Its delivery log stays until it expires. Needs webhooks:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("test", "/:webhookId/test", {
      headers: commandHeaders,
      params: webhookId,
      query: webhookTestQuery,
      success: SentWebhookTestSchema,
      error: [...webhookErrors, WebhookNotEnabled, TooManyWebhookTests, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a test event",
        description: `Sends one endpoint a test event, whatever it subscribes to or filters: \`webhook.test\`, or with the \`type\` query parameter a made-up event of that type marked \`sample: true\`. It is delivered and signed as any other, and shows in the delivery log. The endpoint must be enabled; the request has no body. ${webhookTestsPerHour} tests and resends an hour per workspace. Needs webhooks:manage.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("rotateSecret", "/:webhookId/rotate-secret", {
      headers: commandHeaders,
      params: webhookId,
      success: WebhookWithSecretSchema,
      error: webhookErrors,
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Rotate a webhook endpoint's secret",
          description: `Gives an endpoint a new signing secret, shown in this answer only. The previous one still signs beside it for 24 hours, and so does each one before it still inside its own 24 hours, up to 10 secrets: each delivery carries one signature per secret until then. Each call rotates again, \`Idempotency-Key\` or not. ${signing} Needs webhooks:manage.`,
        }),
      )
      .annotateMerge(notReplayed("unguarded", "Each call draws a new signing secret.")),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Manage HTTPS webhook endpoints, list event types, inspect delivery history, rotate signing secrets, and resend deliveries.",
      externalDocs: docsLink("/peal-api/webhooks", "Webhooks"),
      override: tagLabel("Webhooks"),
    }),
  )
  .prefix("/api/v1/webhooks") {}
