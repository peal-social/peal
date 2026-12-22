import * as Domain from "@alchemy.run/domain";
import { ProfileId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { ConnectionStatus } from "./SocialAccount.command.ts";

const ConnectionSummary = Schema.Struct({
  displayName: Schema.String,
  handle: Schema.String,
  loginKind: Schema.optionalKey(Schema.NullOr(SocialLoginKind)),
  platform: SocialPlatform,
  profileId: Schema.optionalKey(ProfileId),
  status: ConnectionStatus,
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
  xAnalyticsOptIn: Schema.Boolean,
});

const ConnectLinkSummary = Schema.Struct({
  expiresAt: Schema.DateTimeUtc,
  label: Schema.String,
  maxUses: Schema.Int,
  uses: Schema.Int,
});

export const WorkspaceConnectionsViewState = Schema.Struct({
  connectLinks: Schema.Record(Schema.String, ConnectLinkSummary),
  connections: Schema.Record(Schema.String, ConnectionSummary),
});

export class WorkspaceConnections extends Domain.View("WorkspaceConnections", {
  evolve: {
    AccountMarkedNeedsReconnect: (view, event) => {
      const existing = view.connections[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            connections: {
              ...view.connections,
              [event.socialAccountId]: { ...existing, status: "needsReconnect" as const },
            },
          };
    },
    ConnectLinkCreated: (view, event) => ({
      ...view,
      connectLinks: {
        ...view.connectLinks,
        [event.connectLinkId]: {
          expiresAt: event.expiresAt,
          label: event.label,
          maxUses: event.maxUses,
          uses: 0,
        },
      },
    }),
    ConnectLinkRevoked: (view, event) => ({
      ...view,
      connectLinks: Record.remove(view.connectLinks, event.connectLinkId),
    }),
    ConnectLinkUsed: (view, event) => {
      const existing = view.connectLinks[event.connectLinkId];

      return existing === undefined
        ? view
        : {
            ...view,
            connectLinks: {
              ...view.connectLinks,
              [event.connectLinkId]: { ...existing, uses: event.usesAfter },
            },
          };
    },
    SocialAccountConnected: (view, event) => {
      const existing = view.connections[event.socialAccountId];
      const profileId = event.profileId ?? existing?.profileId;

      return {
        ...view,
        connections: {
          ...view.connections,
          [event.socialAccountId]: {
            displayName: event.displayName,
            handle: event.handle,
            loginKind: event.loginKind,
            platform: event.platform,
            ...(profileId !== undefined ? { profileId } : {}),
            status: "active" as const,
            tokenExpiresAt: event.tokenExpiresAt,
            xAnalyticsOptIn:
              existing !== undefined && event.platform === "x" ? existing.xAnalyticsOptIn : false,
          },
        },
      };
    },
    SocialAccountDisconnected: (view, event) => ({
      ...view,
      connections: Record.remove(view.connections, event.socialAccountId),
    }),
    SocialAccountTokenRefreshed: (view, event) => {
      const existing = view.connections[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            connections: {
              ...view.connections,
              [event.socialAccountId]: {
                ...existing,
                status: "active" as const,
                tokenExpiresAt: event.tokenExpiresAt,
              },
            },
          };
    },
    TokenMarkedExpiringSoon: (view, event) => {
      const existing = view.connections[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            connections: {
              ...view.connections,
              [event.socialAccountId]: {
                ...existing,
                status: "expiringSoon" as const,
                tokenExpiresAt: event.expiresAt,
              },
            },
          };
    },
    XAnalyticsOptInUpdated: (view, event) => {
      const existing = view.connections[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            connections: {
              ...view.connections,
              [event.socialAccountId]: { ...existing, xAnalyticsOptIn: event.enabled },
            },
          };
    },
  },
  from: [SocialAccount, ConnectLink],
  initial: { connectLinks: {}, connections: {} },
  key: WorkspaceId,
  keyOf: {
    AccountMarkedNeedsReconnect: ({ event }) => event.workspaceId,
    ConnectLinkCreated: ({ event }) => event.workspaceId,
    ConnectLinkRevoked: ({ event }) => event.workspaceId,
    ConnectLinkUsed: ({ event }) => event.workspaceId,
    SocialAccountConnected: ({ event }) => event.workspaceId,
    SocialAccountDisconnected: ({ event }) => event.workspaceId,
    SocialAccountTokenRefreshed: ({ event }) => event.workspaceId,
    TokenMarkedExpiringSoon: ({ event }) => event.workspaceId,
    XAnalyticsOptInUpdated: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceConnectionsViewState,
  version: 1,
}) {}

export const WorkspaceConnectionsLive = WorkspaceConnections.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "workspace:read", "workspace:read");
    }),
  ),
);
