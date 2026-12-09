import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  BroadcastNotCancellable,
  BroadcastNotEditable,
  BroadcastNotFound,
  BroadcastNotSendable,
  commandHeaders,
  InvalidCursor,
  InvalidRequest,
  PlatformNotSupported,
  SocialAccountNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { MessageTemplateSchema } from "./MessagesGroup.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { InboxPlatformSchema } from "./platform.ts";

// Multi-recipient messaging broadcasts (`/api/v1/broadcasts`): create, add
// subscribed recipients, send with idempotent rate-limited fanout, schedule,
// cancel, and inspect per-recipient delivery status.

export const defaultBroadcastPageSize = 30;
export const maxBroadcastPageSize = 100;

export const BroadcastStatusSchema = Schema.Literals([
  "draft",
  "scheduled",
  "sending",
  "completed",
  "failed",
  "cancelled",
]).annotate({
  identifier: "BroadcastStatus",
  description: "Lifecycle status of a broadcast campaign.",
});

export const BroadcastRecipientStatusSchema = Schema.Literals([
  "pending",
  "sending",
  "sent",
  "failed",
  "skipped",
]).annotate({
  identifier: "BroadcastRecipientStatus",
  description: "Delivery status of one broadcast recipient.",
});

export const BroadcastCountsSchema = Schema.Struct({
  total: Schema.Int.annotate({ description: "Total recipients queued in this broadcast." }),
  pending: Schema.Int.annotate({ description: "Recipients not yet claimed for delivery." }),
  sending: Schema.Int.annotate({ description: "Recipients currently in flight." }),
  sent: Schema.Int.annotate({ description: "Recipients successfully delivered." }),
  failed: Schema.Int.annotate({
    description:
      "Recipients whose delivery failed (rate limit, billing limit, or platform refusal).",
  }),
  skipped: Schema.Int.annotate({
    description:
      "Recipients skipped for consent (`unsubscribed`) or platform compliance (`windowClosed`, `templateRequired`).",
  }),
}).annotate({
  identifier: "BroadcastCounts",
  description: "Per-status recipient counts for a broadcast.",
});

export const BroadcastSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Peal broadcast identifier." }),
  socialAccountId: Schema.String.annotate({
    description: "Connected social account sending this broadcast.",
  }),
  platform: InboxPlatformSchema.annotateKey({
    description: "Messaging platform this broadcast sends over.",
  }),
  name: Schema.String.annotate({ description: "Campaign name." }),
  text: Schema.String.annotate({
    description: "Message body text (may be empty when sending a WhatsApp template-only message).",
  }),
  template: MessageTemplateSchema.pipe(
    Schema.NullOr,
    Schema.annotate({
      description: "Optional approved WhatsApp template for outside-24h broadcasts.",
    }),
    Schema.optionalKey,
  ),
  tags: Schema.Array(Schema.String).annotate({
    description: "Optional contact tags associated with this broadcast audience.",
  }),
  status: BroadcastStatusSchema.annotateKey({
    description: "Current lifecycle state of the broadcast.",
  }),
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "Scheduled send timestamp when `status` is `scheduled`; null otherwise.",
  }),
  startedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When fanout delivery started; null before sending.",
  }),
  completedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When fanout delivery finished; null while draft/scheduled/sending.",
  }),
  counts: BroadcastCountsSchema.annotateKey({
    description: "Summary delivery counts across recipients.",
  }),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "Broadcast",
  description: "A multi-recipient messaging broadcast campaign.",
});

export const BroadcastListResponseSchema = Schema.Struct({
  items: Schema.Array(BroadcastSchema).annotateKey({
    description: "Broadcasts ordered newest first (`createdAt` descending).",
  }),
  nextCursor,
}).annotate({
  identifier: "BroadcastListResponse",
  description: "One page of workspace broadcasts.",
});

export const BroadcastRecipientSchema = Schema.Struct({
  contactId: Schema.String.annotate({ description: "Peal contact identifier." }),
  platformUserId: Schema.String.annotate({
    description: "Recipient's platform user identifier on the broadcast's network.",
  }),
  status: BroadcastRecipientStatusSchema.annotateKey({
    description: "Per-recipient delivery state.",
  }),
  platformMessageId: Schema.NullOr(Schema.String).annotate({
    description: "Platform-assigned message identifier once sent; null otherwise.",
  }),
  failureReason: Schema.NullOr(Schema.String).annotate({
    description:
      "Machine-readable skip or failure reason (`unsubscribed`, `templateRequired`, `windowClosed`, `limitReached`, ...).",
  }),
  sentAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When this recipient's message was delivered; null otherwise.",
  }),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({
  identifier: "BroadcastRecipient",
  description: "One recipient and their idempotent delivery status within a broadcast.",
});

export const BroadcastRecipientListResponseSchema = Schema.Struct({
  items: Schema.Array(BroadcastRecipientSchema).annotateKey({
    description: "Recipients of this broadcast.",
  }),
  nextCursor,
}).annotate({
  identifier: "BroadcastRecipientListResponse",
  description: "One page of broadcast recipients and delivery statuses.",
});

export const BroadcastListQuerySchema = Schema.Struct({
  ...pageQuery(maxBroadcastPageSize),
  status: BroadcastStatusSchema.pipe(Schema.optionalKey).annotateKey({
    description: "Filter broadcasts by status.",
  }),
  socialAccountId: Schema.optionalKey(Schema.String),
  platform: InboxPlatformSchema.pipe(Schema.optionalKey).annotateKey({
    description: "Filter broadcasts by platform.",
  }),
});

export const BroadcastRecipientsQuerySchema = Schema.Struct({
  ...pageQuery(maxBroadcastPageSize),
  status: BroadcastRecipientStatusSchema.pipe(Schema.optionalKey).annotateKey({
    description: "Filter recipients by delivery status.",
  }),
});

export const CreateBroadcastBodySchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).annotate({
    description: "Campaign name (1–160 characters).",
  }),
  socialAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
    description: "Connected messaging-capable social account identifier.",
  }),
  text: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(4000)).annotate({
      description: "Message body text (required unless sending a WhatsApp `template`).",
    }),
  ),
  template: MessageTemplateSchema.pipe(
    Schema.NullOr,
    Schema.annotate({
      description: "Optional approved WhatsApp template for outside-24h broadcasts.",
    }),
    Schema.optionalKey,
  ),
  tags: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional contact tags describing this campaign's segment." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CreateBroadcastBody",
  description: "Payload for creating a new draft messaging broadcast.",
});

export const UpdateBroadcastBodySchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4000))),
  template: MessageTemplateSchema.pipe(Schema.NullOr, Schema.optionalKey),
  tags: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.Array, Schema.optionalKey),
}).annotate({
  identifier: "UpdateBroadcastBody",
  description: "Fields to update on a draft or scheduled broadcast.",
});

export const AddBroadcastRecipientsBodySchema = Schema.Struct({
  contactIds: Schema.String.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Explicit workspace contact identifiers to add (up to 500 per call).",
    }),
    Schema.optionalKey,
  ),
  tags: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.Array,
    Schema.annotate({
      description:
        "Optional audience tag filter: resolves subscribed contacts carrying any listed tag on the broadcast's platform.",
    }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "AddBroadcastRecipientsBody",
  description:
    "Add recipients to a broadcast by explicit `contactIds` and/or contact `tags`. Unsubscribed contacts and contacts without a matching channel on the broadcast's platform are skipped cleanly.",
});

export const AddBroadcastRecipientsResponseSchema = Schema.Struct({
  added: Schema.Int.annotate({ description: "Newly added unique recipients." }),
  totalRecipients: Schema.Int.annotate({
    description: "Total unique recipients now queued on this broadcast.",
  }),
  skippedUnsubscribed: Schema.Int.annotate({
    description: "Contacts skipped because `isSubscribed` is `false`.",
  }),
  skippedMissingChannel: Schema.Int.annotate({
    description:
      "Contacts skipped because they have no linked channel on this broadcast's platform.",
  }),
}).annotate({
  identifier: "AddBroadcastRecipientsResponse",
  description: "Summary of recipients added to a broadcast.",
});

export const ScheduleBroadcastBodySchema = Schema.Struct({
  /** UTC timestamp when the broadcast should start sending. */
  scheduledAt: Schema.DateTimeUtc.annotateKey({
    description: "ISO-8601 UTC instant when the scheduled broadcast should run.",
  }),
}).annotate({
  identifier: "ScheduleBroadcastBody",
  description: "Schedule payload for a broadcast.",
});

const broadcastParams = {
  broadcastId: Schema.String.annotate({ description: "The Peal broadcast identifier." }),
};

/**
 * Multi-recipient messaging broadcasts group (`/api/v1/broadcasts`).
 */
export class BroadcastsGroup extends HttpApiGroup.make("broadcasts")
  .add(
    HttpApiEndpoint.get("list", "/api/v1/broadcasts", {
      headers: workspaceHeaders,
      query: BroadcastListQuerySchema,
      success: BroadcastListResponseSchema,
      error: [InvalidCursor, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List broadcasts",
        description:
          "Lists messaging broadcasts in the workspace with per-status recipient counts. Reading broadcasts never meters outbound messages. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/v1/broadcasts", {
      headers: commandHeaders,
      payload: CreateBroadcastBodySchema,
      success: BroadcastSchema,
      error: [SocialAccountNotFound, PlatformNotSupported, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a broadcast",
        description:
          "Creates a new draft messaging broadcast bound to one connected messaging social account. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/v1/broadcasts/:broadcastId", {
      headers: workspaceHeaders,
      params: broadcastParams,
      success: BroadcastSchema,
      error: [BroadcastNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a broadcast",
        description:
          "Returns one broadcast campaign and its current recipient counts. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/v1/broadcasts/:broadcastId", {
      headers: commandHeaders,
      params: broadcastParams,
      payload: UpdateBroadcastBodySchema,
      success: BroadcastSchema,
      error: [BroadcastNotFound, BroadcastNotEditable, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a broadcast",
        description:
          "Updates a draft or scheduled broadcast's name, text, template, or tags. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/v1/broadcasts/:broadcastId", {
      headers: commandHeaders,
      params: broadcastParams,
      success: HttpApiSchema.NoContent,
      error: [BroadcastNotFound, BroadcastNotEditable, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a broadcast",
        description:
          "Deletes a broadcast and its recipient records (cannot delete while actively sending). Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("addRecipients", "/api/v1/broadcasts/:broadcastId/recipients", {
      headers: commandHeaders,
      params: broadcastParams,
      payload: AddBroadcastRecipientsBodySchema,
      success: AddBroadcastRecipientsResponseSchema,
      error: [BroadcastNotFound, BroadcastNotEditable, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Add broadcast recipients",
        description:
          "Adds contacts (by `contactIds` and/or `tags`) as deduplicated pending recipients. Automatically excludes contacts with `isSubscribed: false` or without a channel on the broadcast's platform. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listRecipients", "/api/v1/broadcasts/:broadcastId/recipients", {
      headers: workspaceHeaders,
      params: broadcastParams,
      query: BroadcastRecipientsQuerySchema,
      success: BroadcastRecipientListResponseSchema,
      error: [BroadcastNotFound, InvalidCursor, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List broadcast recipients",
        description:
          "Lists a broadcast's recipients and per-recipient delivery statuses (`pending`, `sending`, `sent`, `failed`, `skipped`). Never meters outbound messages. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("send", "/api/v1/broadcasts/:broadcastId/send", {
      headers: commandHeaders,
      params: broadcastParams,
      success: BroadcastSchema,
      error: [BroadcastNotFound, BroadcastNotSendable, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a broadcast now",
        description:
          "Executes idempotent, rate-limited fanout delivery across pending recipients. Re-verifies `isSubscribed`, enforces platform compliance rules (WhatsApp templates outside 24h, Meta 24h window), and meters 1 `outboundMessages` unit per sent recipient. Re-calling never double-messages already claimed or delivered contacts. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("schedule", "/api/v1/broadcasts/:broadcastId/schedule", {
      headers: commandHeaders,
      params: broadcastParams,
      payload: ScheduleBroadcastBodySchema,
      success: BroadcastSchema,
      error: [BroadcastNotFound, BroadcastNotSendable, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Schedule a broadcast",
        description:
          "Schedules a draft broadcast for automated delivery at `scheduledAt`. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("cancel", "/api/v1/broadcasts/:broadcastId/cancel", {
      headers: commandHeaders,
      params: broadcastParams,
      success: BroadcastSchema,
      error: [BroadcastNotFound, BroadcastNotCancellable, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Cancel a broadcast",
        description:
          "Cancels a draft or scheduled broadcast so it will not send. Needs `messages:send`.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Create, segment, schedule, cancel, and send consent-gated multi-recipient messaging broadcasts with idempotent per-recipient delivery and accurate `outboundMessages` metering.",
      externalDocs: docsLink("/peal-api/inbox#contacts-broadcasts", "Broadcasts API"),
      override: tagLabel("Broadcasts"),
    }),
  ) {}
