import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  EnrollmentNotFound,
  IdempotencyKeyReused,
  InvalidSequenceSpec,
  SequenceNotActive,
  SequenceNotFound,
  VersionConflict,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageQuery } from "./Page.ts";

// Timed Drip Sequences API (`/api/v1/sequences`), also surfaced in `/api/v1/automations?kind=sequence`.

export const defaultSequencesPageSize = 30;
export const maxSequencesPageSize = 100;

export const SequenceStatusSchema = Schema.Literals(["draft", "active", "paused"]).annotate({
  identifier: "SequenceStatus",
  description: "Lifecycle status of a drip sequence.",
});

export const SequenceStopConditionSchema = Schema.Literals([
  "reply",
  "tag_added",
  "unsubscribe",
]).annotate({
  identifier: "SequenceStopCondition",
  description: "Event condition that automatically stops an active enrollment.",
});

export const WhatsAppTemplatePayloadSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  language: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(16)),
  parameters: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(500))).check(Schema.isMaxLength(20)),
  ),
}).annotate({ identifier: "WhatsAppTemplatePayload" });

export const SequenceStepInputSchema = Schema.Struct({
  after: Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  channel: Schema.optionalKey(Schema.Literals(["dm", "whatsapp_template"])),
  text: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000))),
  mediaUrls: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048))).check(
      Schema.isMaxLength(10),
    ),
  ),
  template: Schema.optionalKey(WhatsAppTemplatePayloadSchema),
  tag: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
}).annotate({ identifier: "SequenceStepInput" });

export const SequenceSpecInputSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  socialAccountId: Schema.String.check(Schema.isMaxLength(160)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  platform: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
  stopOn: Schema.optionalKey(
    Schema.Array(SequenceStopConditionSchema).check(Schema.isMaxLength(10)),
  ),
  steps: Schema.Array(SequenceStepInputSchema).check(Schema.isMinLength(1), Schema.isMaxLength(30)),
}).annotate({ identifier: "SequenceSpecInput" });

export const CreateSequenceBodySchema = Schema.Struct({
  ...SequenceSpecInputSchema.fields,
  activate: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "CreateSequenceBody" });

export const SequenceSummarySchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  status: SequenceStatusSchema,
  version: Schema.Int,
  socialAccountId: Schema.NullOr(Schema.String),
  platform: Schema.NullOr(Schema.String),
  stopOn: Schema.Array(SequenceStopConditionSchema),
  steps: Schema.Array(SequenceStepInputSchema),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "SequenceSummary" });

export const SequencePageSchema = Schema.Struct({
  items: Schema.Array(SequenceSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "SequencePage" });

export const EnrollmentStatusSchema = Schema.Literals(["active", "completed", "stopped"]).annotate({
  identifier: "EnrollmentStatus",
  description: "Current state of a contact's enrollment in a drip sequence.",
});

export const EnrollContactBodySchema = Schema.Struct({
  contactId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  socialAccountId: Schema.String.check(Schema.isMaxLength(160)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  conversationId: Schema.String.check(Schema.isMaxLength(160)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  platform: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "EnrollContactBody" });

export const EnrollmentSummarySchema = Schema.Struct({
  id: Schema.String,
  sequenceId: Schema.String,
  contactId: Schema.String,
  socialAccountId: Schema.NullOr(Schema.String),
  conversationId: Schema.NullOr(Schema.String),
  platform: Schema.NullOr(Schema.String),
  status: EnrollmentStatusSchema,
  currentStepIndex: Schema.Int,
  totalSteps: Schema.Int,
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
  stopReason: Schema.NullOr(Schema.String),
  enrolledAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "EnrollmentSummary" });

export const EnrollmentPageSchema = Schema.Struct({
  items: Schema.Array(EnrollmentSummarySchema),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "EnrollmentPage" });

const ifMatchHeaders = {
  ...commandHeaders,
  "if-match": Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(64)).annotate({
      description:
        'Optional optimistic concurrency version guard (e.g. `"2"` or `2`). Returns `412 VersionConflict` if stale.',
    }),
  ),
};

export class SequencesGroup extends HttpApiGroup.make("sequences")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        status: Schema.optionalKey(SequenceStatusSchema),
        ...pageQuery(maxSequencesPageSize),
      },
      success: SequencePageSchema,
      error: [...workspaceErrors],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List drip sequences",
        description:
          "Returns timed contact drip sequences in the workspace, newest first. Also surfaced under `GET /api/v1/automations?kind=sequence`. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateSequenceBodySchema,
      success: SequenceSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, InvalidSequenceSpec, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a drip sequence",
        description:
          "Creates a timed contact drip sequence with `after` offsets (`0m`, `1d`, ...), stop conditions (`reply`), and optional WhatsApp approved templates. Always rejects `HUMAN_AGENT` tags. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:sequenceId", {
      headers: workspaceHeaders,
      params: { sequenceId: Schema.String },
      success: SequenceSummarySchema,
      error: [...workspaceErrors, SequenceNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a drip sequence",
        description:
          "Returns a single drip sequence's steps, stop conditions, status, and version. Needs automations:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:sequenceId", {
      headers: ifMatchHeaders,
      params: { sequenceId: Schema.String },
      payload: SequenceSpecInputSchema,
      success: SequenceSummarySchema,
      error: [...workspaceErrors, SequenceNotFound, VersionConflict, InvalidSequenceSpec],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a drip sequence",
        description:
          "Updates a drip sequence's timed steps and stop conditions. Supports optimistic concurrency via `If-Match`. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:sequenceId", {
      headers: commandHeaders,
      params: { sequenceId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, SequenceNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a drip sequence",
        description: "Deletes a drip sequence from the workspace. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("activate", "/:sequenceId/activate", {
      headers: commandHeaders,
      params: { sequenceId: Schema.String },
      success: SequenceSummarySchema,
      error: [...workspaceErrors, SequenceNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Activate a drip sequence",
        description:
          "Activates a draft or paused drip sequence so contacts can be enrolled and timed steps execute. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:sequenceId/pause", {
      headers: commandHeaders,
      params: { sequenceId: Schema.String },
      success: SequenceSummarySchema,
      error: [...workspaceErrors, SequenceNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pause a drip sequence",
        description:
          "Pauses an active drip sequence without deleting existing enrollments. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("enroll", "/:sequenceId/enroll", {
      headers: commandHeaders,
      params: { sequenceId: Schema.String },
      payload: EnrollContactBodySchema,
      success: EnrollmentSummarySchema.pipe(HttpApiSchema.status(201)),
      error: [...workspaceErrors, SequenceNotFound, SequenceNotActive],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Enroll a contact in a drip sequence",
        description:
          "Enrolls a contact into an active drip sequence (idempotent if already actively enrolled). Schedules step 0 according to its `after` offset. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("unenroll", "/:sequenceId/enroll/:contactId", {
      headers: commandHeaders,
      params: { sequenceId: Schema.String, contactId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, SequenceNotFound, EnrollmentNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Unenroll a contact from a drip sequence",
        description:
          "Stops an active contact enrollment so no further timed steps are sent. Needs automations:manage.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listEnrollments", "/:sequenceId/enrollments", {
      headers: workspaceHeaders,
      params: { sequenceId: Schema.String },
      query: {
        status: Schema.optionalKey(EnrollmentStatusSchema),
        ...pageQuery(maxSequencesPageSize),
      },
      success: EnrollmentPageSchema,
      error: [...workspaceErrors, SequenceNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List sequence enrollments",
        description:
          "Returns contacts enrolled in this drip sequence, filterable by enrollment status. Needs automations:read.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Timed contact drip sequences with relative step offsets (`0m`, `1d`), reply stop conditions, 24h platform window compliance, and WhatsApp template support.",
      externalDocs: docsLink("/peal-api/automations#sequences", "Drip sequences reference"),
      override: tagLabel("Sequences"),
    }),
  )
  .prefix("/api/v1/sequences") {}
