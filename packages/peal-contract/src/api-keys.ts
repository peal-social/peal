import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { ApiKeyNotFound } from "./api-key-not-found.ts";
import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PermissionSchema } from "./permission.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

export const ApiKeyMakerSchema = Schema.Struct({
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The member's user id.",
  }),
  name: Schema.String.annotateKey({
    description: "The name the member goes by.",
  }),
}).annotate({
  description: "The member who made an API key.",
  identifier: "ApiKeyMaker",
});

export type ApiKeyMaker = typeof ApiKeyMakerSchema.Type;

export const ApiKeySchema = Schema.Struct({
  createdAt: InstantSchema.annotateKey({
    description: "When the key was created, in UTC (ISO 8601).",
  }),
  createdBy: Schema.NullOr(ApiKeyMakerSchema).annotateKey({
    description:
      "The member who made the key. Null for a key made before Peal recorded who made each key, or whose maker is no longer a member: a member's keys stop working once they leave the workspace.",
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
    description: "What the key may do.",
  }),
  start: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The key's first characters, prefix included, to tell keys apart. Null when none were kept.",
  }),
}).annotate({
  description:
    "An API key as listed. Never the key itself, which is shown once.",
  identifier: "ApiKey",
});

export type ApiKey = typeof ApiKeySchema.Type;

export const NewApiKeySchema = Schema.Struct({
  expiresInDays: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ maximum: 365, minimum: 1 }))
  ).annotateKey({
    description:
      "How many days until the key stops working, from 1 to 365. Left out, it works until it is revoked.",
  }),
  name: Schema.String.check(Schema.isBetweenLength(1, 32)).annotateKey({
    description: "The key's name, from 1 to 32 characters.",
  }),
  permissions: Schema.NonEmptyArray(PermissionSchema).annotateKey({
    description:
      "What the key may do: one permission at least, and at most what the member creating it may do.",
  }),
}).annotate({
  description: "A new API key: its name, its permissions and its lifetime.",
  identifier: "NewApiKey",
});

export type NewApiKey = typeof NewApiKeySchema.Type;

export const CreatedApiKeySchema = Schema.Struct({
  apiKey: ApiKeySchema.annotateKey({ description: "The key, as listed." }),
  key: Schema.String.annotateKey({
    description:
      "The secret, shown this once: send it as `Authorization: Bearer <key>`.",
  }),
}).annotate({
  description: "A new API key, with its secret, which is shown this once.",
  identifier: "CreatedApiKey",
});

/** A workspace's API keys, for scripts and integrations. */
export class ApiKeysApi extends HttpApiGroup.make("workspace.apiKeys")
  .add(
    HttpApiEndpoint.post("create", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      payload: NewApiKeySchema,
      success: CreatedApiKeySchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Creates an API key for the workspace with some of the caller's permissions, and answers with the key itself, which is not shown again. Needs apiKey:create, and a signed-in member: API keys cannot create keys. The key is the caller's: it stops working once they leave the workspace, are removed or close their account, and once their role no longer holds one of its permissions.",
        externalDocs: docsLink("/guides/workspace", "Workspace settings"),
        summary: "Create an API key",
      })
    ),
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(ApiKeySchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the workspace's API keys, with the member who made each. Needs apiKey:read.",
        externalDocs: docsLink("/guides/workspace", "Workspace settings"),
        summary: "List API keys",
      })
    ),
    HttpApiEndpoint.delete("revoke", "/:apiKeyId", {
      error: [Forbidden, ApiKeyNotFound],
      headers: workspaceHeaders,
      params: {
        apiKeyId: Schema.String.annotate({
          description: "The key's id, as `workspace.apiKeys.list` answers it.",
          format: "uuid",
        }),
      },
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Revokes an API key of the workspace: it stops working at once. Needs apiKey:delete.",
        summary: "Revoke an API key",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/workspace/api-keys") {}
