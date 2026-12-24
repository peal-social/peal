import * as Domain from "@alchemy.run/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { WorkspaceListFull } from "../shared/WorkspaceListLimits.ts";

export const KeyLabel = Schema.NonEmptyString.check(Schema.isMaxLength(120));
export const KeyPrefix = Schema.NonEmptyString.check(Schema.isMaxLength(24));
export const SecretDigest = Schema.Redacted(Schema.NonEmptyString.check(Schema.isMaxLength(256)));

export class ApiKeyAlreadyExists extends Domain.Rejection("ApiKeyAlreadyExists") {}
export class ApiKeyNotFound extends Domain.Rejection("ApiKeyNotFound") {}
export class EmptyKeyScopes extends Domain.Rejection("EmptyKeyScopes") {}

export class ApiKeyIssued extends Domain.Event("ApiKeyIssued", {
  apiKeyId: ApiKeyId,
  createdBy: UserId,
  digest: SecretDigest,
  label: KeyLabel,
  prefix: KeyPrefix,
  scopes: Schema.Array(ApiScope),
  workspaceId: WorkspaceId,
}) {}

export class ApiKeyRevoked extends Domain.Event("ApiKeyRevoked", {
  apiKeyId: ApiKeyId,
  workspaceId: WorkspaceId,
}) {}

export class IssueApiKey extends Domain.Command("IssueApiKey", {
  events: [ApiKeyIssued],
  input: {
    apiKeyId: ApiKeyId,
    digest: SecretDigest,
    label: KeyLabel,
    prefix: KeyPrefix,
    scopes: Schema.Array(ApiScope),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    ApiKeyAlreadyExists,
    EmptyKeyScopes,
    WorkspaceListFull,
  ],
  reply: { apiKeyId: ApiKeyId },
}) {}

export class RevokeApiKey extends Domain.Command("RevokeApiKey", {
  events: [ApiKeyRevoked],
  input: {
    apiKeyId: ApiKeyId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ApiKeyNotFound],
}) {}
