import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { ChannelStatus } from "./SocialAccount.command.ts";

const ChannelSummary = Schema.Struct({
  displayName: Schema.String,
  handle: Schema.String,
  platform: SocialPlatform,
  status: ChannelStatus,
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
  xAnalyticsOptIn: Schema.Boolean,
});

const ConnectLinkSummary = Schema.Struct({
  expiresAt: Schema.DateTimeUtc,
  label: Schema.String,
  maxUses: Schema.Int,
  uses: Schema.Int,
});

export const WorkspaceChannelsViewState = Schema.Struct({
  channels: Schema.Record(Schema.String, ChannelSummary),
  connectLinks: Schema.Record(Schema.String, ConnectLinkSummary),
});

export class WorkspaceChannels extends Domain.View("WorkspaceChannels", {
  evolve: {
    AccountMarkedNeedsReconnect: (view, event) => {
      const existing = view.channels[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            channels: {
              ...view.channels,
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
    SocialAccountConnected: (view, event) => ({
      ...view,
      channels: {
        ...view.channels,
        [event.socialAccountId]: {
          displayName: event.displayName,
          handle: event.handle,
          platform: event.platform,
          status: "active" as const,
          tokenExpiresAt: event.tokenExpiresAt,
          xAnalyticsOptIn: false,
        },
      },
    }),
    SocialAccountDisconnected: (view, event) => ({
      ...view,
      channels: Record.remove(view.channels, event.socialAccountId),
    }),
    SocialAccountTokenRefreshed: (view, event) => {
      const existing = view.channels[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            channels: {
              ...view.channels,
              [event.socialAccountId]: {
                ...existing,
                status: "active" as const,
                tokenExpiresAt: event.tokenExpiresAt,
              },
            },
          };
    },
    TokenMarkedExpiringSoon: (view, event) => {
      const existing = view.channels[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            channels: {
              ...view.channels,
              [event.socialAccountId]: {
                ...existing,
                status: "expiringSoon" as const,
                tokenExpiresAt: event.expiresAt,
              },
            },
          };
    },
    XAnalyticsOptInUpdated: (view, event) => {
      const existing = view.channels[event.socialAccountId];

      return existing === undefined
        ? view
        : {
            ...view,
            channels: {
              ...view.channels,
              [event.socialAccountId]: { ...existing, xAnalyticsOptIn: event.enabled },
            },
          };
    },
  },
  from: [SocialAccount, ConnectLink],
  initial: { channels: {}, connectLinks: {} },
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
  state: WorkspaceChannelsViewState,
}) {}

export const WorkspaceChannelsLive = WorkspaceChannels.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "workspace:read", "workspace:read");
    }),
  ),
);
