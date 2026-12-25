import * as Domain from "@alchemy.run/domain";
import { ProfileId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

export const ConnectionStatus = Schema.Literals([
  "active",
  "expiringSoon",
  "needsReconnect",
  "disconnected",
]);
export type ConnectionStatus = typeof ConnectionStatus.Type;

export const VaultRef = Schema.NonEmptyString.check(Schema.isMaxLength(256));
export const ExternalAccountId = Schema.NonEmptyString.check(Schema.isMaxLength(256));
export const DisplayHandle = Schema.NonEmptyString.check(Schema.isMaxLength(160));

export class ConnectionNotFound extends Domain.Rejection("ConnectionNotFound") {}
export class ConnectionDisconnected extends Domain.Rejection("ConnectionDisconnected") {}
export class XPlatformOnly extends Domain.Rejection("XPlatformOnly") {}

export class SocialAccountConnected extends Domain.Event("SocialAccountConnected", {
  displayName: DisplayHandle,
  externalAccountId: ExternalAccountId,
  handle: DisplayHandle,
  loginKind: Schema.NullOr(SocialLoginKind),
  platform: SocialPlatform,
  profileId: Schema.optionalKey(ProfileId),
  reconnected: Schema.Boolean,
  socialAccountId: SocialAccountId,
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
  vaultRef: VaultRef,
  workspaceId: WorkspaceId,
}) {}

export class SocialAccountTokenRefreshed extends Domain.Event("SocialAccountTokenRefreshed", {
  socialAccountId: SocialAccountId,
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
  vaultRef: VaultRef,
  workspaceId: WorkspaceId,
}) {}

export class SocialAccountProfileRefreshed extends Domain.Event("SocialAccountProfileRefreshed", {
  displayName: DisplayHandle,
  handle: DisplayHandle,
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class TokenMarkedExpiringSoon extends Domain.Event("TokenMarkedExpiringSoon", {
  expiresAt: Schema.DateTimeUtc,
  platform: SocialPlatform,
  profileId: Schema.optionalKey(ProfileId),
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class AccountMarkedNeedsReconnect extends Domain.Event("AccountMarkedNeedsReconnect", {
  platform: SocialPlatform,
  profileId: Schema.optionalKey(ProfileId),
  reason: Schema.NonEmptyString,
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class SocialAccountDisconnected extends Domain.Event("SocialAccountDisconnected", {
  platform: SocialPlatform,
  profileId: Schema.optionalKey(ProfileId),
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class SocialAccountPaused extends Domain.Event("SocialAccountPaused", {
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class SocialAccountResumed extends Domain.Event("SocialAccountResumed", {
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class XAnalyticsOptInUpdated extends Domain.Event("XAnalyticsOptInUpdated", {
  enabled: Schema.Boolean,
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
}) {}

export class ConnectSocialAccount extends Domain.Command("ConnectSocialAccount", {
  events: [SocialAccountConnected],
  input: {
    displayName: DisplayHandle,
    externalAccountId: ExternalAccountId,
    handle: DisplayHandle,
    loginKind: Schema.NullOr(SocialLoginKind),
    platform: SocialPlatform,
    profileId: Schema.optionalKey(ProfileId),
    socialAccountId: SocialAccountId,
    tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
    vaultRef: VaultRef,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired],
  reply: { socialAccountId: SocialAccountId },
}) {}

export class RefreshSocialAccountToken extends Domain.Command("RefreshSocialAccountToken", {
  events: [SocialAccountTokenRefreshed],
  input: {
    socialAccountId: SocialAccountId,
    tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
    vaultRef: VaultRef,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ConnectionNotFound, ConnectionDisconnected],
}) {}

/** Updates a connected account's upstream profile metadata (display name & handle). Server only. */
export class RefreshSocialAccountProfile extends Domain.Command("RefreshSocialAccountProfile", {
  events: [SocialAccountProfileRefreshed],
  input: {
    displayName: DisplayHandle,
    handle: DisplayHandle,
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ConnectionNotFound, ConnectionDisconnected],
}) {}

export class MarkTokenExpiringSoon extends Domain.Command("MarkTokenExpiringSoon", {
  events: [TokenMarkedExpiringSoon],
  input: {
    expiresAt: Schema.DateTimeUtc,
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ConnectionNotFound, ConnectionDisconnected],
}) {}

export class MarkNeedsReconnect extends Domain.Command("MarkNeedsReconnect", {
  events: [AccountMarkedNeedsReconnect],
  input: {
    reason: Schema.NonEmptyString,
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ConnectionNotFound, ConnectionDisconnected],
}) {}

export class DisconnectSocialAccount extends Domain.Command("DisconnectSocialAccount", {
  events: [SocialAccountDisconnected],
  input: {
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ConnectionNotFound],
}) {}

/** Stops an account over the plan limit from publishing, without dropping its login. Server only. */
export class PauseSocialAccount extends Domain.Command("PauseSocialAccount", {
  events: [SocialAccountPaused],
  input: {
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ConnectionNotFound, ConnectionDisconnected],
}) {}

/** Puts a paused account back to work, as long as the plan has room for it. */
export class ResumeSocialAccount extends Domain.Command("ResumeSocialAccount", {
  events: [SocialAccountResumed],
  input: {
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ConnectionNotFound, ConnectionDisconnected],
}) {}

export class SetXAnalyticsOptIn extends Domain.Command("SetXAnalyticsOptIn", {
  events: [XAnalyticsOptInUpdated],
  input: {
    enabled: Schema.Boolean,
    socialAccountId: SocialAccountId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    ConnectionNotFound,
    ConnectionDisconnected,
    XPlatformOnly,
  ],
}) {}
