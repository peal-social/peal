import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  ConversationNotFound,
  InvalidRequest,
  LabelUnavailable,
  PlatformNotSupported,
  SocialAccountNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { notResent } from "./Replay.ts";

// Facebook Messenger Page custom labels (`/api/v1/inbox/labels` and
// `/api/v1/inbox/conversations/:conversationId/labels`). Strictly returns
// `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook platforms.

export const InboxLabelSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Facebook Messenger custom label identifier." }),
  name: Schema.String.annotate({ description: "Label display name on the Facebook Page." }),
}).annotate({
  identifier: "InboxLabel",
  description: "A Facebook Messenger Page custom label.",
});

export const InboxLabelListResponseSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "Connected Facebook Page social account identifier.",
  }),
  items: Schema.Array(InboxLabelSchema).annotateKey({
    description: "Custom labels configured on this Facebook Page.",
  }),
}).annotate({
  identifier: "InboxLabelListResponse",
  description: "All Messenger custom labels on a Facebook Page.",
});

export const ConversationLabelsResponseSchema = Schema.Struct({
  conversationId: Schema.String.annotate({ description: "URL-safe Peal conversation identifier." }),
  items: Schema.Array(InboxLabelSchema).annotateKey({
    description: "Messenger custom labels currently attached to this conversation's participant.",
  }),
}).annotate({
  identifier: "ConversationLabelsResponse",
  description: "Messenger custom labels assigned to one Facebook Messenger conversation.",
});

export const CreateInboxLabelBodySchema = Schema.Struct({
  socialAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
    description: "Connected Facebook Page social account identifier.",
  }),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
    description: "Label name to create on the Facebook Page (1–100 characters).",
  }),
}).annotate({
  identifier: "CreateInboxLabelBody",
  description: "Payload to create a new custom label on a Facebook Page.",
});

export const AssignConversationLabelBodySchema = Schema.Struct({
  labelId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
    description: "Messenger custom label identifier to attach to this conversation.",
  }),
}).annotate({
  identifier: "AssignConversationLabelBody",
  description: "Payload to assign a Messenger Page custom label to a conversation.",
});

export const ConversationLabelAssignedResponseSchema = Schema.Struct({
  conversationId: Schema.String.annotate({ description: "URL-safe Peal conversation identifier." }),
  labelId: Schema.String.annotate({
    description: "Messenger custom label identifier that was attached.",
  }),
}).annotate({
  identifier: "ConversationLabelAssignedResponse",
  description: "Confirmation that a Messenger custom label was assigned to a conversation.",
});

const accountLabelQuery = {
  socialAccountId: Schema.String.annotate({
    description: "Connected Facebook Page social account identifier.",
  }),
};

const labelParams = {
  labelId: Schema.String.annotate({
    description: "Facebook Messenger custom label identifier.",
  }),
};

const conversationParams = {
  conversationId: Schema.String.annotate({
    description: "URL-safe Peal conversation identifier.",
  }),
};

const conversationLabelParams = {
  ...conversationParams,
  ...labelParams,
};

/**
 * Facebook Messenger Page custom labels group (`/api/v1/inbox/labels` and
 * `/api/v1/inbox/conversations/:conversationId/labels`).
 */
export class LabelsGroup extends HttpApiGroup.make("labels")
  .add(
    HttpApiEndpoint.get("list", "/api/v1/inbox/labels", {
      headers: workspaceHeaders,
      query: accountLabelQuery,
      success: InboxLabelListResponseSchema,
      error: [SocialAccountNotFound, PlatformNotSupported, LabelUnavailable, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List Messenger Page labels",
        description:
          "Lists all custom Messenger labels configured on a connected Facebook Page. Returns `400 PlatformNotSupported` (`platformNotSupported`) on all other platforms. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/v1/inbox/labels", {
      headers: commandHeaders,
      payload: CreateInboxLabelBodySchema,
      success: InboxLabelSchema,
      error: [
        SocialAccountNotFound,
        PlatformNotSupported,
        InvalidRequest,
        LabelUnavailable,
        ...workspaceErrors,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Create a Messenger Page label",
          description:
            "Creates a new custom label on a connected Facebook Page. Returns `400 PlatformNotSupported` (`platformNotSupported`) on all other platforms. Needs `messages:send`.",
        }),
      )
      .annotateMerge(
        notResent(
          "Facebook may have created the label before the failure, and sending it again could create a second one.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/v1/inbox/labels/:labelId", {
      headers: commandHeaders,
      params: labelParams,
      query: accountLabelQuery,
      success: HttpApiSchema.NoContent,
      error: [SocialAccountNotFound, PlatformNotSupported, LabelUnavailable, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a Messenger Page label",
        description:
          "Deletes a custom label from a connected Facebook Page. Returns `400 PlatformNotSupported` (`platformNotSupported`) on all other platforms. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "listForConversation",
      "/api/v1/inbox/conversations/:conversationId/labels",
      {
        headers: workspaceHeaders,
        params: conversationParams,
        success: ConversationLabelsResponseSchema,
        error: [ConversationNotFound, PlatformNotSupported, LabelUnavailable, ...workspaceErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "List labels on a Messenger conversation",
        description:
          "Returns all Messenger custom labels attached to a Facebook Messenger conversation's participant. Returns `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook conversations. Needs `messages:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "assignToConversation",
      "/api/v1/inbox/conversations/:conversationId/labels",
      {
        headers: commandHeaders,
        params: conversationParams,
        payload: AssignConversationLabelBodySchema,
        success: ConversationLabelAssignedResponseSchema,
        error: [ConversationNotFound, PlatformNotSupported, LabelUnavailable, ...workspaceErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Assign a label to a Messenger conversation",
        description:
          "Attaches a Facebook Page custom label to a Facebook Messenger conversation's participant. Returns `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook conversations. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete(
      "removeFromConversation",
      "/api/v1/inbox/conversations/:conversationId/labels/:labelId",
      {
        headers: commandHeaders,
        params: conversationLabelParams,
        success: HttpApiSchema.NoContent,
        error: [ConversationNotFound, PlatformNotSupported, LabelUnavailable, ...workspaceErrors],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Remove a label from a Messenger conversation",
        description:
          "Detaches a Facebook Page custom label from a Facebook Messenger conversation's participant. Returns `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook conversations. Needs `messages:send`.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Manage Facebook Messenger Page custom labels and attach or remove them on Messenger conversations.",
      externalDocs: docsLink("/peal-api/inbox#contacts-broadcasts", "Messenger Page labels API"),
      override: tagLabel("Labels"),
    }),
  ) {}
