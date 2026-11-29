import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { ConnectFailed } from "./connect-failed.ts";
import { ConnectLinkNotFound } from "./connect-link-not-found.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { HostedConnectFailureSchema } from "./hosted-connect-failed.ts";
import { InstantSchema } from "./instant.ts";
import { ChannelConnectionSchema, PlatformSchema } from "./platform.ts";
import { ReturnUrlNotAllowed } from "./return-url-not-allowed.ts";
import { TooManyConnectLinks } from "./too-many-connect-links.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

// A connect link lets whoever owns a social account connect it to a
// workspace on a hosted page, without a Peal account. The server's rules
// (src/channels/domain/connect-link.ts) are the source of the limits
// below; a test keeps them equal.

/** How long a link works unless its creator says otherwise, in hours. */
export const defaultConnectLinkHours = 168;

export const minConnectLinkHours = 1;

export const maxConnectLinkHours = 720;

/** How many times a link's sign-in may be started. */
export const maxConnectLinkStarts = 20;

/** How many links of a workspace may wait to be used at once. */
export const maxPendingConnectLinks = 100;

/** How long a link is kept once it is over, in days. */
export const connectLinkRetentionDays = 30;

/** The longest return address a link takes. */
export const maxReturnUrlLength = 2048;

export const ConnectLinkLocaleSchema = Schema.Literals(["en", "fr"]).annotate({
  description: "A language a hosted page is written in: `en` or `fr`.",
  identifier: "ConnectLinkLocale",
});

export const ConnectLinkStatusSchema = Schema.Literals([
  "pending",
  "completed",
  "revoked",
  "expired",
]).annotate({
  description:
    "Where a connect link stands. `pending`: waiting to be used. `completed`: used. `revoked`: taken back. `expired`: past its time.",
  identifier: "ConnectLinkStatus",
});

export type ConnectLinkStatus = typeof ConnectLinkStatusSchema.Type;

const channelIdOf = Schema.String.annotate({ format: "uuid" });

export const ConnectLinkSchema = Schema.Struct({
  channelId: Schema.NullOr(channelIdOf).annotateKey({
    description:
      "The id of the channel the link reconnects. Null when it connects a new account.",
  }),
  channelIds: Schema.Array(channelIdOf).annotateKey({
    description:
      "The ids of the channels the link connected or reconnected: every one once `completed`, and, for a link of several platforms, those connected so far.",
  }),
  connectedPlatforms: Schema.Array(PlatformSchema).annotateKey({
    description: "The platforms of `platforms` the link connected so far.",
  }),
  completedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the link was used or revoked, in UTC (ISO 8601). Null while it waits, and once it expired.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the link was created, in UTC (ISO 8601).",
  }),
  expiresAt: InstantSchema.annotateKey({
    description: "When the link stops working, in UTC (ISO 8601).",
  }),
  failedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the link's last sign-in failed, in UTC (ISO 8601), if one failed since it last worked. Null otherwise.",
  }),
  failure: Schema.NullOr(HostedConnectFailureSchema).annotateKey({
    description:
      "How the link's last sign-in failed, if one failed since it last worked. Null otherwise.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The connect link's id.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The first of `platforms`.",
  }),
  platforms: Schema.Array(PlatformSchema).annotateKey({
    description:
      "Every platform the link connects, each once, in the order its page offers them.",
  }),
  returnUrl: Schema.NullOr(
    Schema.String.annotate({ format: "uri" })
  ).annotateKey({
    description:
      "Where the hosted page sends people once done. Null when the link has none.",
  }),
  status: ConnectLinkStatusSchema.annotateKey({
    description: "Where the link stands.",
  }),
}).annotate({
  description:
    "A link that lets whoever owns a social account connect it to the workspace on a hosted page, without a Peal account. Its token is never shown again: only the address answered when it was created holds it.",
  identifier: "ConnectLink",
});

export type ConnectLink = typeof ConnectLinkSchema.Type;

const linkPlatforms = Schema.Array(PlatformSchema).check(
  Schema.isMinLength(1),
  Schema.makeFilter(
    (platforms: readonly string[]) =>
      new Set(platforms).size === platforms.length,
    { expected: "each platform once" }
  )
);

export const NewConnectLinkSchema = Schema.Struct({
  channelId: Schema.optionalKey(channelIdOf).annotateKey({
    description:
      "The id of a channel to reconnect, as `channels.list` answers it, instead of connecting a new account: only a sign-in to the channel's own account goes through.",
  }),
  connection: Schema.optionalKey(ChannelConnectionSchema).annotateKey({
    description:
      "The way in, on the platforms that have several: for Instagram, Instagram Login or Facebook Login; for LinkedIn, the member's profile or the company pages they manage. Left out, the server's first. With several platforms, it applies to the one it belongs to.",
  }),
  expiresInHours: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({
        maximum: maxConnectLinkHours,
        minimum: minConnectLinkHours,
      })
    )
  ).annotateKey({
    description: `How long the link works, in hours, from ${String(minConnectLinkHours)} to ${String(maxConnectLinkHours)}. ${String(defaultConnectLinkHours)} when left out.`,
  }),
  locale: Schema.optionalKey(ConnectLinkLocaleSchema).annotateKey({
    description:
      "The language the hosted page opens in. Left out, the visitor's own.",
  }),
  platform: Schema.optionalKey(PlatformSchema).annotateKey({
    description:
      "The platform the link connects. Give it or `platforms`, never both.",
  }),
  platforms: Schema.optionalKey(linkPlatforms).annotateKey({
    description:
      "Several platforms the link connects, each once, in the order its page offers them. Give it or `platform`, never both; only one with `channelId`.",
  }),
  returnUrl: Schema.optionalKey(
    Schema.String.annotate({ format: "uri" }).check(
      Schema.isBetweenLength(1, maxReturnUrlLength)
    )
  ).annotateKey({
    description: `Where the hosted page sends people once done, ${String(maxReturnUrlLength)} characters at most. Its origin must be one the workspace's partner account registered.`,
  }),
})
  .annotate({
    description:
      "A connect link to create: the platform or platforms it connects, and optionally the channel it reconnects, how long it works and where its page sends people once done.",
  })
  .check(
    Schema.makeFilter(
      (link: {
        readonly platform?: string;
        readonly platforms?: readonly string[];
      }) => (link.platform === undefined) !== (link.platforms === undefined),
      { expected: "either platform or platforms" }
    ),
    Schema.makeFilter(
      (link: {
        readonly channelId?: string;
        readonly platforms?: readonly string[];
      }) =>
        link.channelId === undefined ||
        link.platforms === undefined ||
        link.platforms.length === 1,
      { expected: "one platform to reconnect a channel" }
    )
  )
  .annotate({ identifier: "NewConnectLink" });

export type NewConnectLink = typeof NewConnectLinkSchema.Type;

export const CreatedConnectLinkSchema = Schema.Struct({
  link: ConnectLinkSchema.annotateKey({
    description: "The link, as `channels.connectLinks.get` answers it.",
  }),
  url: Schema.String.annotate({ format: "uri" }).annotateKey({
    description:
      "The address to hand to the account's owner, shown this once: it holds the link's token, of which Peal keeps only a digest.",
  }),
}).annotate({
  description: "A connect link just created, with the address that opens it.",
  identifier: "CreatedConnectLink",
});

export type CreatedConnectLink = typeof CreatedConnectLinkSchema.Type;

const link = {
  linkId: Schema.String.annotate({
    description:
      "The connect link's id, as `channels.connectLinks.create` answers it.",
    format: "uuid",
  }),
};

/** A workspace's connect links. */
export class ConnectLinksApi extends HttpApiGroup.make("channels.connectLinks")
  .add(
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        ConnectFailed,
        ChannelNotFound,
        ReturnUrlNotAllowed,
        TooManyConnectLinks,
      ],
      headers: workspaceHeaders,

      payload: NewConnectLinkSchema,
      success: CreatedConnectLinkSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Creates a link to hand to whoever owns an account of \`platform\`, or accounts of each of \`platforms\`: it opens a hosted page where they sign in at the platform and, when the sign-in reaches several accounts, pick those to connect, without a Peal account. With \`platforms\`, the page offers each in turn, and the link waits until each one connected an account, or it is revoked or expires: \`connectedPlatforms\` and \`channelIds\` say what it connected so far. The answer holds the link's address, shown this once. The link works once, for ${defaultConnectLinkHours} hours unless \`expiresInHours\` (${minConnectLinkHours} to ${maxConnectLinkHours}) says otherwise; with \`channelId\`, it reconnects that channel, and only a sign-in to the channel's own account goes through. \`returnUrl\` is where the page sends them once done, with \`peal_link\` (the link's id) and \`peal_status\` (\`connected\`, \`cancelled\` or \`failed\`) in its query: read the link by its id to know what was connected, as anyone can write those parameters. Its origin must be one the workspace's partner account registered, exactly (422 \`ReturnUrlNotAllowed\` otherwise, and for a workspace without a partner account). Whoever holds the address can connect an account of theirs to the workspace until it is used, revoked or expired: hand it over a channel you trust, and revoke it when it is no longer needed. A platform this server cannot connect answers 422 \`ConnectFailed\`. A workspace has ${maxPendingConnectLinks} links waiting at most. Needs channel:connect.`,
        externalDocs: docsLink(
          "/developers/embedding#connect",
          "Let a customer connect their accounts"
        ),
        summary: "Create a connect link",
      })
    ),
    HttpApiEndpoint.get("list", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(ConnectLinkSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspace's connect links, newest first, the last 100: those waiting, and those used, revoked or expired in the last ${connectLinkRetentionDays} days. Needs channel:read.`,
        externalDocs: docsLink(
          "/developers/embedding#connect",
          "Let a customer connect their accounts"
        ),
        summary: "List connect links",
      })
    ),
    HttpApiEndpoint.get("get", "/:linkId", {
      error: [Forbidden, ConnectLinkNotFound],
      headers: workspaceHeaders,
      params: link,
      success: ConnectLinkSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "One connect link of the workspace: where it stands, the channels it connected once `completed`, and how its last sign-in failed. Read it when a browser comes back to your return address, or on `channel.connected`. Needs channel:read.",
        externalDocs: docsLink(
          "/developers/embedding#connect",
          "Let a customer connect their accounts"
        ),
        summary: "Get a connect link",
      })
    ),
    HttpApiEndpoint.delete("revoke", "/:linkId", {
      error: [Forbidden, ConnectLinkNotFound],
      headers: workspaceHeaders,
      params: link,
      success: ConnectLinkSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Takes a connect link back: it opens nothing more, and a sign-in in progress through it does not complete. A link already used, revoked or expired stays as it is. Answers the link as it now stands. Needs channel:connect.",
        externalDocs: docsLink(
          "/developers/embedding#connect",
          "Let a customer connect their accounts"
        ),
        summary: "Revoke a connect link",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/channels/connect-links") {}
