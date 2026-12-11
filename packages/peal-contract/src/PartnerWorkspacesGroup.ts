import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  errorEnvelope,
  Forbidden,
  IdempotencyKeyReused,
  InvalidCursor,
  Unauthenticated,
  workspaceHeaders,
} from "./Errors.ts";
import { pageOf, pageQuery } from "./Page.ts";

/** Default and maximum page sizes for `GET /api/v1/partner/workspaces`. */
export const defaultPartnerWorkspacePageSize = 50;
export const maxPartnerWorkspacePageSize = 100;

// Customer workspaces owned by a partner account: `/api/v1/partner/workspaces`.
// Authenticated with a partner key (`peal_partner_...`); does not require
// `Peal-Workspace` because each operation acts on the partner's own tenant list.

/** The partner already owns a customer workspace with this `externalId`. */
export class ExternalIdInUse extends Schema.TaggedError<
  ExternalIdInUse,
  { readonly brand: unique symbol }
>()(
  "ExternalIdInUse",
  { ...errorEnvelope, workspaceId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "A customer workspace with this `externalId` already exists (`workspaceId`). Call `GET /api/v1/partner/workspaces` to list your workspaces.",
  },
) {}

/** Another workspace already uses this URL slug. */
export class SlugInUse extends Schema.TaggedError<SlugInUse, { readonly brand: unique symbol }>()(
  "SlugInUse",
  { ...errorEnvelope },
  {
    httpApiStatus: 409,
    description:
      "A workspace with this slug already exists. Choose a different slug or omit `slug` to generate one automatically.",
  },
) {}

/** The partner does not own a customer workspace with this id. */
export class CustomerWorkspaceNotFound extends Schema.TaggedError<
  CustomerWorkspaceNotFound,
  { readonly brand: unique symbol }
>()(
  "CustomerWorkspaceNotFound",
  { ...errorEnvelope, workspaceId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 404,
    description: "No customer workspace with this id belongs to this partner account.",
  },
) {}

/** One customer workspace owned by a partner account. */
export const PartnerWorkspaceSchema = Schema.Struct({
  id: Schema.String.annotate({
    description:
      "Peal workspace id. Send this in `Peal-Workspace` to act inside this customer's workspace.",
  }),
  externalId: Schema.NullOr(Schema.String).annotate({
    description: "Your own identifier for this customer, if supplied when created.",
  }),
  name: Schema.String.annotate({ description: "Display name of the customer workspace." }),
}).annotate({ identifier: "PartnerWorkspace" });

export const CreatePartnerWorkspaceSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
    description: "Display name for the customer's workspace.",
  }),
  externalId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)).pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Optional unique identifier for this customer in your own database (up to 120 characters). Returned in webhook payloads as `workspaceExternalId`.",
    }),
    Schema.optionalKey,
  ),
  slug: Schema.String.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(48),
    Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u),
  )
    .annotate({
      description:
        "Optional URL-safe slug (lowercase letters, digits, hyphens). Generated automatically from `name` if omitted.",
    })
    .pipe(Schema.optionalKey),
}).annotate({ identifier: "CreatePartnerWorkspace" });

export const OffboardPartnerWorkspaceSchema = Schema.Struct({
  id: Schema.String,
  offboarding: Schema.Boolean.annotate({
    description: "True once offboarding has been accepted and workspace erasure has started.",
  }),
}).annotate({ identifier: "OffboardPartnerWorkspace" });

const workspaceIdParam = { workspaceId: Schema.String };
const partnerErrors = [Unauthenticated, Forbidden] as const;

const docs = OpenApi.annotations({
  description:
    "Create, list, and offboard isolated customer workspaces under your partner account using a partner API key (`peal_partner_...`).",
  externalDocs: docsLink("/peal-api/embedding", "Partner embedding"),
  override: tagLabel("Partner workspaces"),
});

export class PartnerWorkspacesGroup extends HttpApiGroup.make("partnerWorkspaces")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: pageQuery(maxPartnerWorkspacePageSize),
      success: pageOf(PartnerWorkspaceSchema, "PartnerWorkspaceList"),
      error: [...partnerErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List customer workspaces",
        description:
          "Lists customer workspaces owned by the partner key's account, sorted by id, with cursor pagination (`cursor`, `limit` 1–100, default 50). Each item holds its Peal `id`, your `externalId`, and its display `name`. Requires a partner key with `workspaces:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreatePartnerWorkspaceSchema,
      success: PartnerWorkspaceSchema.pipe(HttpApiSchema.status(201)),
      error: [...partnerErrors, ExternalIdInUse, SlugInUse, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a customer workspace",
        description:
          "Creates an isolated customer workspace billed under the partner's home workspace plan. Pass the returned `id` as `Peal-Workspace` on subsequent API calls. Requires a partner key with `workspaces:write`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:workspaceId", {
      headers: commandHeaders,
      params: workspaceIdParam,
      success: OffboardPartnerWorkspaceSchema.pipe(HttpApiSchema.status(202)),
      error: [...partnerErrors, CustomerWorkspaceNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Offboard a customer workspace",
        description:
          "Detaches and erases a customer workspace owned by the partner account (scheduled posts, connected social accounts, media, and webhooks). Requires a partner key with `workspaces:delete`.",
      }),
    ),
  )
  .annotateMerge(docs)
  .prefix("/api/v1/partner/workspaces") {}
