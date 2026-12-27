import * as Domain from "@alchemy.run/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { ConnectLinkId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { ShareLinkExpiryOutOfRange, ShareLinkIssuer } from "../shared/ShareLink.ts";
import { WorkspaceListFull } from "../shared/WorkspaceListLimits.ts";

export const ConnectLinkLabel = Schema.NonEmptyString.check(Schema.isMaxLength(120));

export const ConnectTokenDigest = Schema.Redacted(
  Schema.NonEmptyString.check(Schema.isMaxLength(256)),
);

export const AllowedAdNetworks = Schema.Array(AdNetwork);
export const AllowedPlatforms = Schema.Array(SocialPlatform);

export class ConnectLinkAlreadyExists extends Domain.Rejection("ConnectLinkAlreadyExists") {}
export class ConnectLinkNotFound extends Domain.Rejection("ConnectLinkNotFound") {}
export class ConnectLinkExpired extends Domain.Rejection("ConnectLinkExpired") {}
export class ConnectLinkExhausted extends Domain.Rejection("ConnectLinkExhausted") {}
export class ConnectLinkRevokedError extends Domain.Rejection("ConnectLinkRevokedError") {}
export class InvalidConnectToken extends Domain.Rejection("InvalidConnectToken") {}

export class ConnectLinkCreated extends Domain.Event("ConnectLinkCreated", {
  allowedAdNetworks: AllowedAdNetworks,
  allowedPlatforms: AllowedPlatforms,
  connectLinkId: ConnectLinkId,
  expiresAt: Schema.DateTimeUtc,
  label: ConnectLinkLabel,
  maxUses: Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: 1 })),
  tokenDigest: ConnectTokenDigest,
  workspaceId: WorkspaceId,
}) {}

export class ConnectLinkUsed extends Domain.Event("ConnectLinkUsed", {
  connectedLabel: Schema.NonEmptyString,
  connectLinkId: ConnectLinkId,
  usesAfter: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  workspaceId: WorkspaceId,
}) {}

export class ConnectLinkRevoked extends Domain.Event("ConnectLinkRevoked", {
  connectLinkId: ConnectLinkId,
  workspaceId: WorkspaceId,
}) {}

export class CreateConnectLink extends Domain.Command("CreateConnectLink", {
  events: [ConnectLinkCreated],
  input: {
    allowedAdNetworks: AllowedAdNetworks,
    allowedPlatforms: AllowedPlatforms,
    connectLinkId: ConnectLinkId,
    expiresAt: Schema.DateTimeUtc,
    label: ConnectLinkLabel,
    maxUses: Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: 1 })),
    workspaceId: WorkspaceId,
  },
  middleware: [Session, ShareLinkIssuer],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    ConnectLinkAlreadyExists,
    ShareLinkExpiryOutOfRange,
    WorkspaceListFull,
  ],
  reply: {
    connectLinkId: ConnectLinkId,
    connectUrl: Schema.optionalKey(
      Schema.String.annotate({
        description: "The private link to send to the client. Shown only in this reply.",
      }),
    ),
  },
}) {}

export class RecordConnectLinkUse extends Domain.Command("RecordConnectLinkUse", {
  events: [ConnectLinkUsed],
  input: {
    connectedLabel: Schema.NonEmptyString,
    connectLinkId: ConnectLinkId,
    tokenDigest: Schema.NonEmptyString,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    ConnectLinkNotFound,
    ConnectLinkExpired,
    ConnectLinkExhausted,
    ConnectLinkRevokedError,
    InvalidConnectToken,
  ],
}) {}

export class RevokeConnectLink extends Domain.Command("RevokeConnectLink", {
  events: [ConnectLinkRevoked],
  input: {
    connectLinkId: ConnectLinkId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ConnectLinkNotFound],
}) {}
