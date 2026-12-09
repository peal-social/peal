import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import { workspaceErrors, workspaceHeaders } from "./Errors.ts";

// The workspace a request acts in, its members, and what its plan uses and
// allows: `/api/v1/workspace`, `/api/v1/members`, `/api/v1/usage`.

export const RoleSchema = Schema.Literals([
  "owner",
  "admin",
  "editor",
  "contributor",
  "viewer",
]).annotate({
  identifier: "Role",
});

export const WorkspaceSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slug: Schema.String,
  /** Whether its members must sign in with two-step verification. */
  twoStepRequired: Schema.Boolean,
}).annotate({ identifier: "Workspace" });

export const MemberSchema = Schema.Struct({ userId: Schema.String, role: RoleSchema }).annotate({
  identifier: "Member",
});

export const MembersSchema = Schema.Struct({ items: Schema.Array(MemberSchema) }).annotate({
  identifier: "Members",
});

export class WorkspaceGroup extends HttpApiGroup.make("workspace")
  .add(
    HttpApiEndpoint.get("get", "/workspace", {
      headers: workspaceHeaders,
      success: WorkspaceSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get the workspace",
        description:
          "Answers the workspace the request acts in: the one its `Peal-Workspace` header names, else the API key's own. Needs member:read, which every role holds.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("members", "/members", {
      headers: workspaceHeaders,
      success: MembersSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the members",
        description:
          "Lists the workspace's members, each user id with their role. Needs member:read, which every role holds.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      externalDocs: docsLink("/peal-creative/workspace", "Workspace"),
      override: tagLabel("Workspace"),
    }),
  )
  .prefix("/api/v1") {}

/** One meter of a month: what was used, and what was billed past what the plan includes. */
export const MeterSchema = Schema.Struct({
  used: Schema.Int,
  billed: Schema.Int,
  /** What `billed` costs, in US dollar cents. */
  chargeCents: Schema.Int,
}).annotate({ identifier: "Meter" });

/** A limit of the plan; null for none. */
const limit = Schema.NullOr(Schema.Int);

export const UsageSchema = Schema.Struct({
  /** The month, `2026-12`, in UTC. */
  month: Schema.String,
  /** Whether this server bills; when it does not, nothing is limited. */
  billing: Schema.Boolean,
  plan: Schema.NullOr(Schema.String),
  /** `free`, `payAsYouGo`, `pastDue` or `legacy`; null where nothing bills. */
  standing: Schema.NullOr(Schema.String),
  meters: Schema.Struct({
    posts: MeterSchema,
    assistantRequests: MeterSchema,
    assistantImages: MeterSchema,
    outboundMessages: MeterSchema,
    managedAds: MeterSchema,
    automationRuns: MeterSchema,
    xApi: MeterSchema,
  }),
  /** What the month's metered use costs past what is included, in US dollar cents. */
  chargeCents: Schema.Int,
  /** The bytes the workspace's files count against its storage. */
  storageBytes: Schema.Int,
  limits: Schema.Struct({
    socialAccounts: limit,
    members: limit,
    postsPerMonth: limit,
    assistantRequestsPerDay: limit,
    storageBytes: limit,
  }),
}).annotate({ identifier: "Usage" });

export class UsageGroup extends HttpApiGroup.make("usage")
  .add(
    HttpApiEndpoint.get("get", "/", {
      headers: workspaceHeaders,
      query: {
        month: Schema.optionalKey(
          Schema.String.check(Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])$/u)).annotate({
            description: "`2026-12`; this month by default.",
          }),
        ),
      },
      success: UsageSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get the usage and limits",
        description:
          "Answers a month's usage of the customer that pays for the workspace, meter by meter, what it costs past what is included, the bytes the workspace's files count, and the plan's limits. Needs billing:read in the workspace that pays.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      externalDocs: docsLink("/peal-creative/workspace/billing", "Plans and billing"),
      override: tagLabel("Usage"),
    }),
  )
  .prefix("/api/v1/usage") {}
