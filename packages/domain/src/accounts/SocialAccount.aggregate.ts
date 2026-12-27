import * as Domain from "@alchemy.run/domain";
import { ProfileId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { accountLimitReason } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Actor } from "../shared/Actor.ts";
import {
  requireHumanOwner,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import {
  AccountMarkedNeedsReconnect,
  ConnectionDisconnected,
  ConnectionNotFound,
  ConnectionStatus,
  ConnectSocialAccount,
  DisconnectSocialAccount,
  DisplayHandle,
  ExternalAccountId,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PauseSocialAccount,
  RefreshSocialAccountProfile,
  RefreshSocialAccountToken,
  ResumeSocialAccount,
  SetXAnalyticsOptIn,
  SocialAccountConnected,
  SocialAccountDisconnected,
  SocialAccountPaused,
  SocialAccountProfileRefreshed,
  SocialAccountResumed,
  SocialAccountTokenRefreshed,
  TokenMarkedExpiringSoon,
  VaultRef,
  XAnalyticsOptInUpdated,
  XPlatformOnly,
} from "./SocialAccount.command.ts";

export const scrubbedSocialDisplayName = DisplayHandle.make("Disconnected account");
export const scrubbedSocialHandle = DisplayHandle.make("@disconnected");
export const scrubbedSocialExternalAccountId = ExternalAccountId.make("disconnected");

export const SocialAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Connected", {
    displayName: DisplayHandle,
    externalAccountId: ExternalAccountId,
    handle: DisplayHandle,
    loginKind: Schema.NullOr(SocialLoginKind),
    /** Over the plan limit: keeps its login but doesn't publish. Missing on accounts from before. */
    paused: Schema.optionalKey(Schema.Boolean),
    platform: SocialPlatform,
    profileId: Schema.optionalKey(ProfileId),
    socialAccountId: SocialAccountId,
    status: ConnectionStatus,
    tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
    vaultRef: Schema.NullOr(VaultRef),
    workspaceId: WorkspaceId,
    xAnalyticsOptIn: Schema.Boolean,
  }),
]);
export type SocialAccountState = typeof SocialAccountState.Type;

type ConnectedAccount = Extract<SocialAccountState, { readonly _tag: "Connected" }>;

const connectedInWorkspace = (
  state: SocialAccountState,
  workspaceId: WorkspaceId,
): Effect.Effect<ConnectedAccount, ConnectionNotFound> =>
  state._tag === "Connected" && state.workspaceId === workspaceId
    ? Effect.succeed(state)
    : Effect.fail(new ConnectionNotFound());

/** Rejects a member when the plan has no room for one more active account. */
const requireFreeAccountSlot = (actor: Actor): Effect.Effect<void, Forbidden> =>
  actor._tag === "Member" &&
  actor.entitlements !== undefined &&
  actor.entitlements.maxSocialAccounts !== null &&
  actor.entitlements.activeSocialAccountCount >= actor.entitlements.maxSocialAccounts
    ? Effect.fail(
        new Forbidden({
          reason: accountLimitReason(actor.entitlements.maxSocialAccounts),
        }),
      )
    : Effect.void;

export class SocialAccount extends Domain.Aggregate("SocialAccount", {
  commands: [
    ConnectSocialAccount,
    RefreshSocialAccountProfile,
    RefreshSocialAccountToken,
    MarkTokenExpiringSoon,
    MarkNeedsReconnect,
    DisconnectSocialAccount,
    PauseSocialAccount,
    ResumeSocialAccount,
    SetXAnalyticsOptIn,
  ],
  decide: {
    ConnectSocialAccount: Effect.fn(function* (state, command) {
      const actor = yield* requireHumanOwner(command.workspaceId, "connect a social account");

      if (state._tag === "Connected" && state.workspaceId !== command.workspaceId) {
        return yield* new Forbidden({
          reason: "Social connection belongs to a different workspace.",
        });
      }

      const reconnected = state._tag === "Connected" && state.status !== "disconnected";

      if (!reconnected) {
        yield* requireFreeAccountSlot(actor);
      }

      return [
        new SocialAccountConnected({
          displayName: command.displayName,
          externalAccountId: command.externalAccountId,
          handle: command.handle,
          loginKind: command.loginKind,
          platform: command.platform,
          ...(command.profileId !== undefined ? { profileId: command.profileId } : {}),
          reconnected,
          socialAccountId: command.socialAccountId,
          tokenExpiresAt: command.tokenExpiresAt,
          vaultRef: command.vaultRef,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    DisconnectSocialAccount: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "disconnect a social account");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return [];
      }

      return [
        new SocialAccountDisconnected({
          platform: connection.platform,
          ...(connection.profileId !== undefined ? { profileId: connection.profileId } : {}),
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    MarkNeedsReconnect: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "connections:manage");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      if (connection.status === "needsReconnect") {
        return [];
      }

      return [
        new AccountMarkedNeedsReconnect({
          platform: connection.platform,
          ...(connection.profileId !== undefined ? { profileId: connection.profileId } : {}),
          reason: command.reason,
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    MarkTokenExpiringSoon: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "connections:manage");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      if (connection.status === "expiringSoon" || connection.status === "needsReconnect") {
        return [];
      }

      return [
        new TokenMarkedExpiringSoon({
          expiresAt: command.expiresAt,
          platform: connection.platform,
          ...(connection.profileId !== undefined ? { profileId: connection.profileId } : {}),
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    PauseSocialAccount: Effect.fn(function* (state, command) {
      yield* requireSystem("pause a social account");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      if (connection.paused === true) {
        return [];
      }

      return [
        new SocialAccountPaused({
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ResumeSocialAccount: Effect.fn(function* (state, command) {
      const actor = yield* requireHumanOwner(command.workspaceId, "resume a social account");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      if (connection.paused !== true) {
        return [];
      }

      yield* requireFreeAccountSlot(actor);

      return [
        new SocialAccountResumed({
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RefreshSocialAccountProfile: Effect.fn(function* (state, command) {
      yield* requireSystem("refresh a social account profile");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      if (connection.displayName === command.displayName && connection.handle === command.handle) {
        return [];
      }

      return [
        new SocialAccountProfileRefreshed({
          displayName: command.displayName,
          handle: command.handle,
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RefreshSocialAccountToken: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "connections:manage");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      return [
        new SocialAccountTokenRefreshed({
          socialAccountId: command.socialAccountId,
          tokenExpiresAt: command.tokenExpiresAt,
          vaultRef: command.vaultRef,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    SetXAnalyticsOptIn: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "update X analytics opt-in");
      const connection = yield* connectedInWorkspace(state, command.workspaceId);

      if (connection.status === "disconnected") {
        return yield* new ConnectionDisconnected();
      }

      if (connection.platform !== "x") {
        return yield* new XPlatformOnly();
      }

      if (connection.xAnalyticsOptIn === command.enabled) {
        return [];
      }

      return [
        new XAnalyticsOptInUpdated({
          enabled: command.enabled,
          socialAccountId: command.socialAccountId,
          workspaceId: command.workspaceId,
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
      // Signing in again must not bring a paused account back past the limit.
      paused: event.reconnected && state._tag === "Connected" && state.paused === true,
      platform: event.platform,
      ...(event.profileId !== undefined ? { profileId: event.profileId } : {}),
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
            displayName: scrubbedSocialDisplayName,
            externalAccountId: scrubbedSocialExternalAccountId,
            handle: scrubbedSocialHandle,
            paused: false,
            status: "disconnected" as const,
            tokenExpiresAt: null,
            vaultRef: null,
            xAnalyticsOptIn: false,
          }
        : state,
    SocialAccountPaused: (state) =>
      state._tag === "Connected" ? { ...state, paused: true } : state,
    SocialAccountProfileRefreshed: (state, event) =>
      state._tag === "Connected"
        ? {
            ...state,
            displayName: event.displayName,
            handle: event.handle,
          }
        : state,
    SocialAccountResumed: (state) =>
      state._tag === "Connected" ? { ...state, paused: false } : state,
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
  keyOf: (command) => command.socialAccountId,
  reply: {
    ConnectSocialAccount: (state) => ({
      socialAccountId:
        state._tag === "Connected" ? state.socialAccountId : SocialAccountId.make("absent"),
    }),
  },
  state: SocialAccountState,
}) {}

/**
 * Removes external platform identifiers (`displayName`, `handle`, `externalAccountId`),
 * token expiration timestamps, and intermediate connection lifecycle events from a
 * disconnected `SocialAccount`'s event log while keeping the disconnected record and stream
 * version intact so past post references stay valid. Only run it on an account whose status is
 * `disconnected`.
 */
export class ScrubDisconnectedSocialAccount extends Domain.Rewrite(
  "ScrubDisconnectedSocialAccount",
  {
    events: {
      AccountMarkedNeedsReconnect: () => null,
      SocialAccountConnected: (event) =>
        event.displayName === scrubbedSocialDisplayName &&
        event.externalAccountId === scrubbedSocialExternalAccountId &&
        event.handle === scrubbedSocialHandle &&
        event.tokenExpiresAt === null
          ? event
          : new SocialAccountConnected({
              displayName: scrubbedSocialDisplayName,
              externalAccountId: scrubbedSocialExternalAccountId,
              handle: scrubbedSocialHandle,
              loginKind: event.loginKind,
              platform: event.platform,
              ...(event.profileId !== undefined ? { profileId: event.profileId } : {}),
              reconnected: event.reconnected,
              socialAccountId: event.socialAccountId,
              tokenExpiresAt: null,
              vaultRef: event.vaultRef,
              workspaceId: event.workspaceId,
            }),
      SocialAccountPaused: () => null,
      SocialAccountProfileRefreshed: () => null,
      SocialAccountResumed: () => null,
      SocialAccountTokenRefreshed: () => null,
      TokenMarkedExpiringSoon: () => null,
      XAnalyticsOptInUpdated: () => null,
    },
    of: SocialAccount,
  },
) {}
