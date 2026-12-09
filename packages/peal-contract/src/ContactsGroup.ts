import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  ContactNotFound,
  CustomFieldNotFound,
  CustomFieldSlugExists,
  InvalidCursor,
  InvalidRequest,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { InboxPlatformSchema } from "./platform.ts";

// Cross-channel audience CRM (`/api/v1/contacts`) and workspace custom field
// definitions (`/api/v1/custom-fields`).

export const defaultContactPageSize = 30;
export const maxContactPageSize = 100;
export const defaultAutocompleteLimit = 10;
export const maxAutocompleteLimit = 25;

export const CustomFieldTypeSchema = Schema.Literals([
  "text",
  "number",
  "boolean",
  "date",
  "select",
]).annotate({
  identifier: "CustomFieldType",
  description:
    "Value type enforced for a workspace custom field: `text`, `number`, `boolean`, `date`, or `select`.",
});

export const CustomFieldValueSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
]).annotate({
  identifier: "CustomFieldValue",
  description: "Typed scalar value stored for one custom field on a contact.",
});

export const ContactChannelSchema = Schema.Struct({
  platform: InboxPlatformSchema.annotateKey({
    description: "Social or messaging platform for this linked identity.",
  }),
  platformUserId: Schema.String.annotate({
    description:
      "Platform-assigned user or account identifier (PSID, IGSID, WA ID, handle ID, etc.).",
  }),
  socialAccountId: Schema.NullOr(Schema.String).annotate({
    description:
      "Connected Peal social account through which this contact interacted; null when manually linked.",
  }),
  handle: Schema.String.annotate({
    description: "Public handle (with leading `@` or phone number where applicable).",
  }),
  displayName: Schema.NullOr(Schema.String).annotate({
    description: "Public display name exposed by the platform; null if unavailable.",
  }),
  linkedAt: Schema.DateTimeUtc.annotate({
    description: "When this channel identity was linked to the contact.",
  }),
}).annotate({
  identifier: "ContactChannel",
  description: "One cross-channel platform identity linked to a contact.",
});

export const ContactChannelInputSchema = Schema.Struct({
  platform: InboxPlatformSchema.annotateKey({
    description: "Platform for the linked channel identity.",
  }),
  platformUserId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
    description: "Platform user identifier on that network.",
  }),
  socialAccountId: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description: "Optional Peal social account identifier associated with this identity.",
    }),
    Schema.optionalKey,
  ),
  handle: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: "Optional public handle or phone identifier.",
    }),
  ),
  displayName: Schema.String.check(Schema.isMaxLength(200)).pipe(
    Schema.NullOr,
    Schema.annotate({ description: "Optional display name on that channel." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "ContactChannelInput",
  description: "A channel identity to attach when creating a contact.",
});

export const ContactSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Peal contact identifier." }),
  displayName: Schema.NullOr(Schema.String).annotate({
    description: "Contact display name; null when unnamed.",
  }),
  email: Schema.NullOr(Schema.String).annotate({
    description: "Contact email address; null when absent.",
  }),
  phone: Schema.NullOr(Schema.String).annotate({
    description: "Contact phone number; null when absent.",
  }),
  notes: Schema.NullOr(Schema.String).annotate({
    description: "Internal team notes about this contact; null when empty.",
  }),
  tags: Schema.Array(Schema.String).annotate({
    description: "Normalized lowercase audience tags attached to this contact.",
  }),
  isSubscribed: Schema.Boolean.annotate({
    description: "Opt-in consent flag for outbound broadcasts and proactive messaging.",
  }),
  channels: Schema.Array(ContactChannelSchema).annotate({
    description: "Cross-channel platform identities linked to this contact.",
  }),
  fields: Schema.Record(Schema.String, CustomFieldValueSchema).annotate({
    description: "Custom field values keyed by workspace field `slug`.",
  }),
  lastInteractionAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "Most recent messaging or inbox interaction timestamp; null if none yet.",
  }),
  createdAt: Schema.DateTimeUtc.annotate({ description: "When the contact record was created." }),
  updatedAt: Schema.DateTimeUtc.annotate({
    description: "When the contact record was last updated.",
  }),
}).annotate({
  identifier: "Contact",
  description:
    "A cross-channel audience contact with tags, consent state, channels, and custom field values.",
});

export const ContactListResponseSchema = Schema.Struct({
  items: Schema.Array(ContactSchema).annotateKey({
    description:
      "Contacts ordered by most recent interaction (`lastInteractionAt` / `createdAt` descending).",
  }),
  nextCursor,
}).annotate({
  identifier: "ContactListResponse",
  description: "One page of workspace contacts.",
});

export const ContactAutocompleteResponseSchema = Schema.Struct({
  items: Schema.Array(ContactSchema).annotateKey({
    description: "Matching contacts for autocomplete.",
  }),
}).annotate({
  identifier: "ContactAutocompleteResponse",
  description: "Typeahead contact matches.",
});

export const ContactChannelsResponseSchema = Schema.Struct({
  contactId: Schema.String.annotate({ description: "Peal contact identifier." }),
  items: Schema.Array(ContactChannelSchema).annotateKey({
    description: "Cross-channel identities linked to this contact.",
  }),
}).annotate({
  identifier: "ContactChannelsResponse",
  description: "All cross-channel platform identities linked to one contact.",
});

export const ContactListQuerySchema = Schema.Struct({
  ...pageQuery(maxContactPageSize),
  search: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description:
        "Case-insensitive search across display name, email, phone, tags, and channel handles.",
    }),
  ),
  tag: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(100)).annotate({
      description: "Filter by one tag name.",
    }),
  ),
  tags: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048)).annotate({
      description:
        "Comma-separated list of tags (matches contacts having at least one listed tag).",
    }),
  ),
  platform: InboxPlatformSchema.pipe(Schema.optionalKey).annotateKey({
    description: "Filter to contacts having a linked identity on this platform.",
  }),
  isSubscribed: Schema.Literals(["true", "false"]).pipe(Schema.optionalKey).annotateKey({
    description: "Filter by subscription/opt-in state (`true` or `false`).",
  }),
});

export const ContactAutocompleteQuerySchema = Schema.Struct({
  q: Schema.String.check(Schema.isMaxLength(200)).annotate({
    description: "Search prefix or substring matched against name, email, phone, and handles.",
  }),
  limit: Schema.optionalKey(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(maxAutocompleteLimit),
    ).annotate({ description: "Maximum results to return (1–25, defaults to 10)." }),
  ),
});

export const CreateContactBodySchema = Schema.Struct({
  displayName: Schema.String.check(Schema.isMaxLength(200)).pipe(Schema.NullOr, Schema.optionalKey),
  email: Schema.String.check(Schema.isMaxLength(320)).pipe(Schema.NullOr, Schema.optionalKey),
  phone: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
  notes: Schema.String.check(Schema.isMaxLength(4000)).pipe(Schema.NullOr, Schema.optionalKey),
  tags: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.Array, Schema.optionalKey),
  isSubscribed: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Initial subscription/opt-in state; defaults to `true`.",
    }),
  ),
  channels: ContactChannelInputSchema.pipe(Schema.Array, Schema.optionalKey),
  fields: Schema.optionalKey(Schema.Record(Schema.String, CustomFieldValueSchema)),
}).annotate({
  identifier: "CreateContactBody",
  description: "Fields for creating a workspace contact.",
});

export const UpdateContactBodySchema = Schema.Struct({
  displayName: Schema.String.check(Schema.isMaxLength(200)).pipe(Schema.NullOr, Schema.optionalKey),
  email: Schema.String.check(Schema.isMaxLength(320)).pipe(Schema.NullOr, Schema.optionalKey),
  phone: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
  notes: Schema.String.check(Schema.isMaxLength(4000)).pipe(Schema.NullOr, Schema.optionalKey),
  tags: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.Array, Schema.optionalKey),
  isSubscribed: Schema.optionalKey(Schema.Boolean),
}).annotate({
  identifier: "UpdateContactBody",
  description: "Partial fields to update on a contact.",
});

export const BulkContactsBodySchema = Schema.Struct({
  contactIds: Schema.Array(Schema.String)
    .check(Schema.isMinLength(1), Schema.isMaxLength(200))
    .annotate({
      description: "Contact identifiers in this workspace to apply the bulk action to (1–200).",
    }),
  action: Schema.Literals(["addTags", "removeTags", "setSubscribed", "delete"]).annotateKey({
    description: "Bulk operation: `addTags`, `removeTags`, `setSubscribed`, or `delete`.",
  }),
  tags: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.Array,
    Schema.annotate({ description: "Required when `action` is `addTags` or `removeTags`." }),
    Schema.optionalKey,
  ),
  isSubscribed: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Required when `action` is `setSubscribed`." }),
  ),
}).annotate({
  identifier: "BulkContactsBody",
  description: "Bulk tag, subscription, or delete operation over up to 200 contacts.",
});

export const BulkContactsResponseSchema = Schema.Struct({
  affected: Schema.Int.annotate({
    description: "Number of contacts in this workspace affected by the operation.",
  }),
}).annotate({
  identifier: "BulkContactsResponse",
  description: "Result of a bulk contacts operation.",
});

export const SetContactFieldBodySchema = Schema.Struct({
  value: CustomFieldValueSchema.annotateKey({
    description:
      "Value to store for this contact's custom field (validated against the field definition's type).",
  }),
}).annotate({
  identifier: "SetContactFieldBody",
  description: "Value payload for setting one custom field on a contact.",
});

export const CustomFieldSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Peal custom field definition identifier." }),
  name: Schema.String.annotate({ description: "Human-readable label shown in forms and tables." }),
  slug: Schema.String.annotate({
    description: "Unique lowercase slug within the workspace (`[a-z0-9_]+`).",
  }),
  type: CustomFieldTypeSchema.annotateKey({
    description: "Value type enforced when setting this field on a contact.",
  }),
  description: Schema.NullOr(Schema.String).annotate({
    description: "Optional description explaining what this field captures.",
  }),
  options: Schema.Array(Schema.String).annotate({
    description: "Allowed option values when `type` is `select`; empty array otherwise.",
  }),
  createdAt: Schema.DateTimeUtc.annotate({ description: "When the definition was created." }),
  updatedAt: Schema.DateTimeUtc.annotate({ description: "When the definition was last modified." }),
}).annotate({
  identifier: "CustomField",
  description: "A workspace-level custom field definition for CRM contacts.",
});

export const CustomFieldListResponseSchema = Schema.Struct({
  items: Schema.Array(CustomFieldSchema).annotateKey({
    description: "Workspace custom field definitions ordered by slug.",
  }),
}).annotate({
  identifier: "CustomFieldListResponse",
  description: "All custom field definitions configured for the workspace.",
});

export const CreateCustomFieldBodySchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
    description: "Human-readable name of the field (1–100 chars).",
  }),
  slug: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(64),
    Schema.isPattern(/^[a-z][a-z0-9_]*$/u),
  ).annotate({ description: "Unique lowercase slug (`^[a-z][a-z0-9_]{0,63}$`)." }),
  type: CustomFieldTypeSchema.annotateKey({
    description: "Value type enforced for this field.",
  }),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  options: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).pipe(
    Schema.Array,
    Schema.annotate({ description: "Allowed options when `type` is `select`." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CreateCustomFieldBody",
  description: "Schema for defining a new workspace custom field.",
});

export const UpdateCustomFieldBodySchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  options: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "UpdateCustomFieldBody",
  description: "Fields to update on an existing custom field definition.",
});

const contactParams = {
  contactId: Schema.String.annotate({ description: "The Peal contact identifier." }),
};

const contactFieldParams = {
  ...contactParams,
  slug: Schema.String.annotate({ description: "The workspace custom field slug." }),
};

const customFieldParams = {
  fieldId: Schema.String.annotate({ description: "The custom field definition identifier." }),
};

/**
 * The contacts CRM group (`/api/v1/contacts`).
 */
export class ContactsGroup extends HttpApiGroup.make("contacts")
  .add(
    HttpApiEndpoint.get("list", "/api/v1/contacts", {
      headers: workspaceHeaders,
      query: ContactListQuerySchema,
      success: ContactListResponseSchema,
      error: [InvalidCursor, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List contacts",
        description:
          "Lists workspace contacts with cross-channel identities, tags, consent state (`isSubscribed`), custom fields, and search/tag/platform filtering. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/v1/contacts", {
      headers: commandHeaders,
      payload: CreateContactBodySchema,
      success: ContactSchema,
      error: [InvalidRequest, CustomFieldNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a contact",
        description:
          "Creates a new CRM contact with optional tags, opt-in state, linked channel identities, and custom field values. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("autocomplete", "/api/v1/contacts/autocomplete", {
      headers: workspaceHeaders,
      query: ContactAutocompleteQuerySchema,
      success: ContactAutocompleteResponseSchema,
      error: [...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Autocomplete contacts",
        description:
          "Fast typeahead search over workspace contacts by display name, email, phone, tags, or channel handles. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("bulk", "/api/v1/contacts/bulk", {
      headers: commandHeaders,
      payload: BulkContactsBodySchema,
      success: BulkContactsResponseSchema,
      error: [InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Bulk update or delete contacts",
        description:
          "Applies a bulk operation (`addTags`, `removeTags`, `setSubscribed`, or `delete`) to up to 200 workspace contacts at once. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/v1/contacts/:contactId", {
      headers: workspaceHeaders,
      params: contactParams,
      success: ContactSchema,
      error: [ContactNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a contact",
        description:
          "Returns one workspace contact with its cross-channel identities, tags, consent state, and custom field values. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/v1/contacts/:contactId", {
      headers: commandHeaders,
      params: contactParams,
      payload: UpdateContactBodySchema,
      success: ContactSchema,
      error: [ContactNotFound, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a contact",
        description:
          "Updates a contact's profile fields, tags, notes, or `isSubscribed` consent state. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/v1/contacts/:contactId", {
      headers: commandHeaders,
      params: contactParams,
      success: HttpApiSchema.NoContent,
      error: [ContactNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a contact",
        description:
          "Deletes a contact, its linked channel references, and its custom field values from the workspace. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("channels", "/api/v1/contacts/:contactId/channels", {
      headers: workspaceHeaders,
      params: contactParams,
      success: ContactChannelsResponseSchema,
      error: [ContactNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List a contact's linked channels",
        description:
          "Returns all cross-channel platform identities linked to this contact. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setField", "/api/v1/contacts/:contactId/fields/:slug", {
      headers: commandHeaders,
      params: contactFieldParams,
      payload: SetContactFieldBodySchema,
      success: ContactSchema,
      error: [ContactNotFound, CustomFieldNotFound, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Set a contact custom field value",
        description:
          "Sets a typed custom field value on a contact, validating against the workspace's field definition. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteField", "/api/v1/contacts/:contactId/fields/:slug", {
      headers: commandHeaders,
      params: contactFieldParams,
      success: ContactSchema,
      error: [ContactNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a contact custom field value",
        description: "Removes a custom field value from a contact. Needs `inbox:reply`.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Manage cross-channel inbox contacts, audience tags, subscription consent (`isSubscribed`), linked identities, and per-contact custom field values.",
      externalDocs: docsLink("/peal-api/inbox#contacts-broadcasts", "Contacts CRM API"),
      override: tagLabel("Contacts"),
    }),
  ) {}

/**
 * The workspace custom field definitions group (`/api/v1/custom-fields`).
 */
export class CustomFieldsGroup extends HttpApiGroup.make("customFields")
  .add(
    HttpApiEndpoint.get("list", "/api/v1/custom-fields", {
      headers: workspaceHeaders,
      success: CustomFieldListResponseSchema,
      error: [...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List custom field definitions",
        description:
          "Lists all CRM custom field definitions configured in the workspace. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/v1/custom-fields", {
      headers: commandHeaders,
      payload: CreateCustomFieldBodySchema,
      success: CustomFieldSchema,
      error: [CustomFieldSlugExists, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a custom field definition",
        description:
          "Creates a workspace custom field definition (`text`, `number`, `boolean`, `date`, or `select`). Slugs must be unique per workspace. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/v1/custom-fields/:fieldId", {
      headers: commandHeaders,
      params: customFieldParams,
      payload: UpdateCustomFieldBodySchema,
      success: CustomFieldSchema,
      error: [CustomFieldNotFound, InvalidRequest, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a custom field definition",
        description:
          "Updates a workspace custom field definition's label, description, or select options. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/v1/custom-fields/:fieldId", {
      headers: commandHeaders,
      params: customFieldParams,
      success: HttpApiSchema.NoContent,
      error: [CustomFieldNotFound, ...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a custom field definition",
        description:
          "Deletes a custom field definition and clears all stored values for that field across the workspace's contacts. Needs `inbox:reply`.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description: "Define and manage typed custom fields for workspace CRM contacts.",
      externalDocs: docsLink("/peal-api/inbox#contacts-broadcasts", "Custom fields API"),
      override: tagLabel("Custom fields"),
    }),
  ) {}
