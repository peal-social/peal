import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { TargetOptionsSchema } from "peal-domain-shared/TargetOptions";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  ConnectLinkNotFound,
  ContentRejected,
  IdempotencyKeyReused,
  InvalidCursor,
  MessagesUnavailable,
  PlatformNotSupported,
  SocialAccountNotFound,
  TooManyConnectLinks,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import {
  PlatformRateLimited,
  PlatformUnreachable,
  SocialAccountCannotPost,
} from "./LookupsGroup.ts";
import { pageOf, pageQuery } from "./Page.ts";
import { notReplayed } from "./Replay.ts";

// The social accounts a workspace connected, `/api/v1/social-accounts`, and
// its connect links, `/api/v1/connect-links`. Connecting through a sign-in
// on the platform happens in the web app and on connect links' pages, not
// here.

export const maxSocialAccountPageSize = 100;
export const defaultSocialAccountPageSize = 50;
/** How long a connect link may be used, in hours: the social accounts model's own bounds. */
export const minConnectLinkHours = 1;
export const maxConnectLinkHours = 720;
export const defaultConnectLinkHours = 168;

export const SocialAccountStatusSchema = Schema.Literals([
  "pending",
  "active",
  "reconnectNeeded",
  "disabled",
]).annotate({
  identifier: "SocialAccountStatus",
  description:
    "`pending` while its sign-in is being admitted, `active`, `reconnectNeeded` once its token stopped working, `disabled` while turned off.",
});

const socialAccountFields = {
  id: Schema.String,
  platform: Schema.String.annotate({
    description: "The platform it is on: `mastodon`, `bluesky`, `linkedin`, a website's platform…",
  }),
  login: Schema.NullOr(Schema.String).annotate({
    description:
      "How it signed in where a platform offers several ways (`linkedinPage`); null otherwise.",
  }),
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  label: Schema.NullOr(Schema.String).annotate({
    description: "The name the workspace calls it by, never sent anywhere; null for none.",
  }),
  status: SocialAccountStatusSchema,
};

export const SocialAccountSchema = Schema.Struct(socialAccountFields).annotate({
  identifier: "SocialAccount",
});

export const SocialAccountDetailsSchema = Schema.Struct({
  ...socialAccountFields,
  scopes: Schema.Array(Schema.String).annotate({
    description: "The permissions the platform granted.",
  }),
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When its token runs out unless it is renewed; null when it does not.",
  }),
  connectedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "SocialAccountDetails" });

export const SocialAccountPageSchema = pageOf(SocialAccountSchema, "SocialAccountPage");

export const RenameSchema = Schema.Struct({
  label: Schema.NullOr(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  ).annotate({
    description: "The name the workspace calls the social account by; null takes it back.",
  }),
}).annotate({ identifier: "SocialAccountRename" });

export const SocialAccountDefaultsSchema = Schema.Struct({
  socialAccountId: Schema.String,
  options: Schema.NullOr(TargetOptionsSchema).annotate({
    description:
      "Saved platform-specific default options for new posts on this social account; null when none are kept.",
  }),
}).annotate({ identifier: "SocialAccountDefaults" });

export const SetSocialAccountDefaultsSchema = Schema.Struct({
  /** Platform-specific options to save as defaults for this social account (must match its platform and name no media library files). */
  options: TargetOptionsSchema,
}).annotate({ identifier: "SetSocialAccountDefaults" });

export const SetSocialAccountMessagesSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description:
      "`true` to turn direct message ingestion and replies on; `false` to turn them off and forget stored conversations.",
  }),
}).annotate({
  identifier: "SetSocialAccountMessages",
  description: "Request body for turning direct messages on or off for a social account.",
});

export const SocialAccountMessagesStatusSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({ description: "The connected social account id." }),
  enabled: Schema.Boolean.annotate({
    description: "Whether direct messages are currently turned on for this social account.",
  }),
  nextReadAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "When Peal next reads direct messages for this social account; null when turned off.",
  }),
}).annotate({
  identifier: "SocialAccountMessagesStatus",
  description: "Direct messaging opt-in state for a connected social account.",
});

export const ReconnectReasonSchema = Schema.Literals(["tokenRejected", "tokenExpired"]).annotate({
  identifier: "ReconnectReason",
});

export const SocialAccountHealthSchema = Schema.Struct({
  id: Schema.String,
  platform: Schema.String,
  handle: Schema.String,
  status: SocialAccountStatusSchema,
  healthy: Schema.Boolean.annotate({
    description:
      "True when the account is active, its token is valid, and all required publishing scopes are present.",
  }),
  tokenValid: Schema.Boolean.annotate({
    description:
      "False when the token was rejected or expired and the account must be reconnected.",
  }),
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When the current token runs out unless renewed; null when lasting.",
  }),
  tokenRenews: Schema.Boolean.annotate({
    description: "Whether Peal renews the token automatically before `tokenExpiresAt`.",
  }),
  scopes: Schema.Array(Schema.String).annotate({
    description: "OAuth scopes granted to this account.",
  }),
  missingScopes: Schema.Array(Schema.String).annotate({
    description: "Required publishing scopes missing from `scopes`, if any.",
  }),
  reconnectNeeded: Schema.Boolean.annotate({
    description: "Whether the account needs to be reconnected on its platform.",
  }),
  reconnectReason: Schema.NullOr(ReconnectReasonSchema).annotate({
    description: "Why reconnection is needed (`tokenRejected` or `tokenExpired`); null otherwise.",
  }),
}).annotate({ identifier: "SocialAccountHealth" });

export const SocialAccountHealthListSchema = Schema.Struct({
  summary: Schema.Struct({
    total: Schema.Int,
    healthy: Schema.Int,
    unhealthy: Schema.Int,
    reconnectNeeded: Schema.Int,
    disabled: Schema.Int,
    pending: Schema.Int,
  }),
  items: Schema.Array(SocialAccountHealthSchema),
}).annotate({ identifier: "SocialAccountHealthList" });

export const ExternalPostSchema = Schema.Struct({
  platformPostId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  text: Schema.String,
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
  mediaType: Schema.Literals(["text", "image", "video", "carousel", "unknown"]),
  likes: Schema.NullOr(Schema.Int),
  comments: Schema.NullOr(Schema.Int),
  shares: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "ExternalPost" });

export const ExternalPostPageSchema = Schema.Struct({
  items: Schema.Array(ExternalPostSchema),
  nextCursor: Schema.NullOr(Schema.String).annotate({
    description: "Opaque platform cursor for the next page; null when there are no more posts.",
  }),
}).annotate({ identifier: "ExternalPostPage" });

export const ExternalPostsQuerySchema = Schema.Struct({
  limit: Schema.optionalKey(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: 50 }),
    ).annotate({
      description: "Maximum number of recent posts to return (1 to 50; 20 by default).",
    }),
  ),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)).annotate({
      description: "Platform pagination cursor returned by the previous page's `nextCursor`.",
    }),
  ),
}).annotate({ identifier: "ExternalPostsQuery" });

const socialAccountId = { socialAccountId: Schema.String };
const accountErrors = [...workspaceErrors, SocialAccountNotFound];
const accountsDocs = (label: string, description: string) =>
  OpenApi.annotations({
    description,
    externalDocs: docsLink("/peal-creative/channels", "Social accounts"),
    override: tagLabel(label),
  });

export class SocialAccountsGroup extends HttpApiGroup.make("socialAccounts")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: pageQuery(maxSocialAccountPageSize),
      success: SocialAccountPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the social accounts",
        description: `Lists the workspace's social accounts, by id, ${defaultSocialAccountPageSize} a page unless \`limit\` says otherwise. Needs social-accounts:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("healthSummary", "/health", {
      headers: workspaceHeaders,
      success: SocialAccountHealthListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get health of all social accounts",
        description:
          "Reports token validity, expiry, automatic renewal status, granted and missing publishing scopes, and reconnect reasons for every social account in the workspace without exposing any tokens or secrets. Needs social-accounts:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:socialAccountId", {
      headers: workspaceHeaders,
      params: socialAccountId,
      success: SocialAccountDetailsSchema,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a social account",
        description:
          "Answers one social account: its platform, handle and picture, the name the workspace gave it, where it stands, the permissions the platform granted and when its token runs out. Never a token. Needs social-accounts:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("rename", "/:socialAccountId", {
      headers: commandHeaders,
      params: socialAccountId,
      payload: RenameSchema,
      success: SocialAccountDetailsSchema,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Rename a social account",
        description:
          "Gives a social account the name the workspace calls it by, shown beside the platform's handle and never sent anywhere; null takes it back. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("disable", "/:socialAccountId/disable", {
      headers: commandHeaders,
      params: socialAccountId,
      success: SocialAccountDetailsSchema,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Turn a social account off",
        description:
          "Turns a social account off: nothing is posted, read or warned about through it until it is turned back on, and it still counts in the plan. One already off changes nothing. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("enable", "/:socialAccountId/enable", {
      headers: commandHeaders,
      params: socialAccountId,
      success: SocialAccountDetailsSchema,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Turn a social account back on",
        description:
          "Turns a social account that was turned off back on. One whose token stopped working meanwhile then asks to be reconnected. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("disconnect", "/:socialAccountId", {
      headers: commandHeaders,
      params: socialAccountId,
      success: HttpApiSchema.NoContent,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Disconnect a social account",
        description:
          "Disconnects a social account from the workspace: its token is deleted and it leaves the plan. Connecting the same account later makes a new social account. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("health", "/:socialAccountId/health", {
      headers: workspaceHeaders,
      params: socialAccountId,
      success: SocialAccountHealthSchema,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a social account's health",
        description:
          "Reports token validity, expiry, automatic renewal status, granted and missing publishing scopes, and reconnect reason for one social account without exposing any tokens or secrets. Needs social-accounts:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("listPosts", "/:socialAccountId/posts", {
      headers: workspaceHeaders,
      params: socialAccountId,
      query: ExternalPostsQuerySchema,
      success: ExternalPostPageSchema,
      error: [
        ...accountErrors,
        PlatformNotSupported,
        SocialAccountCannotPost,
        PlatformUnreachable,
        PlatformRateLimited,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List recent posts published on the platform",
        description:
          "Reads recent posts published directly on the connected platform account (whether published through Peal or directly on the platform), for external-post commenting, analytics, and boosting. Supported on Mastodon, Bluesky, Instagram, Facebook, Threads, YouTube, and Pinterest. Needs social-accounts:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getDefaults", "/:socialAccountId/defaults", {
      headers: workspaceHeaders,
      params: socialAccountId,
      success: SocialAccountDefaultsSchema,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a social account's default options",
        description:
          "Answers the default platform options saved for new posts on this social account, or `options: null` when none are saved. Needs post:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setDefaults", "/:socialAccountId/defaults", {
      headers: commandHeaders,
      params: socialAccountId,
      payload: SetSocialAccountDefaultsSchema,
      success: SocialAccountDefaultsSchema,
      error: [...accountErrors, ContentRejected],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Set a social account's default options",
        description:
          "Saves platform-specific default options for new posts on this social account, replacing any previously saved defaults. Options must belong to the account's platform and may not reference media library files. Needs post:update.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("clearDefaults", "/:socialAccountId/defaults", {
      headers: commandHeaders,
      params: socialAccountId,
      success: HttpApiSchema.NoContent,
      error: accountErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Clear a social account's default options",
        description:
          "Removes any default platform options saved for this social account. Clearing an account that has no saved defaults succeeds without changes. Needs post:update.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setMessages", "/:socialAccountId/messages", {
      headers: commandHeaders,
      params: socialAccountId,
      payload: SetSocialAccountMessagesSchema,
      success: SocialAccountMessagesStatusSchema,
      error: [...accountErrors, MessagesUnavailable, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Turn direct messages on or off for a social account",
        description:
          "Turns direct message reading and sending on (`enabled: true`) or off (`enabled: false`, immediately forgetting stored conversations) for a connected social account. Requires a human session (`messages:manage`).",
      }),
    ),
  )
  .annotateMerge(
    accountsDocs(
      "Social accounts",
      "The accounts a workspace has connected on each platform. List them to get the ids a post targets, check that each can still publish, and rename, turn off or disconnect one.",
    ),
  )
  .prefix("/api/v1/social-accounts") {}

export const ConnectLinkStatusSchema = Schema.Literals([
  "pending",
  "completed",
  "revoked",
  "expired",
]).annotate({
  identifier: "ConnectLinkStatus",
});

export const ConnectLinkSchema = Schema.Struct({
  id: Schema.String.annotate({
    description: "The link's id: the SHA-256 of the token in its address, which Peal never keeps.",
  }),
  status: ConnectLinkStatusSchema,
  platforms: Schema.Array(Schema.String).annotate({
    description: "The platforms it connects an account of.",
  }),
  connectedPlatforms: Schema.Array(Schema.String).annotate({
    description: "Those it connected one of already.",
  }),
  socialAccountIds: Schema.Array(Schema.String).annotate({
    description: "The social accounts it connected.",
  }),
  socialAccountId: Schema.NullOr(Schema.String).annotate({
    description:
      "The social account it connects again, for a link made to reconnect one; null otherwise.",
  }),
  expiresAt: Schema.DateTimeUtc,
}).annotate({ identifier: "ConnectLink" });

export const NewConnectLinkSchema = Schema.Struct({
  platforms: Schema.NonEmptyArray(Schema.String).annotate({
    description: "The platforms whose accounts the link connects, one each.",
  }),
  socialAccountId: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description: "A social account to connect again instead, as when its token stopped working.",
    }),
    Schema.optionalKey,
  ),
  login: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "How the platform's account signs in where it offers several ways (`linkedinPage`).",
    }),
    Schema.optionalKey,
  ),
  hours: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: minConnectLinkHours, maximum: maxConnectLinkHours }),
    ).annotate({
      description: `How long the link can be used, ${minConnectLinkHours} to ${maxConnectLinkHours} hours; ${defaultConnectLinkHours} (a week) by default.`,
    }),
  ),
  returnUrl: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Where the link's page sends its holder once done: an address the server trusts.",
    }),
    Schema.optionalKey,
  ),
  locale: Schema.Literals(["en", "fr"]).pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "NewConnectLink" });

export const CreatedConnectLinkSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String.annotate({
    description:
      "The address to give the account's owner. It holds the token, shown this once: keep it as a secret.",
  }),
  expiresAt: Schema.DateTimeUtc,
}).annotate({ identifier: "CreatedConnectLink" });

const linkId = { connectLinkId: Schema.String };

export class ConnectLinksGroup extends HttpApiGroup.make("connectLinks")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: Schema.Struct({ items: Schema.Array(ConnectLinkSchema) }).annotate({
        identifier: "ConnectLinkList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the connect links",
        description:
          "Lists the workspace's connect links waiting to be used, oldest first: 100 at most, in one page. Never their address. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: NewConnectLinkSchema,
      success: CreatedConnectLinkSchema,
      error: [...workspaceErrors, TooManyConnectLinks, PlatformNotSupported, SocialAccountNotFound],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Create a connect link",
          description:
            "Makes a connect link: whoever holds its address connects an account of each platform named to the workspace, or connects one social account again, without a Peal account of their own. The address is answered once. A workspace has 100 links waiting at most. Needs social-accounts:connect.",
        }),
      )
      .annotateMerge(
        notReplayed(
          "runsAgain",
          "Its answer's address holds the link's token, which Peal never keeps; the same key draws the same address again.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:connectLinkId", {
      headers: workspaceHeaders,
      params: linkId,
      success: ConnectLinkSchema,
      error: [...workspaceErrors, ConnectLinkNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a connect link",
        description:
          "Answers where a connect link stands, the platforms it waits on and those done, and the social accounts it connected. Never its token. Needs social-accounts:connect.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("revoke", "/:connectLinkId", {
      headers: commandHeaders,
      params: linkId,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, ConnectLinkNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Revoke a connect link",
        description:
          "Takes a connect link back, so its address connects nothing more. One used up, run out or revoked already changes nothing. Needs social-accounts:connect.",
      }),
    ),
  )
  .annotateMerge(
    accountsDocs(
      "Connect links",
      "Short-lived links you can send to a client or teammate so they connect their own social account without signing in to Peal.",
    ),
  )
  .prefix("/api/v1/connect-links") {}
