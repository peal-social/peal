import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { OverviewRefusalSchema } from "./overview.ts";
import { PartnerScopeSchema } from "./partner-scope.ts";
import { PermissionSchema } from "./permission.ts";
import { Unauthenticated } from "./unauthenticated.ts";

const uuid = (description: string) =>
  Schema.String.annotate({ format: "uuid" }).annotateKey({ description });

const permissions = (description: string) =>
  Schema.Array(PermissionSchema).annotateKey({ description });

export const CredentialWorkspaceSchema = Schema.Struct({
  id: uuid("The workspace's id."),
  name: Schema.String.annotateKey({ description: "The workspace's name." }),
}).annotate({
  description:
    "A workspace a credential names: its id and its name, nothing of it.",
  identifier: "CredentialWorkspace",
});

export type CredentialWorkspace = typeof CredentialWorkspaceSchema.Type;

export const CredentialBindingSchema = Schema.Union([
  Schema.TaggedStruct("unbound", {}),
  Schema.TaggedStruct("bound", {
    id: uuid("The id of the workspace the token is bound to."),
    name: Schema.String.annotateKey({ description: "The workspace's name." }),
    permissions: permissions(
      "What the token may do there: the member's role, less what the scopes leave out."
    ),
    refused: Schema.NullOr(OverviewRefusalSchema).annotateKey({
      description:
        "Why the workspace refuses the person, who may then do nothing there. Null when it does not.",
    }),
  }),
  Schema.TaggedStruct("left", {
    id: uuid("The id of the workspace the token was bound to."),
  }),
]).annotate({
  description:
    "Which workspace an OAuth client's token acts in. `unbound`: none, as the command line's, and it acts in the person's workspaces as each decides; `bound`: the workspace it was bound to (MCP clients), with what it may do there; `left`: the workspace it was bound to, which the person has left since, so it may do nothing anywhere until the client connects again.",
  identifier: "CredentialBinding",
});

export type CredentialBinding = typeof CredentialBindingSchema.Type;

export const CredentialApplicationSchema = Schema.Struct({
  binding: CredentialBindingSchema.annotateKey({
    description: "Which workspace the token acts in.",
  }),
  clientId: Schema.String.annotateKey({
    description: "The OAuth client's `client_id`.",
  }),
  scopes: Schema.Array(Schema.String).annotateKey({
    description: "The scopes the person allowed the client.",
  }),
}).annotate({
  description:
    "The OAuth client a token was issued to, with what the person allowed it.",
  identifier: "CredentialApplication",
});

export type CredentialApplication = typeof CredentialApplicationSchema.Type;

export const CredentialPartnerSchema = Schema.Struct({
  id: uuid("The partner account's id."),
  name: Schema.String.annotateKey({
    description: "The partner account's name.",
  }),
}).annotate({
  description: "The partner account a partner key belongs to.",
  identifier: "CredentialPartner",
});

export type CredentialPartner = typeof CredentialPartnerSchema.Type;

const keyExpiresAt = Schema.NullOr(InstantSchema).annotateKey({
  description:
    "When the key stops working, in UTC (ISO 8601). Null for a key that works until it is revoked.",
});

const keyStart = "The key's first characters, to tell keys apart.";

export const CredentialSchema = Schema.Union([
  Schema.TaggedStruct("user", {
    application: Schema.NullOr(CredentialApplicationSchema).annotateKey({
      description:
        "The OAuth client the token was issued to. Null in a session of the person's own.",
    }),
    impersonatedBy: Schema.NullOr(
      Schema.String.annotate({ format: "uuid" })
    ).annotateKey({
      description:
        "The user id of the staff member acting as the person, in a session they opened as them. Null otherwise.",
    }),
    userId: uuid("The person's user id."),
  }),
  Schema.TaggedStruct("apiKey", {
    expiresAt: keyExpiresAt,
    id: uuid("The key's id."),
    name: Schema.String.annotateKey({ description: "The key's name." }),
    permissions: permissions("What the key may do in its workspace."),
    start: Schema.NullOr(Schema.String).annotateKey({
      description: `${keyStart} Null when none were kept.`,
    }),
    workspace: CredentialWorkspaceSchema.annotateKey({
      description: "The workspace the key belongs to.",
    }),
  }),
  Schema.TaggedStruct("partnerKey", {
    expiresAt: keyExpiresAt,
    id: uuid("The key's id."),
    name: Schema.String.annotateKey({ description: "The key's name." }),
    partner: CredentialPartnerSchema.annotateKey({
      description: "The partner account the key belongs to.",
    }),
    permissions: permissions(
      "What the key may do in each workspace its partner owns."
    ),
    scopes: Schema.Array(PartnerScopeSchema).annotateKey({
      description: "What the key may do over the partner's workspaces.",
    }),
    start: Schema.String.annotateKey({ description: keyStart }),
  }),
]).annotate({
  description:
    "Who a credential is and what it may do, by its kind: `user`, a person in a session or through an OAuth client (a session names no workspace); `apiKey`, a workspace's API key; `partnerKey`, a partner's key, which names none of the partner's workspaces (`partner.listWorkspaces` lists them). Never the key or the token itself, nor anything a workspace holds beyond its name.",
  identifier: "Credential",
});

export type Credential = typeof CredentialSchema.Type;

export class CredentialApi extends HttpApiGroup.make("credential")
  .add(
    HttpApiEndpoint.get("get", "/api/v1/credential", {
      error: [Forbidden, Unauthenticated],
      success: CredentialSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers who the credential this request sends is and what it may do, whatever its kind: a person's session or an OAuth client's token (`user`, with the staff member acting as the person, if any, and for an OAuth token the client's scopes and its `binding`: no workspace, the workspace it is bound to with its permissions there, or one the person has left), a workspace's API key (`apiKey`: its name, its start, its workspace, its permissions and when it expires) or a partner key (`partnerKey`: its partner, its scopes and the permissions it holds in each workspace the partner owns). Never the key or the token itself. A revoked or expired key answers 401, a suspended account 403, as on every endpoint; a workspace that requires two-step verification does not refuse this answer, which reads none of its data. It counts toward the rate limit as any request does.",
        summary: "Check the credential",
      })
    )
  )
  .middleware(Authentication) {}
