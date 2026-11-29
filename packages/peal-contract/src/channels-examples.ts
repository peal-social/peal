import { DateTime } from "effect";

import {
  ChannelCapabilitiesSchema,
  PlatformCapabilitiesSchema,
} from "./capabilities.ts";
import type { PlatformCapabilities } from "./capabilities.ts";
import { ChannelDefaultsSchema } from "./channel-defaults.ts";
import {
  AuthorizationSchema,
  ChannelPageSchema,
  ChannelSchema,
  ChooseAccountsSchema,
  ConnectablePlatformsSchema,
  ConnectCallbackSchema,
  ConnectChannelSchema,
  ConnectChatSchema,
  ConnectOutcomeSchema,
  ConnectSiteSchema,
  ConnectSiteWithKeySchema,
  SiteSignInCallbackSchema,
} from "./channels.ts";
import type { Channel } from "./channels.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import {
  ConnectLinkSchema,
  CreatedConnectLinkSchema,
  NewConnectLinkSchema,
} from "./connect-links.ts";
import type { ConnectLink } from "./connect-links.ts";
import { LookupInputSchema, LookupResultSchema } from "./lookups.ts";

const channel: Channel = {
  avatarUrl: "https://cdn.example.com/avatars/harbour-coffee.jpg",
  connection: null,
  displayName: "Harbour Coffee",
  handle: "harbourcoffee.example.com",
  id: "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f10",
  label: "Main account",
  platform: "bluesky",
  status: { _tag: "active" },
  tokenExpiresAt: null,
};

const link: ConnectLink = {
  channelId: null,
  channelIds: [],
  completedAt: null,
  connectedPlatforms: [],
  createdAt: DateTime.makeUnsafe("2026-11-20T10:00:00Z"),
  expiresAt: DateTime.makeUnsafe("2026-11-27T10:00:00Z"),
  failedAt: null,
  failure: null,
  id: "019a4c1e-8c3e-7f42-8d5a-6e9b3c7f2a21",
  platform: "instagram",
  platforms: ["instagram", "facebook"],
  returnUrl: "https://app.example.com/settings/social",
  status: "pending",
};

const capabilities: PlatformCapabilities = {
  analytics: {
    accountNumbers: ["followers", "following", "posts"],
    perPost: true,
    postCounts: ["likes", "reposts", "replies", "quotes"],
  },
  followUps: { kind: "thread", maxCount: 24 },
  livePost: { edit: false, editBlockedBy: "noApi", unpublish: true },
  lookups: [],
  media: {
    altText: { maxLength: 2000, shown: true },
    formats: [
      {
        contentType: "image/jpeg",
        kind: "image",
        maxAspectRatio: null,
        maxByteSize: 2_000_000,
        maxDurationMs: null,
        maxMediaWith: 4,
        maxPixels: null,
        maxSide: null,
        minAspectRatio: null,
        minByteSize: null,
        minDurationMs: null,
        minSide: null,
      },
      {
        contentType: "video/mp4",
        kind: "video",
        maxAspectRatio: null,
        maxByteSize: 300_000_000,
        maxDurationMs: 180_000,
        maxMediaWith: 1,
        maxPixels: null,
        maxSide: null,
        minAspectRatio: null,
        minByteSize: null,
        minDurationMs: null,
        minSide: null,
      },
    ],
    maxCount: 4,
    maxVideos: 1,
    mixesKinds: false,
    required: false,
  },
  options: {
    constraints: [
      {
        _tag: "neededWith",
        field: "replyFollowers",
        other: "replies",
        values: ["limited"],
      },
    ],
    fields: [
      {
        contentTypes: [],
        forbiddenCharacters: [],
        ifLeftOut: "everyone",
        lookup: null,
        maxByteSize: null,
        maxLength: null,
        maximum: null,
        minimum: null,
        name: "replies",
        pattern: null,
        required: false,
        type: "choice",
        values: ["everyone", "nobody", "limited"],
      },
    ],
  },
  platform: "bluesky",
  text: {
    forbiddenCharacters: [],
    limits: [
      { maximum: 300, unit: "graphemes" },
      { maximum: 65_536, unit: "utf16Units" },
    ],
    maxHashtags: null,
    maxLinks: null,
    maxMentions: null,
  },
  version: 1,
};

/** Examples of the components of the `channels` namespace. */
export const channelsExamples: readonly ComponentExample[] = [
  example("Channel", ChannelSchema, channel),
  example("ChannelPage", ChannelPageSchema, {
    counts: { active: 1, disabled: 0, refreshNeeded: 1 },
    items: [channel],
    nextCursor: null,
  }),
  example("ConnectChannel", ConnectChannelSchema, {
    instance: "mastodon.example",
  }),
  example("Authorization", AuthorizationSchema, {
    authorizationUrl:
      "https://social.example.com/oauth/authorize?client_id=peal-example&state=st_synthetic_4f2a",
  }),
  example("ConnectablePlatforms", ConnectablePlatformsSchema, {
    chats: ["discord", "telegram"],
    instagramConnections: ["instagramLogin", "facebookLogin"],
    linkedinConnections: ["linkedinProfile"],
    platforms: ["bluesky", "mastodon", "instagram", "linkedin"],
    sites: ["wordpress", "devto"],
  }),
  example("ConnectCallback", ConnectCallbackSchema, {
    code: "code_synthetic_7c1e",
    state: "st_synthetic_4f2a",
  }),
  example("ConnectOutcome", ConnectOutcomeSchema, {
    _tag: "choose",
    accounts: [
      {
        accountId: "100200300400500",
        avatarUrl: null,
        connected: false,
        displayName: "Harbour Coffee",
        handle: "harbourcoffee",
      },
    ],
    connection: null,
    expiresAt: DateTime.makeUnsafe("2026-11-20T10:15:00Z"),
    selection: "sel_synthetic_9b3d",
  }),
  example("ChooseAccounts", ChooseAccountsSchema, {
    accountIds: ["100200300400500"],
    selection: "sel_synthetic_9b3d",
  }),
  example("ConnectSite", ConnectSiteSchema, {
    address: "https://blog.example.com",
    applicationPassword: "synthetic-app-password",
    platform: "wordpress",
    userName: "editor",
  }),
  example("ConnectSiteWithKey", ConnectSiteWithKeySchema, {
    apiKey: "synthetic-hashnode-token",
    platform: "hashnode",
    publication: "blog.example.com",
  }),
  example("SiteSignInCallback", SiteSignInCallbackSchema, {
    code: "code_synthetic_2d8f",
    state: "st_synthetic_6a1c",
  }),
  example("ConnectChat", ConnectChatSchema, {
    chat: "@harbourcoffee",
    botToken: "synthetic-telegram-bot-token",
    platform: "telegram",
  }),
  example("ConnectLink", ConnectLinkSchema, link),
  example("NewConnectLink", NewConnectLinkSchema, {
    expiresInHours: 72,
    locale: "en",
    platforms: ["instagram", "facebook"],
    returnUrl: "https://app.example.com/settings/social",
  }),
  example("CreatedConnectLink", CreatedConnectLinkSchema, {
    link,
    url: "https://app.example.com/connect/cl_synthetic_5e7b",
  }),
  example("PlatformCapabilities", PlatformCapabilitiesSchema, capabilities),
  example("ChannelCapabilities", ChannelCapabilitiesSchema, {
    account: { _tag: "unrestricted" },
    capabilities,
    channelId: "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f10",
  }),
  example("ChannelDefaults", ChannelDefaultsSchema, {
    options: { platform: "bluesky", replies: "nobody" },
  }),
  example("LookupInput", LookupInputSchema, {
    language: "en",
    regionCode: "US",
  }),
  example("LookupResult", LookupResultSchema, {
    _tag: "pinterestBoards",
    items: [{ id: "549755885175", name: "Coffee recipes", privacy: "PUBLIC" }],
    nextCursor: null,
  }),
];
