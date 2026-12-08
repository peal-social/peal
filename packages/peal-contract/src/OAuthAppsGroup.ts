import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  errorEnvelope,
  PlatformNotSupported,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";

/** No BYO OAuth app with this id exists in the workspace. */
export class OAuthAppNotFound extends Schema.TaggedError<OAuthAppNotFound>()(
  "OAuthAppNotFound",
  { ...errorEnvelope, oauthAppId: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 404,
    description: "No custom OAuth application with this id exists in this workspace.",
  },
) {}

/** Metadata for a workspace's bring-your-own OAuth application. Never contains `clientSecret`. */
export const OAuthAppSchema = Schema.Struct({
  id: Schema.String,
  /** Platform this OAuth application is registered with (e.g. `youtube`, `pinterest`, `slack`, `x`, `linkedin`). */
  platform: Schema.String,
  /** Display label for this OAuth application in the workspace. */
  name: Schema.String,
  /** Public OAuth client identifier. */
  clientId: Schema.String,
  /** Optional default OAuth callback URL registered on the app; null uses Peal's callback URL unless overridden at connect time. */
  redirectUri: Schema.NullOr(Schema.String),
  /** Optional default OAuth scopes requested when connecting with this app; empty uses the platform's defaults. */
  scopes: Schema.Array(Schema.String),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "OAuthApp" });

export const CreateOAuthAppSchema = Schema.Struct({
  /** Platform this OAuth application belongs to. */
  platform: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  /** Friendly name to identify this app in the workspace. */
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  /** OAuth client ID issued by the platform's developer portal. */
  clientId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  /** OAuth client secret issued by the platform. Encrypted at rest and never returned by any API endpoint. */
  clientSecret: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
  /** Optional default HTTPS redirect URI registered on this app. */
  redirectUri: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  /** Optional custom OAuth scopes to request by default when connecting accounts with this app. */
  scopes: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)))
    .check(Schema.isMaxLength(50))
    .pipe(Schema.optionalKey),
}).annotate({ identifier: "CreateOAuthApp" });

export const UpdateOAuthAppSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))),
  clientId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))),
  /** Optional replacement client secret (encrypted at rest and never returned). */
  clientSecret: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
  ),
  redirectUri: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  scopes: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)))
    .check(Schema.isMaxLength(50))
    .pipe(Schema.optionalKey),
}).annotate({ identifier: "UpdateOAuthApp" });

const oauthAppId = { oauthAppId: Schema.String };
const docs = OpenApi.annotations({
  externalDocs: docsLink("/peal-creative/channels", "OAuth applications"),
  override: tagLabel("OAuth apps"),
});

export class OAuthAppsGroup extends HttpApiGroup.make("oauthApps")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: Schema.Struct({ items: Schema.Array(OAuthAppSchema) }).annotate({
        identifier: "OAuthAppList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List custom OAuth applications",
        description:
          "Lists the workspace's bring-your-own OAuth applications (metadata only; client secrets are encrypted at rest and never returned). Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateOAuthAppSchema,
      success: OAuthAppSchema,
      error: [...workspaceErrors, PlatformNotSupported],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Register a custom OAuth application",
        description:
          "Registers bring-your-own OAuth app credentials for multi-tenant white-label connections. The client secret is encrypted with workspace-scoped authenticated encryption and never returned. Pass the returned `id` as `oauthAppId` to `POST /api/v1/connect/{platform}`. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:oauthAppId", {
      headers: workspaceHeaders,
      params: oauthAppId,
      success: OAuthAppSchema,
      error: [...workspaceErrors, OAuthAppNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a custom OAuth application",
        description:
          "Returns metadata for one custom OAuth application in the workspace without exposing its client secret. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:oauthAppId", {
      headers: commandHeaders,
      params: oauthAppId,
      payload: UpdateOAuthAppSchema,
      success: OAuthAppSchema,
      error: [...workspaceErrors, OAuthAppNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a custom OAuth application",
        description:
          "Updates a custom OAuth application's name, client ID, rotated client secret, default redirect URI, or default scopes. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:oauthAppId", {
      headers: commandHeaders,
      params: oauthAppId,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, OAuthAppNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a custom OAuth application",
        description:
          "Removes a custom OAuth application from the workspace. Already-connected accounts keep their current access tokens until renewal. Needs social-accounts:connect.",
      }),
    ),
  )
  .annotateMerge(docs)
  .prefix("/api/v1/oauth-apps") {}
