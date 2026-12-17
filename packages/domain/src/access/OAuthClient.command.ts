import * as Domain from "@alchemy.run/domain";
import { SAFE_ID_PATTERN, UserId, WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

export const OAuthConsentId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(SAFE_ID_PATTERN),
).pipe(Schema.brand("OAuthConsentId"));
export type OAuthConsentId = typeof OAuthConsentId.Type;

export class OAuthConsentAlreadyExists extends Domain.Rejection("OAuthConsentAlreadyExists") {}
export class OAuthConsentNotFound extends Domain.Rejection("OAuthConsentNotFound") {}
export class EmptyOAuthScopes extends Domain.Rejection("EmptyOAuthScopes") {}

export class OAuthConsentGranted extends Domain.Event("OAuthConsentGranted", {
  clientId: Schema.NonEmptyString,
  clientName: Schema.NonEmptyString,
  consentId: OAuthConsentId,
  grantedBy: UserId,
  scopes: Schema.Array(ApiScope),
  workspaceId: WorkspaceId,
}) {}

export class OAuthConsentRevoked extends Domain.Event("OAuthConsentRevoked", {
  consentId: OAuthConsentId,
  workspaceId: WorkspaceId,
}) {}

export class GrantOAuthConsent extends Domain.Command("GrantOAuthConsent", {
  events: [OAuthConsentGranted],
  input: {
    clientId: Schema.NonEmptyString,
    clientName: Schema.NonEmptyString,
    consentId: OAuthConsentId,
    scopes: Schema.Array(ApiScope),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, OAuthConsentAlreadyExists, EmptyOAuthScopes],
}) {}

export class RevokeOAuthConsent extends Domain.Command("RevokeOAuthConsent", {
  events: [OAuthConsentRevoked],
  input: {
    consentId: OAuthConsentId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, OAuthConsentNotFound],
}) {}
