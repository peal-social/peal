import * as Domain from "@alchemy.run/domain";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireHumanOwner, requireWorkspaceAccess } from "../shared/Authorization.ts";
import {
  AccountMarkedNeedsReconnect,
  ChannelDisconnected,
  ChannelNotFound,
  ChannelStatus,
  ConnectSocialAccount,
  DisconnectSocialAccount,
  DisplayHandle,
  ExternalAccountId,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  RefreshSocialAccountToken,
  SetXAnalyticsOptIn,
  SocialAccountConnected,
  SocialAccountDisconnected,
  SocialAccountTokenRefreshed,
  TokenMarkedExpiringSoon,
  VaultRef,
  XAnalyticsOptInUpdated,
  XPlatformOnly,
} from "./SocialAccount.command.ts";

export const SocialAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Connected", {
    displayName: DisplayHandle,
    externalAccountId: ExternalAccountId,
    handle: DisplayHandle,
    loginKind: Schema.NullOr(SocialLoginKind),
    platform: SocialPlatform,
    socialAccountId: SocialAccountId,
    status: ChannelStatus,
    tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
    vaultRef: Schema.NullOr(VaultRef),
    workspaceId: WorkspaceId,
    xAnalyticsOptIn: Schema.Boolean,
  }),
]);
export type SocialAccountState = typeof SocialAccountState.Type;

type ConnectedChannel = Extract<SocialAccountState, { readonly _tag: "Connected" }>;

const connectedInWorkspace = (
  state: SocialAccountState,
  workspaceId: WorkspaceId,
): Effect.Effect<ConnectedChannel, ChannelNotFound> =>
  state._tag === "Connected" && state.workspaceId === workspaceId
    ? Effect.succeed(state)
    : Effect.fail(new ChannelNotFound());

export class SocialAccount extends Domain.Aggregate("SocialAccount", {
  commands: [
    ConnectSocialAccount,
    RefreshSocialAccountToken,
    MarkTokenExpiringSoon,
    MarkNeedsReconnect,
    DisconnectSocialAccount,
    SetXAnalyticsOptIn,
  ],
  decide: {
    ConnectSocialAccount: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "channels:manage");
      const reconnected = state._tag === "Connected";

      return [
        new SocialAccountConnected({
          displayName: cmd.displayName,
          externalAccountId: cmd.externalAccountId,
          handle: cmd.handle,
          loginKind: cmd.loginKind,
          platform: cmd.platform,
          reconnected,
          socialAccountId: cmd.socialAccountId,
          tokenExpiresAt: cmd.tokenExpiresAt,
          vaultRef: cmd.vaultRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    DisconnectSocialAccount: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "disconnect a social account");
      const channel = yield* connectedInWorkspace(state, cmd.workspaceId);

      if (channel.status === "disconnected") {
        return [];
      }

      return [
        new SocialAccountDisconnected({
          platform: channel.platform,
          socialAccountId: cmd.socialAccountId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkNeedsReconnect: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "channels:manage");
      const channel = yield* connectedInWorkspace(state, cmd.workspaceId);

      if (channel.status === "disconnected") {
        return yield* new ChannelDisconnected();
      }

      if (channel.status === "needsReconnect") {
        return [];
      }

      return [
        new AccountMarkedNeedsReconnect({
          platform: channel.platform,
          reason: cmd.reason,
          socialAccountId: cmd.socialAccountId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkTokenExpiringSoon: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "channels:manage");
      const channel = yield* connectedInWorkspace(state, cmd.workspaceId);

      if (channel.status === "disconnected") {
        return yield* new ChannelDisconnected();
      }

      if (channel.status === "expiringSoon" || channel.status === "needsReconnect") {
        return [];
      }

      return [
        new TokenMarkedExpiringSoon({
          expiresAt: cmd.expiresAt,
          platform: channel.platform,
          socialAccountId: cmd.socialAccountId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RefreshSocialAccountToken: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "channels:manage");
      const channel = yield* connectedInWorkspace(state, cmd.workspaceId);

      if (channel.status === "disconnected") {
        return yield* new ChannelDisconnected();
      }

      return [
        new SocialAccountTokenRefreshed({
          socialAccountId: cmd.socialAccountId,
          tokenExpiresAt: cmd.tokenExpiresAt,
          vaultRef: cmd.vaultRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    SetXAnalyticsOptIn: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "update X analytics opt-in");
      const channel = yield* connectedInWorkspace(state, cmd.workspaceId);

      if (channel.status === "disconnected") {
        return yield* new ChannelDisconnected();
      }

      if (channel.platform !== "x") {
        return yield* new XPlatformOnly();
      }

      if (channel.xAnalyticsOptIn === cmd.enabled) {
        return [];
      }

      return [
        new XAnalyticsOptInUpdated({
          enabled: cmd.enabled,
          socialAccountId: cmd.socialAccountId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    AccountMarkedNeedsReconnect: (state) =>
      state._tag === "Connected" ? { ...state, status: "needsReconnect" as const } : state,
    SocialAccountConnected: (state, event) => ({
      _tag: "Connected" as const,
      displayName: event.displayName,
      externalAccountId: event.externalAccountId,
      handle: event.handle,
      loginKind: event.loginKind,
      platform: event.platform,
      socialAccountId: event.socialAccountId,
      status: "active" as const,
      tokenExpiresAt: event.tokenExpiresAt,
      vaultRef: event.vaultRef,
      workspaceId: event.workspaceId,
      xAnalyticsOptIn:
        state._tag === "Connected" && event.platform === "x" ? state.xAnalyticsOptIn : false,
    }),
    SocialAccountDisconnected: (state) =>
      state._tag === "Connected"
        ? {
            ...state,
            status: "disconnected" as const,
            tokenExpiresAt: null,
            vaultRef: null,
            xAnalyticsOptIn: false,
          }
        : state,
    SocialAccountTokenRefreshed: (state, event) =>
      state._tag === "Connected"
        ? {
            ...state,
            status: "active" as const,
            tokenExpiresAt: event.tokenExpiresAt,
            vaultRef: event.vaultRef,
          }
        : state,
    TokenMarkedExpiringSoon: (state, event) =>
      state._tag === "Connected"
        ? { ...state, status: "expiringSoon" as const, tokenExpiresAt: event.expiresAt }
        : state,
    XAnalyticsOptInUpdated: (state, event) =>
      state._tag === "Connected" ? { ...state, xAnalyticsOptIn: event.enabled } : state,
  },
  id: SocialAccountId,
  initial: { _tag: "Absent" },
  invariants: {
    DisconnectedHasNoVaultRef: (state) =>
      state._tag !== "Connected" || state.status !== "disconnected" || state.vaultRef === null,
    NonXAccountNeverOptsIntoXAnalytics: (state) =>
      state._tag !== "Connected" || state.platform === "x" || !state.xAnalyticsOptIn,
  },
  keyOf: (cmd) => cmd.socialAccountId,
  reply: {
    ConnectSocialAccount: (state) => ({
      socialAccountId:
        state._tag === "Connected" ? state.socialAccountId : SocialAccountId.make("absent"),
    }),
  },
  state: SocialAccountState,
}) {}
