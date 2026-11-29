import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { ChatConnectLimited } from "./chat-connect-limited.ts";
import { ChatNotConnected } from "./chat-not-connected.ts";
import { ConnectFailed } from "./connect-failed.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { PlatformUnreachable } from "./platform-unreachable.ts";
import {
  ChannelConnectionSchema,
  ChatPlatformSchema,
  InstagramConnectionSchema,
  ChannelPlatformSchema,
  LinkedInConnectionSchema,
  PlatformSchema,
  KeySitePlatformSchema,
  OAuthSitePlatformSchema,
  SitePlatformSchema,
} from "./platform.ts";
import type { Platform } from "./platform.ts";
import { SiteConnectLimited } from "./site-connect-limited.ts";
import { SiteNotConnected } from "./site-not-connected.ts";
import { UsageAllowanceReached } from "./usage-allowance-reached.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

export const ChannelStatusSchema = Schema.Union([
  Schema.TaggedStruct("active", {}),
  Schema.TaggedStruct("refreshNeeded", {}),
  Schema.TaggedStruct("disabled", {
    refreshNeeded: Schema.Boolean.annotateKey({
      description:
        "Whether the channel's token stopped working while it was off. When true, turning the channel back on asks to reconnect it.",
    }),
  }),
]).annotate({
  description:
    "Whether a channel posts. `active`: posts go out. `refreshNeeded`: the platform no longer accepts the channel's token, and someone must reconnect the account. `disabled`: the workspace turned the channel off, and nothing goes out on it.",
  identifier: "ChannelStatus",
});

export type ChannelStatus = typeof ChannelStatusSchema.Type;

/** The longest name a workspace gives one of its channels. */
export const maxChannelLabelLength = 60;

/** The most channels a page of the search holds, and how many when not told. */
export const maxChannelPageSize = 100;

export const defaultChannelPageSize = 50;

/** The longest text a search for channels takes. */
export const maxChannelQueryLength = 100;

/** A channel's id, as a path parameter. */
export const channelIdParameter = Schema.String.annotate({
  description: "The channel's id, as `channels.list` answers it.",
  format: "uuid",
});

export const ChannelSchema = Schema.Struct({
  avatarUrl: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The address of the account's picture, as the platform serves it. Null when there is none.",
  }),
  connection: Schema.NullOr(ChannelConnectionSchema).annotateKey({
    description:
      "How an Instagram channel reaches its account (Instagram Login, a Facebook Page or Meta's Unified login), or what a LinkedIn channel posts as (a member's profile or a company page). Null on other platforms.",
  }),
  displayName: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The account's name, when the platform shows one besides the handle. Null otherwise.",
  }),
  handle: Schema.String.annotateKey({
    description:
      "The account's handle on its platform. For a WordPress site, its home page's address without the scheme.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The channel's id.",
  }),
  label: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The name the workspace gave the channel, shown in Peal beside the handle and sent to no platform. Null when it gave none.",
  }),
  platform: ChannelPlatformSchema.annotateKey({
    description:
      "What the channel connects to: a social network, whose channels take posts, or a website, whose channels take articles.",
  }),
  status: ChannelStatusSchema.annotateKey({
    description: "Whether the channel posts.",
  }),
  tokenExpiresAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the account's token stops working, in UTC (ISO 8601), for a token the platform does not let Peal renew: reconnect the account before then. Null when the token renews itself or never expires.",
  }),
}).annotate({
  description:
    "An account or a website connected to the workspace. Its tokens are never shown.",
  identifier: "Channel",
});

export type Channel = typeof ChannelSchema.Type;

/**
 * A channel of a social network, which takes posts; a website's takes
 * articles instead.
 */
export type SocialChannel = Channel & { readonly platform: Platform };

/** Whether the channel takes posts: a social network's, not a website's. */
const isPlatform = Schema.is(PlatformSchema);

export const isSocialChannel = (channel: Channel): channel is SocialChannel =>
  isPlatform(channel.platform);

export const ChannelUpdateSchema = Schema.Struct({
  label: Schema.NullOr(
    Schema.String.check(
      Schema.isBetweenLength(1, maxChannelLabelLength),
      Schema.makeFilter((label: string) => label === label.trim(), {
        expected: "a name without spaces around it",
      }),
      Schema.makeFilter((label: string) => !/[\p{Cc}‪-‮⁦-⁩]/u.test(label), {
        expected:
          "a name on one line, without control characters or marks that override its direction",
      })
    )
  ).annotateKey({
    description: `The name the workspace calls the channel by: ${String(maxChannelLabelLength)} characters at most, on one line, with no spaces at either end. Null takes the name away.`,
  }),
}).annotate({
  description:
    "What a workspace changes of a channel it keeps: its name there.",
  identifier: "ChannelUpdate",
});

export type ChannelUpdate = typeof ChannelUpdateSchema.Type;

export const ChannelStatusNameSchema = Schema.Literals([
  "active",
  "refreshNeeded",
  "disabled",
]).annotate({
  description:
    "A channel's status, by name, to narrow a search to it. `active`: posts go out. `refreshNeeded`: the account must be reconnected. `disabled`: turned off.",
  identifier: "ChannelStatusName",
});

export type ChannelStatusName = typeof ChannelStatusNameSchema.Type;

export const ChannelPageSchema = Schema.Struct({
  counts: Schema.Struct({
    active: Schema.Int.annotateKey({
      description: "How many matching channels are `active`.",
    }),
    disabled: Schema.Int.annotateKey({
      description: "How many matching channels are `disabled`.",
    }),
    refreshNeeded: Schema.Int.annotateKey({
      description: "How many matching channels are `refreshNeeded`.",
    }),
  }).annotateKey({
    description:
      "How many channels match the `platform` and `q` asked for, by status, whatever `status` asked for.",
  }),
  items: Schema.Array(ChannelSchema).annotateKey({
    description: "The channels of this page, oldest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Pass it as `cursor`, with the same filters, for the next page. Null on the last page.",
  }),
}).annotate({
  description: "A page of the workspace's channels, oldest first.",
  identifier: "ChannelPage",
});

export type ChannelPage = typeof ChannelPageSchema.Type;

export const ConnectChannelSchema = Schema.Struct({
  connection: Schema.optionalKey(ChannelConnectionSchema).annotateKey({
    description:
      "The way in, on the platforms that have several. On Instagram: Instagram Login, Facebook Login or Meta's Unified login. On LinkedIn: the member's profile or the pages they administer. Left out, the server's first way for the platform (`instagramConnections`, `linkedinConnections` in `channels.platforms`). Ignored on other platforms.",
  }),
  handle: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(256))
  ).annotateKey({
    description:
      "Bluesky: the account's handle, such as \"harbour.bsky.social\", its DID, or its server's address, so the sign-in page knows it. 256 characters at most.",
  }),
  instance: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(256))
  ).annotateKey({
    description:
      'Mastodon: the instance the account lives on, as "mastodon.example" or "https://mastodon.example". 256 characters at most.',
  }),
}).annotate({
  description:
    "What starting a connection needs, by platform: Mastodon asks which instance the account lives on, Bluesky may take the account's handle, and Instagram and LinkedIn may take the way in.",
  identifier: "ConnectChannel",
});

export type ConnectChannel = typeof ConnectChannelSchema.Type;

export const AuthorizationSchema = Schema.Struct({
  authorizationUrl: Schema.String.annotate({ format: "uri" }).annotateKey({
    description:
      "The platform's sign-in page, where the browser goes next. The platform sends it back to the web app's callback page.",
  }),
}).annotate({
  description:
    "Where to send the browser to sign in to the platform. The platform sends it back to the web app's callback page, which completes the connection.",
  identifier: "Authorization",
});

export type Authorization = typeof AuthorizationSchema.Type;

export const ConnectablePlatformsSchema = Schema.Struct({
  instagramConnections: Schema.Array(InstagramConnectionSchema).annotateKey({
    description:
      "The ways this server connects Instagram accounts, the one it prefers first. Empty when Instagram is not among `platforms`.",
  }),
  linkedinConnections: Schema.Array(LinkedInConnectionSchema).annotateKey({
    description:
      "What this server connects on LinkedIn: profiles, pages, or both. Empty when LinkedIn is not among `platforms`.",
  }),
  platforms: Schema.Array(PlatformSchema).annotateKey({
    description:
      "The platforms with a sign-in page, in Peal's order: start one with `channels.connect`. The chats are in `chats`.",
  }),
  chats: Schema.optionalKey(Schema.Array(ChatPlatformSchema)).annotateKey({
    description:
      "The chats this server connects, each with a secret its member pastes (`channels.connectChat`), without a sign-in page.",
  }),
  sites: Schema.optionalKey(Schema.Array(SitePlatformSchema)).annotateKey({
    description:
      "The websites this server connects: those by address, those by key, and WordPress.com when the server has its sign-in app.",
  }),
}).annotate({
  description:
    "The platforms this server can connect accounts of: those Peal has a way to connect, and whose settings the server has, such as an app registered on the platform or a Google OAuth client. Clients offer only these.",
  identifier: "ConnectablePlatforms",
});

export type ConnectablePlatforms = typeof ConnectablePlatformsSchema.Type;

export const ConnectCallbackSchema = Schema.Struct({
  code: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048))
  ).annotateKey({
    description:
      "The `code` query parameter the platform added, when the sign-in went through. 2048 characters at most.",
  }),
  error: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(256))
  ).annotateKey({
    description:
      "The `error` query parameter the platform added, when the sign-in did not go through. 256 characters at most.",
  }),
  iss: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048))
  ).annotateKey({
    description:
      "The `iss` query parameter, the issuer Bluesky adds. 2048 characters at most.",
  }),
  state: Schema.String.check(Schema.isBetweenLength(1, 256)).annotateKey({
    description:
      "The `state` query parameter, which names the connection. 1 to 256 characters.",
  }),
}).annotate({
  description:
    "What the platform added to the callback page's address: the `state` that names the connection, and either a `code` or an `error`. Bluesky adds the issuer as `iss`.",
  identifier: "ConnectCallback",
});

export type ConnectCallback = typeof ConnectCallbackSchema.Type;

export const ChoosableAccountSchema = Schema.Struct({
  accountId: Schema.String.annotateKey({
    description:
      "The account's id on the platform. `channels.chooseAccounts` takes it in `accountIds`.",
  }),
  avatarUrl: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The address of the account's picture, as the platform serves it. Null when there is none.",
  }),
  connected: Schema.Boolean.annotateKey({
    description:
      "Whether the workspace has a channel for the account already. Choosing it reconnects that channel.",
  }),
  displayName: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The account's name, when the platform shows one besides the handle. Null otherwise.",
  }),
  handle: Schema.String.annotateKey({
    description: "The account's handle on its platform.",
  }),
}).annotate({
  description:
    "An account a sign-in reached, which the member may choose to connect: a Facebook Page, or an Instagram account linked to one.",
  identifier: "ChoosableAccount",
});

export type ChoosableAccount = typeof ChoosableAccountSchema.Type;

export const ConnectOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("connected", {
    channel: ChannelSchema.annotateKey({
      description: "The channel the account became, or the one it reconnected.",
    }),
  }),
  Schema.TaggedStruct("choose", {
    accounts: Schema.Array(ChoosableAccountSchema).annotateKey({
      description: "The accounts the sign-in reached, to choose among.",
    }),
    connection: Schema.NullOr(ChannelConnectionSchema).annotateKey({
      description:
        "The way in the sign-in took, on platforms that have several: a new sign-in for another list of accounts starts with it. Null on other platforms.",
    }),
    expiresAt: InstantSchema.annotateKey({
      description: "When the choice can no longer be made, in UTC (ISO 8601).",
    }),
    selection: Schema.String.annotateKey({
      description:
        "Names this choice: send it back to `channels.chooseAccounts` with the accounts chosen.",
    }),
  }),
]).annotate({
  description:
    "How completing a connection ended: the account became a channel (`connected`), or the sign-in reached several accounts (`choose`), among which the member picks before `expiresAt` with `channels.chooseAccounts`.",
  identifier: "ConnectOutcome",
});

export type ConnectOutcome = typeof ConnectOutcomeSchema.Type;

export const ChooseAccountsSchema = Schema.Struct({
  accountIds: Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 256)))
    .check(Schema.isMinLength(1), Schema.isMaxLength(100))
    .annotateKey({
      description:
        "The `accountId` of each account to connect, from 1 to 100 of those the sign-in listed.",
    }),
  selection: Schema.String.check(Schema.isBetweenLength(1, 256)).annotateKey({
    description: "The `selection` the completed sign-in answered.",
  }),
}).annotate({
  description: "The accounts a member chose among those a sign-in reached.",
  identifier: "ChooseAccounts",
});

export type ChooseAccounts = typeof ChooseAccountsSchema.Type;

/** The longest website address Peal takes. */
export const maxSiteAddressLength = 2048;

export const ConnectSiteSchema = Schema.Struct({
  address: Schema.String.check(
    Schema.isBetweenLength(1, maxSiteAddressLength)
  ).annotateKey({
    description: `The site's address as a visitor types it: its home page, on HTTPS. ${String(maxSiteAddressLength)} characters at most.`,
  }),
  applicationPassword: Schema.String.check(
    Schema.isBetweenLength(1, 200)
  ).annotateKey({
    description:
      "An application password made for Peal on the user's profile page, 200 characters at most. Peal keeps it encrypted and never shows it again.",
  }),
  platform: SitePlatformSchema.annotateKey({
    description: "The kind of website: `wordpress`.",
  }),
  userName: Schema.String.check(Schema.isBetweenLength(1, 200)).annotateKey({
    description:
      "The login name of the user Peal publishes as, 200 characters at most.",
  }),
}).annotate({
  description:
    "A website to connect, with the user Peal publishes as: for WordPress, the user's login name and an application password made for Peal on the user's profile page (WordPress 5.6 and later, over HTTPS).",
  identifier: "ConnectSite",
});

export type ConnectSite = typeof ConnectSiteSchema.Type;

export const ConnectSiteWithKeySchema = Schema.Struct({
  apiKey: Schema.String.check(Schema.isBetweenLength(1, 200)).annotateKey({
    description:
      "The key the member made for Peal: a DEV API key, or a Hashnode personal access token. 200 characters at most. Peal keeps it encrypted and never shows it again.",
  }),
  platform: KeySitePlatformSchema.annotateKey({
    description: "The publishing platform: `devto` or `hashnode`.",
  }),
  publication: Schema.optionalKey(
    Schema.String.check(Schema.isBetweenLength(1, 2048))
  ).annotateKey({
    description:
      "Hashnode: the address of the publication to publish to, such as blog.example.com. Left out, the only publication the token's member has.",
  }),
}).annotate({
  description:
    "An account on a publishing platform to connect, with a key the member made there for Peal: on DEV, an API key from the account's settings (Extensions); on Hashnode, a personal access token from the account's settings (Developer), and the publication to publish to.",
  identifier: "ConnectSiteWithKey",
});

export type ConnectSiteWithKey = typeof ConnectSiteWithKeySchema.Type;

export const SiteSignInCallbackSchema = Schema.Struct({
  code: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048))
  ).annotateKey({
    description:
      "The `code` query parameter the platform added, when the sign-in went through. 2048 characters at most.",
  }),
  error: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(256))
  ).annotateKey({
    description:
      "The `error` query parameter the platform added, when the sign-in did not go through. 256 characters at most.",
  }),
  state: Schema.String.check(Schema.isBetweenLength(1, 256)).annotateKey({
    description:
      "The `state` query parameter, which names the sign-in. 1 to 256 characters.",
  }),
}).annotate({
  description:
    "What a website's platform added to the callback page's address: the `state` that names the sign-in, and either a `code` or an `error`.",
  identifier: "SiteSignInCallback",
});

export type SiteSignInCallback = typeof SiteSignInCallbackSchema.Type;

/** The longest secret or chat name a chat connects with. */
export const maxChatSecretLength = 512;

export const ConnectDiscordChatSchema = Schema.Struct({
  channelId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel to reconnect, as `channels.list` answers it. The webhook must post in that channel's Discord channel. Left out, a new chat is connected, or the one the webhook posts in is reconnected.",
  }),
  platform: Schema.Literal("discord").annotateKey({
    description: "The chat's platform: `discord`.",
  }),
  webhookUrl: Schema.String.annotate({ format: "uri" })
    .check(Schema.isBetweenLength(1, maxChatSecretLength))
    .annotateKey({
      description: `The webhook's address, \`https://discord.com/api/webhooks/<id>/<token>\`, ${String(maxChatSecretLength)} characters at most. Peal keeps it encrypted and never shows it again.`,
    }),
}).annotate({
  description:
    "A Discord channel to connect, by its webhook's address, as the channel's settings give it (Integrations, Webhooks, Copy Webhook URL).",
  identifier: "ConnectDiscordChat",
});

export const ConnectTelegramChatSchema = Schema.Struct({
  botToken: Schema.String.check(Schema.isBetweenLength(1, 128)).annotateKey({
    description:
      "The token of the member's own bot, 128 characters at most. Peal keeps it encrypted and never shows it again.",
  }),
  chat: Schema.String.check(Schema.isBetweenLength(1, 128)).annotateKey({
    description:
      "The chat the bot posts in: its public name (`@name`), or its id (a channel's or a supergroup's starts with -100). 128 characters at most.",
  }),
  channelId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel to reconnect, as `channels.list` answers it. The bot must reach that channel's chat again. Left out, a new chat is connected, or the same chat is reconnected.",
  }),
  platform: Schema.Literal("telegram").annotateKey({
    description: "The chat's platform: `telegram`.",
  }),
}).annotate({
  description:
    "A Telegram channel or group to connect, by the member's own bot, made with Telegram's bot for making bots, and the chat it posts in.",
  identifier: "ConnectTelegramChat",
});

export const ConnectChatSchema = Schema.Union([
  ConnectDiscordChatSchema,
  ConnectTelegramChatSchema,
]).annotate({
  description: "A chat to connect with its platform's secret, by `platform`.",
  identifier: "ConnectChat",
});

export type ConnectChat = typeof ConnectChatSchema.Type;

export const StartSiteSignInSchema = Schema.Struct({
  channelId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel to reconnect, as `channels.list` answers it. The sign-in must reach that channel's site again. Left out, the sign-in connects a new site.",
  }),
}).annotate({
  description:
    "A sign-in on a website's platform, for a new site or to reconnect one.",
  identifier: "StartSiteSignIn",
});

export type StartSiteSignIn = typeof StartSiteSignInSchema.Type;

/** The platform of an account to connect, as a path parameter. */
const connectPlatformParameter = PlatformSchema.annotateKey({
  description:
    "The platform of the account, one of `platforms` in `channels.platforms`.",
});

/** The platform of a website's sign-in, as a path parameter. */
const siteSignInPlatformParameter = OAuthSitePlatformSchema.annotateKey({
  description: "The website's platform: `wordpressCom`.",
});

// Reconnecting adds no channel, so no plan limit refuses it.
const reconnectErrors = [
  Forbidden,
  ConnectFailed,
  PlatformUnreachable,
] as const;

// Connecting a new account needs room in the plan, and, for a platform
// whose calls the billing account pays at the platform's rates (X), a
// payment method on per-account pricing.
const connectErrors = [
  ...reconnectErrors,
  PlanLimitReached,
  UsageAllowanceReached,
] as const;

/** The social accounts connected to a workspace. */
export class ChannelsApi extends HttpApiGroup.make("channels")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(ChannelSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the channels connected to the workspace, oldest first. Their tokens are never shown. Needs channel:read.",
        externalDocs: docsLink("/guides/channels", "Connect channels"),
        summary: "List channels",
      })
    ),
    HttpApiEndpoint.get("find", "/search", {
      error: [Forbidden, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "The page to read, as the page before named it in `nextCursor`, with the same filters. Left out, the first page.",
          })
        ),
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxChannelPageSize, minimum: 1 })
          )
        ).annotateKey({
          description: `How many channels to answer, from 1 to ${String(maxChannelPageSize)}. ${String(defaultChannelPageSize)} when left out.`,
        }),
        platform: Schema.optionalKey(PlatformSchema).annotateKey({
          description: "Only the channels of this platform.",
        }),
        q: Schema.optionalKey(
          Schema.String.check(
            Schema.isBetweenLength(1, maxChannelQueryLength)
          ).annotate({
            description: `Only the channels whose handle, name on the platform or name in the workspace holds this text, whatever its case. 1 to ${String(maxChannelQueryLength)} characters.`,
          })
        ),
        status: Schema.optionalKey(ChannelStatusNameSchema).annotateKey({
          description: "Only the channels in this status.",
        }),
      },
      success: ChannelPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspace's channels a page at a time, oldest first: ${defaultChannelPageSize} unless \`limit\` (at most ${maxChannelPageSize}) says otherwise. Every filter given must hold: \`platform\`, \`status\` (\`active\`, \`refreshNeeded\` or \`disabled\`) and \`q\`, text the channel's handle, the name its platform shows or the name the workspace gave it holds, whatever its case. \`counts\` says how many channels the platform and text match in each status, whatever the status asked for. Pass the page's \`nextCursor\` as \`cursor\`, with the same filters, for the next page; a cursor no page gave is a bad request. Needs channel:read.`,
        externalDocs: docsLink("/guides/channels", "Connect channels"),
        summary: "Search channels",
      })
    ),
    HttpApiEndpoint.get("platforms", "/platforms", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: ConnectablePlatformsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the platforms this server can connect accounts of, in Peal's order. A platform that needs a setting the server lacks, such as an app registered on LinkedIn, X or Meta or a Google OAuth client, is left out. `platforms` are those with a sign-in page; the chats, which connect with a secret (connectChat), are in `chats`, and the websites in `sites`. Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels#connect",
          "Connect an account"
        ),
        summary: "List connectable platforms",
      })
    ),
    HttpApiEndpoint.post("connectSite", "/websites", {
      error: [...connectErrors, SiteNotConnected, SiteConnectLimited],
      headers: workspaceHeaders,

      payload: ConnectSiteSchema,
      success: ChannelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Connects a website, to publish articles to it: a WordPress site, by its address, the login name of the user Peal publishes as and an application password made for Peal on that user's profile page. Peal finds the site's REST API, checks the user may publish posts and upload files, and keeps the password encrypted. The site must be on HTTPS at a public address (SiteNotConnected `addressNotAllowed`); one that has no WordPress REST API is `notWordPress`, a refused password `credentialsRefused`, a user who may not publish `cannotPublish`. A site that does not answer, or fails on its side, is PlatformUnreachable. The REST API must be on the same site as the home page (`addressNotAllowed`). A site the workspace has already, at the same home page, is reconnected with the new password, even where its API's address changed. A site counts as one channel: a new one needs room in the workspace's plan (PlanLimitReached), checked before the site is called. A workspace tries 30 times an hour at most (SiteConnectLimited). Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels/websites",
          "Websites and articles"
        ),
        summary: "Connect a website",
      })
    ),
    HttpApiEndpoint.post("connectSiteWithKey", "/websites/keys", {
      error: [...connectErrors, SiteNotConnected, SiteConnectLimited],
      headers: workspaceHeaders,

      payload: ConnectSiteWithKeySchema,
      success: ChannelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Connects an account on a publishing platform, to publish articles to it, with a key the member made there for Peal: on DEV (`devto`), an API key from the account's settings (Extensions); on Hashnode (`hashnode`), a personal access token from the account's settings (Developer) and the publication's address in `publication`, which may be left out when the member has only one. Peal checks the key on the platform and keeps it encrypted; the channel is the account the key belongs to, on Hashnode the publication. A key the platform refuses is SiteNotConnected `credentialsRefused`; a Hashnode publication that is not found is `publicationNotFound`, one of a team that lists the member as a contributor `cannotPublish` (a member the publication keeps private is connected, and the first article says whether they may publish), one to name among several `publicationRequired`, and one without Hashnode's Pro plan, which its API needs for every request, `planRequired`; a platform that does not answer, or fails on its side, is PlatformUnreachable. An account the workspace has already is reconnected with the new key. An account counts as one channel: a new one needs room in the workspace's plan (PlanLimitReached), checked before the platform is called when the workspace has no channel of it. A workspace tries 30 times an hour at most, all ways of connecting a website together (SiteConnectLimited). Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels/websites",
          "Websites and articles"
        ),
        summary: "Connect a website with a key",
      })
    ),
    HttpApiEndpoint.post("connectChat", "/chats", {
      error: [
        ...connectErrors,
        ChannelNotFound,
        ChatNotConnected,
        ChatConnectLimited,
      ],
      headers: workspaceHeaders,

      payload: ConnectChatSchema,
      success: ChannelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Connects a chat, to post to it, with a secret its member pastes, no sign-in page: a Discord channel (`discord`) by its webhook's address, from the channel's settings (Integrations, Webhooks); a Telegram channel or group (`telegram`) by the token of the member's own bot and the chat, its public name (`@name`) or its id. Peal checks on the platform that the secret posts there, and keeps it encrypted: both platforms carry it in their addresses, which Peal never logs. An address that is not a Discord webhook's is ChatNotConnected `addressNotAWebhook`, before any call; a webhook Discord does not have `webhookNotFound`, one that does not post messages `webhookKindNotSupported`; a bot's token Telegram refuses `credentialsRefused`, a chat it does not know or the bot is not in `chatNotFound`, a private chat `chatKindNotSupported`, and a chat the bot may not post in `cannotPost` (in a channel, the bot must be an administrator who may post messages). A platform that does not answer, or fails on its side, is PlatformUnreachable. One channel per chat: the same chat again (another webhook of the same Discord channel, say) reconnects its channel with the new secret. With `channelId`, it reconnects that channel, and the secret must reach its chat again (ConnectFailed `accountMismatch`). A chat counts as one channel: a new one needs room in the workspace's plan (PlanLimitReached), checked before the platform is called when the workspace has no chat of that platform. A workspace tries 30 times an hour at most (ChatConnectLimited). A server without its token keyring answers ConnectFailed `notConfigured`. Needs channel:connect.",
        externalDocs: docsLink("/guides/channels", "Connect channels"),
        summary: "Connect a chat",
      })
    ),
    HttpApiEndpoint.post("startSiteSignIn", "/websites/sign-in/:platform", {
      error: [
        ...connectErrors,
        ChannelNotFound,
        SiteNotConnected,
        SiteConnectLimited,
      ],
      headers: workspaceHeaders,
      params: { platform: siteSignInPlatformParameter },
      payload: StartSiteSignInSchema,
      success: AuthorizationSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Starts connecting a website by signing in on its platform: on WordPress.com (`wordpressCom`), a site there or a Jetpack site the member reaches there, which the member picks on WordPress.com's page. Answers with that page, where the browser goes next; the connection is tied to the caller and the workspace, and must be completed within 15 minutes. With `channelId`, it reconnects that channel, and the sign-in must reach its site again. A server without the platform's app answers ConnectFailed `notConfigured`. A new site needs room in the workspace's plan (PlanLimitReached), checked now when the workspace has no site of that platform. A workspace tries 30 times an hour at most, all ways of connecting a website together (SiteConnectLimited). Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels/websites",
          "Websites and articles"
        ),
        summary: "Start signing in to a website",
      })
    ),
    HttpApiEndpoint.post(
      "completeSiteSignIn",
      "/websites/sign-in/:platform/callback",
      {
        error: [
          ...connectErrors,
          ChannelNotFound,
          SiteNotConnected,
          SiteConnectLimited,
        ],
        headers: workspaceHeaders,
        params: { platform: siteSignInPlatformParameter },
        payload: SiteSignInCallbackSchema,
        success: ChannelSchema,
      }
    ).annotateMerge(
      OpenApi.annotations({
        description:
          "Completes a website sign-in with what the platform sent back: the site becomes a channel of the workspace, or the channel it reconnects takes its new token. Only the member who started it can complete it, once. A member who may not publish posts and upload files on the site is SiteNotConnected `cannotPublish`; a reconnect that reached another site ConnectFailed `accountMismatch`. A new site needs room in the workspace's plan (PlanLimitReached). Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels/websites",
          "Websites and articles"
        ),
        summary: "Complete signing in to a website",
      })
    ),
    HttpApiEndpoint.post("connect", "/connect/:platform", {
      error: connectErrors,
      headers: workspaceHeaders,
      params: { platform: connectPlatformParameter },
      payload: ConnectChannelSchema,
      success: AuthorizationSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Starts connecting an account of the platform: answers with the platform's sign-in page, where the browser goes next. For Instagram, `connection` picks Instagram Login (the professional account itself, no Facebook Page needed), Facebook Login (the accounts linked to the caller's Pages) or Unified login (`unifiedLogin`: the accounts a business portfolio shares, signing in with Instagram or Facebook, no Facebook Page needed); without it, the server's preferred way. The connection is tied to the caller and the workspace, and must be completed within 15 minutes. On a server that bills, a workspace whose plan allows no more channels gets PlanLimitReached, and an X account needs a payment method on per-account pricing, as X's calls are billed at X's rates (UsageAllowanceReached `xApi`, `paymentMethodRequired` without one). Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels#connect",
          "Connect an account"
        ),
        summary: "Start connecting an account",
      })
    ),
    HttpApiEndpoint.post("completeConnect", "/connect/:platform/callback", {
      error: [...connectErrors, ChannelNotFound],
      headers: workspaceHeaders,
      params: { platform: connectPlatformParameter },
      payload: ConnectCallbackSchema,
      success: ConnectOutcomeSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Completes a connection with what the platform sent back: the account becomes a channel of the workspace, or the channel it reconnects takes its new tokens. When the sign-in reached several accounts, as the Pages a Facebook user manages, the answer lists them instead, to choose with chooseAccounts. Only the member who started the connection can complete it, once. A new account needs room in the workspace's plan (PlanLimitReached), and, on a server that bills, an X account a payment method (UsageAllowanceReached `xApi`). Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels#connect",
          "Connect an account"
        ),
        summary: "Complete connecting an account",
      })
    ),
    HttpApiEndpoint.post("chooseAccounts", "/connect/:platform/accounts", {
      error: [...connectErrors, ChannelNotFound],
      headers: workspaceHeaders,
      params: { platform: connectPlatformParameter },
      payload: ChooseAccountsSchema,
      success: Schema.Array(ChannelSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Connects the accounts the member chose among those a completed sign-in listed: each becomes a channel of the workspace, or reconnects the one it has. The new accounts chosen need room in the workspace's plan, all of them: otherwise none is connected (PlanLimitReached), and the choice can be made again with fewer. Only the member who completed the sign-in can choose, within 15 minutes, and once an account is connected: a choice that failed before connecting any can be made again. Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels#connect",
          "Connect an account"
        ),
        summary: "Choose the accounts to connect",
      })
    ),
    HttpApiEndpoint.post("reconnect", "/:channelId/reconnect", {
      error: [...reconnectErrors, ChannelNotFound],
      headers: workspaceHeaders,
      params: { channelId: channelIdParameter },
      query: {
        // `true` also asks the account for its direct messages, where the
        // platform asks for them apart (Bluesky's chat).
        messages: Schema.optionalKey(
          Schema.Literals(["true", "false"]).annotate({
            description:
              "`true` also asks the account for its direct messages, where the platform asks for them apart. `false` when left out.",
          })
        ),
        // `true` also asks to repost the account's own posts, where the
        // platform asks for that apart (Bluesky), for a follow-up rule.
        reposts: Schema.optionalKey(
          Schema.Literals(["true", "false"]).annotate({
            description:
              "`true` also asks to repost the account's own posts, where the platform asks for that apart (Bluesky). `false` when left out.",
          })
        ),
      },
      success: AuthorizationSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Starts reconnecting a channel whose token stopped working or is about to: answers with the platform's sign-in page. Completing it must sign in to the same account. A channel the workspace has takes no room in its plan, so no plan limit refuses it. With `messages=true`, the sign-in also asks for the account's direct messages where the platform asks for them apart: on Bluesky, the chat methods' permissions; on a Facebook Page or an Instagram account, Meta's messaging permissions, where the server reads their messages. Turning a channel's messages on needs them (`inbox.messages.setChannel` answers 409 `InboxActionUnavailable`, `reconnect`, until they are granted). A reconnect of a Bluesky channel that granted them asks them again, so its messages stay readable. With `reposts=true`, a Bluesky sign-in also asks to repost the account's own posts, which a follow-up rule that reposts there needs (its channel shows `reconnect` until it is granted); a reconnect of a channel that granted it asks it again. Needs channel:connect.",
        externalDocs: docsLink("/guides/channels#reconnect", "Reconnect"),
        summary: "Start reconnecting a channel",
      })
    ),
    HttpApiEndpoint.patch("update", "/:channelId", {
      error: [Forbidden, ChannelNotFound],
      headers: workspaceHeaders,
      params: { channelId: channelIdParameter },
      payload: ChannelUpdateSchema,
      success: ChannelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Gives the channel the name the workspace calls it by (\`label\`, ${maxChannelLabelLength} characters at most, on one line), or takes it back with null. The name is Peal's own: it is shown beside the handle and name the platform gives the account, which stay, and is sent to no platform. Needs channel:connect.`,
        externalDocs: docsLink("/guides/channels#name", "Name a channel"),
        summary: "Rename a channel",
      })
    ),
    HttpApiEndpoint.post("disable", "/:channelId/disable", {
      error: [Forbidden, ChannelNotFound],
      headers: workspaceHeaders,
      params: { channelId: channelIdParameter },
      success: ChannelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Turns the channel off: nothing goes out on it until it is turned back on. It keeps its connection, its history, its name and its place in the plan's count, and no reconnect reminder is sent meanwhile. A post that reaches its time while the channel is off fails on that channel (`channelDisabled`) and goes out on its others; it is not sent later. A channel already off stays as it is. Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels#turn-off",
          "Turn a channel off"
        ),
        summary: "Turn a channel off",
      })
    ),
    HttpApiEndpoint.post("enable", "/:channelId/enable", {
      error: [Forbidden, ChannelNotFound],
      headers: workspaceHeaders,
      params: { channelId: channelIdParameter },
      success: ChannelSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Turns a channel back on. It posts again at once, or has the status `refreshNeeded` when its token stopped working or ran out while it was off: reconnect the account then. A channel that is on stays as it is. Needs channel:connect.",
        externalDocs: docsLink(
          "/guides/channels#turn-off",
          "Turn a channel off"
        ),
        summary: "Turn a channel back on",
      })
    ),
    HttpApiEndpoint.delete("disconnect", "/:channelId", {
      error: [Forbidden, ChannelNotFound],
      headers: workspaceHeaders,
      params: { channelId: channelIdParameter },
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Disconnects a channel from the workspace: the channel and the tokens Peal holds for it are deleted, and nothing more is posted on it. Needs channel:disconnect.",
        externalDocs: docsLink("/guides/channels#disconnect", "Disconnect"),
        summary: "Disconnect a channel",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/channels") {}
