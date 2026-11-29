import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { ApiKeyMakerSchema } from "./api-keys.ts";
import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PartnerAccountsClosed } from "./partner-accounts-closed.ts";
import { PartnerDetailsInvalid } from "./partner-details-invalid.ts";
import { PartnerHealthSchema } from "./partner-health.ts";
import { PartnerKeyNotFound } from "./partner-key-not-found.ts";
import { PartnerNotFound } from "./partner-not-found.ts";
import { PartnerOwnsWorkspaces } from "./partner-owns-workspaces.ts";
import { PartnerScopeSchema } from "./partner-scope.ts";
import {
  CustomerWorkspacePageSchema,
  defaultWorkspacePageSize,
  maxPartnerLogoUrlLength,
  maxPartnerNameLength,
  maxReturnOrigins,
  maxWorkspacePageSize,
  minAccentContrast,
  PartnerSchema,
  PartnerUsageSchema,
  partnerHealthDescription,
  partnerHealthQuery,
  workspaceListQuery,
} from "./partner.ts";
import { PermissionSchema } from "./permission.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

const embedding = docsLink("/developers/embedding", "Embedding Peal");

export const PartnerStandingSchema = Schema.Struct({
  canOpen: Schema.Boolean.annotateKey({
    description:
      "Whether the workspace's people may open a partner account themselves on this server.",
  }),
  partner: Schema.NullOr(PartnerSchema).annotateKey({
    description: "The workspace's partner account. Null when it has none.",
  }),
  usage: Schema.NullOr(PartnerUsageSchema).annotateKey({
    description:
      "What the partner account holds. Null when the workspace has none.",
  }),
}).annotate({
  description:
    "What a workspace's people read of its partner account: the account and what it holds, if it has one, and whether they may open one themselves.",
  identifier: "PartnerStanding",
});

export type PartnerStanding = typeof PartnerStandingSchema.Type;

const partnerName = Schema.String.check(
  Schema.isBetweenLength(1, maxPartnerNameLength)
);

const nameDescription = `The partner's name, which its customers read on the hosted pages: from 1 to ${String(maxPartnerNameLength)} characters.`;

export const OpenPartnerSchema = Schema.Struct({
  name: partnerName.annotateKey({ description: nameDescription }),
}).annotate({
  description: "A new partner account for the workspace.",
  identifier: "OpenPartner",
});

export const PartnerChangeSchema = Schema.Struct({
  // Anything but `#RRGGBB`, up to this length, is refused by the server as
  // `PartnerDetailsInvalid` (`accentColor`).
  accentColor: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(64)))
  ).annotateKey({
    description: `The accent colour, as \`#RRGGBB\`, with at least ${String(minAccentContrast)}:1 contrast against white and against \`#FAFAF9\`. Null removes it.`,
  }),
  logoUrl: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(Schema.isMaxLength(maxPartnerLogoUrlLength))
    )
  ).annotateKey({
    description: `The logo's HTTPS address, ${String(maxPartnerLogoUrlLength)} characters at most, shown from there on the hosted pages. Null removes it.`,
  }),
  name: Schema.optionalKey(partnerName).annotateKey({
    description: nameDescription,
  }),
  returnOrigins: Schema.optionalKey(
    Schema.Array(Schema.String).check(Schema.isMaxLength(maxReturnOrigins))
  ).annotateKey({
    description: `The origins a hosted page may send a customer back to, ${String(maxReturnOrigins)} at most, in place of the whole list. Each is an origin as browsers write it (\`https://app.example.com\`).`,
  }),
}).annotate({
  description:
    "What to change of a partner account: what is left out stays as it is.",
  identifier: "PartnerChange",
});

export type PartnerChange = typeof PartnerChangeSchema.Type;

export const maxPartnerKeyNameLength = 80;

export const PartnerKeySchema = Schema.Struct({
  createdAt: InstantSchema.annotateKey({
    description: "When the key was created, in UTC (ISO 8601).",
  }),
  createdBy: Schema.NullOr(ApiKeyMakerSchema).annotateKey({
    description:
      "The member of the home workspace who made the key. Null once they closed their account or are no longer a member: a partner key stops working once its maker leaves the home workspace or may no longer manage the partner account.",
  }),
  expiresAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the key stops working, in UTC (ISO 8601). Null for a key that works until it is revoked.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The key's id.",
  }),
  name: Schema.String.annotateKey({ description: "The key's name." }),
  permissions: Schema.Array(PermissionSchema).annotateKey({
    description: "What the key may do in each workspace the partner owns.",
  }),
  scopes: Schema.Array(PartnerScopeSchema).annotateKey({
    description: "What the key may do with those workspaces themselves.",
  }),
  start: Schema.String.annotateKey({
    description:
      "The key's first characters, prefix included, to tell keys apart.",
  }),
}).annotate({
  description:
    "A partner key as listed. Never the key itself, which is shown once.",
  identifier: "PartnerKey",
});

export type PartnerKey = typeof PartnerKeySchema.Type;

export const NewPartnerKeySchema = Schema.Struct({
  expiresInDays: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ maximum: 365, minimum: 1 }))
  ).annotateKey({
    description:
      "How many days until the key stops working, from 1 to 365. Left out, it works until it is revoked.",
  }),
  name: Schema.String.check(
    Schema.isBetweenLength(1, maxPartnerKeyNameLength)
  ).annotateKey({
    description: `The key's name, from 1 to ${String(maxPartnerKeyNameLength)} characters.`,
  }),
  permissions: Schema.Array(PermissionSchema).annotateKey({
    description:
      "What the key may do in each workspace the partner owns. Members, invitations, API keys and billing changes are refused (422).",
  }),
  scopes: Schema.Array(PartnerScopeSchema).annotateKey({
    description: "What the key may do with those workspaces themselves.",
  }),
}).annotate({
  description: "A new partner key: its name, what it may do and its lifetime.",
  identifier: "NewPartnerKey",
});

export type NewPartnerKey = typeof NewPartnerKeySchema.Type;

export const CreatedPartnerKeySchema = Schema.Struct({
  key: Schema.String.annotateKey({
    description:
      "The secret, shown this once: send it as `Authorization: Bearer <key>`.",
  }),
  partnerKey: PartnerKeySchema.annotateKey({
    description: "The key, as listed.",
  }),
}).annotate({
  description: "A new partner key, with its secret, which is shown this once.",
  identifier: "CreatedPartnerKey",
});

/**
 * The permissions a partner key may be given in the workspaces its partner
 * owns. The server's list (src/workspace/domain/partner-key.ts) is the
 * source; a test keeps the two equal.
 */
export const partnerKeyPermissions = [
  "activity:read",
  "analytics:read",
  "assistant:use",
  "assistant:configure",
  "billing:read",
  "channel:read",
  "channel:connect",
  "channel:disconnect",
  "engagement:read",
  "engagement:reply",
  "media:read",
  "media:upload",
  "media:delete",
  "post:read",
  "post:create",
  "post:update",
  "post:delete",
  "post:schedule",
  "post:approve",
  "post:publish",
  "webhook:read",
  "webhook:manage",
] as const satisfies readonly (typeof PermissionSchema.Type)[];

const inPerson = "a signed-in member rather than an API key or an OAuth client";

/**
 * A workspace's partner account, for the people of that workspace: opening
 * it, what its customers see of it, where hosted pages may send them back,
 * its keys, and the workspaces it owns.
 */
export class PartnerAccountApi extends HttpApiGroup.make("partner.account")
  .add(
    HttpApiEndpoint.get("get", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: PartnerStandingSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "The workspace's partner account and what it holds, null when it has none, and whether its people may open one themselves on this server (`canOpen`). Needs partner:read.",
        summary: "Read the workspace's partner account",
      })
    ),
    HttpApiEndpoint.post("open", "/", {
      error: [Forbidden, PartnerAccountsClosed, PartnerDetailsInvalid],
      headers: workspaceHeaders,

      payload: OpenPartnerSchema,
      success: PartnerSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Opens a partner account for the workspace, which becomes its home workspace, under the name its customers will read; answers the one it has when it has one. On a server that opens partner accounts through its staff only, answers 403 \`PartnerAccountsClosed\`. Needs partner:manage, and ${inPerson}.`,
        externalDocs: embedding,
        summary: "Open a partner account",
      })
    ),
    HttpApiEndpoint.patch("update", "/", {
      error: [Forbidden, PartnerNotFound, PartnerDetailsInvalid],
      headers: workspaceHeaders,

      payload: PartnerChangeSchema,
      success: PartnerSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Changes the partner account's name, its logo (an HTTPS URL, shown from that address on the hosted pages; null removes it), its accent colour (\`#RRGGBB\`, drawn as a line beside the logo on the hosted pages, with at least ${minAccentContrast}:1 contrast against white and against Peal's page background \`#FAFAF9\`, so it is seen on Peal's light pages; null removes it) or its return origins: what is left out stays as it is. \`returnOrigins\` replaces the whole list, ${maxReturnOrigins} at most: each is an origin as browsers write it (\`https://app.example.com\`: HTTPS, or HTTP on this machine alone, with nothing after the host and port). A hosted page sends a customer back only to an address whose origin is one of these, exactly. Needs partner:manage, and ${inPerson}.`,
        externalDocs: embedding,
        summary: "Change the partner account",
      })
    ),
    HttpApiEndpoint.delete("close", "/", {
      error: [Forbidden, PartnerNotFound, PartnerOwnsWorkspaces],
      headers: workspaceHeaders,

      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Closes the workspace's partner account: its keys stop working at once. Refused while it owns workspaces (409 \`PartnerOwnsWorkspaces\`): delete each through the partner API first. Needs partner:manage, and ${inPerson}.`,
        summary: "Close the partner account",
      })
    ),
    HttpApiEndpoint.get("listKeys", "/keys", {
      error: [Forbidden, PartnerNotFound],
      headers: workspaceHeaders,

      success: Schema.Array(PartnerKeySchema),
    }).annotateMerge(
      OpenApi.annotations({
        description: "Lists the partner account's keys. Needs partner:read.",
        summary: "List partner keys",
      })
    ),
    HttpApiEndpoint.post("createKey", "/keys", {
      error: [Forbidden, PartnerNotFound, PartnerDetailsInvalid],
      headers: workspaceHeaders,

      payload: NewPartnerKeySchema,
      success: CreatedPartnerKeySchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Creates a partner key, and answers with the key itself, which is not shown again. It acts in every workspace the partner owns, with \`permissions\` (what a product does for its customers: channels, media, posts, analytics, the writing assistant, webhooks, reading the plan's usage; never members, invitations, API keys or billing changes, which answer 422), and on those workspaces themselves with \`scopes\`. It never acts in the home workspace, nor in any workspace the partner does not own. Needs partner:manage, and ${inPerson}: keys cannot create keys. The key is the caller's: it stops working once they leave the home workspace, are removed or close their account, and once their role no longer holds partner:manage.`,
        externalDocs: embedding,
        summary: "Create a partner key",
      })
    ),
    HttpApiEndpoint.delete("revokeKey", "/keys/:partnerKeyId", {
      error: [Forbidden, PartnerNotFound, PartnerKeyNotFound],
      headers: workspaceHeaders,
      params: {
        partnerKeyId: Schema.String.annotate({
          description:
            "The key's id, as `partner.account.listKeys` answers it.",
          format: "uuid",
        }),
      },
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Revokes a partner key: it stops working at once. Needs partner:manage.",
        summary: "Revoke a partner key",
      })
    ),
    HttpApiEndpoint.get("overview", "/overview", {
      error: [Forbidden, PartnerNotFound, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: partnerHealthQuery,
      success: PartnerHealthSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `${partnerHealthDescription} For the home workspace's people: each section only where the caller holds its permission in the home workspace (\`channel:read\`, \`post:read\`, \`engagement:read\`), as the overview across their workspaces gives it, so staff acting as a member read no inbox; \`mayApprove\` is always false, as they are members of no customer's workspace. Needs partner:read.`,
        summary: "See which of the partner's customers need attention",
      })
    ),
    HttpApiEndpoint.get("listWorkspaces", "/workspaces", {
      error: [Forbidden, PartnerNotFound, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: workspaceListQuery,
      success: CustomerWorkspacePageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspaces the partner account owns, newest first, each with the number of channels connected in it, ${defaultWorkspacePageSize} a page unless \`limit\` (at most ${maxWorkspacePageSize}) says otherwise, with the filters and the paging of the partner API's list. Needs partner:read.`,
        summary: "List the partner account's workspaces",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/partner/account") {}
