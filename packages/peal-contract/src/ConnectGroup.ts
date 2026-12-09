import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  errorEnvelope,
  PlatformNotSupported,
  SocialAccountNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { PlatformUnreachable } from "./LookupsGroup.ts";
import { OAuthAppNotFound } from "./OAuthAppsGroup.ts";
import { notReplayed } from "./Replay.ts";

/** The platform or connect attempt refused the sign-in (denied, invalid state, or bad credentials). */
export class ConnectFailed extends Schema.TaggedError<ConnectFailed>()(
  "ConnectFailed",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 422,
    description:
      "The connection step did not complete: the user denied consent, the state expired, the credentials were refused, or the platform returned an error.",
  },
) {}

/** The account is already connected to this workspace, or reconnecting reached a different account. */
export class ConnectConflict extends Schema.TaggedError<ConnectConflict>()(
  "ConnectConflict",
  { ...errorEnvelope, reason: Schema.optionalKey(Schema.String) },
  {
    httpApiStatus: 409,
    description:
      "The platform account is already connected in this workspace, or a reconnect signed in to a different platform account than requested.",
  },
) {}

/** Too many secret-based connection attempts in one hour for this workspace. */
export class ConnectRateLimited extends Schema.TaggedError<ConnectRateLimited>()(
  "ConnectRateLimited",
  { ...errorEnvelope },
  {
    httpApiStatus: 429,
    description:
      "This workspace reached the hourly limit for secret-based account connections. Wait before retrying.",
  },
) {}

export const ConnectPlatformInfoSchema = Schema.Struct({
  platform: Schema.String,
  /** `oauth` for browser redirect OAuth flows; `secret` for app-password / bot-token / webhook sign-ins. */
  signIn: Schema.Literals(["oauth", "secret"]),
  /** True when the platform requires a server/instance host (e.g. Mastodon, self-hosted WordPress). */
  serverRequired: Schema.Boolean,
  /** Available login variants when a platform offers more than one (e.g. `linkedinProfile`, `linkedinPage`). */
  logins: Schema.Array(Schema.String),
  capabilities: Schema.Struct({
    posts: Schema.Boolean,
    threads: Schema.Boolean,
    maxMedia: Schema.Int,
    unpublish: Schema.Boolean,
    edit: Schema.Boolean,
    pin: Schema.Boolean,
    commentsEnabled: Schema.Boolean,
    updateMetadata: Schema.Boolean,
    listPosts: Schema.Boolean,
  }),
}).annotate({ identifier: "ConnectPlatformInfo" });

export const StartConnectSchema = Schema.Struct({
  /** Custom OAuth callback URL your app will handle. Must be `https://` (or `http://localhost` / `http://127.0.0.1` in development). Defaults to the BYO app's redirect URI or Peal's hosted callback URL. */
  redirectUrl: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  ),
  /** Optional custom OAuth scopes to request instead of the platform defaults. */
  scopes: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)))
    .check(Schema.isMaxLength(50))
    .pipe(Schema.optionalKey),
  /** Existing Peal social account id to reconnect (refreshes credentials on the same account). */
  reconnectAccountId: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
  /** Platform instance or server host (required for Mastodon). */
  server: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(253))),
  /** Login variant where the platform supports multiple (e.g. `linkedinPage`, `instagramLogin`). */
  login: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
  /** Optional workspace BYO OAuth app id registered under `/api/v1/oauth-apps`. */
  oauthAppId: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
}).annotate({ identifier: "StartConnect" });

export const StartedConnectSchema = Schema.Struct({
  /** Platform authorization URL to redirect the user's browser to. */
  url: Schema.String,
  /** When the OAuth state expires (15 minutes from start). */
  expiresAt: Schema.DateTimeUtc,
  /** Exact `redirect_uri` bound to this authorization attempt. */
  redirectUri: Schema.String,
}).annotate({ identifier: "StartedConnect" });

export const ConnectCallbackSchema = Schema.Struct({
  /** OAuth `state` parameter returned to your callback URL. */
  state: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  /** OAuth authorization `code` returned by the platform. */
  code: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  /** OAuth `error` code if the platform reported one. */
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  /** Optional RFC 9207 authorization server `iss` returned by platforms such as Bluesky. */
  iss: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
}).annotate({ identifier: "ConnectCallback" });

export const ConnectChooseSchema = Schema.Struct({
  /** Selection token returned by `callback` when multiple accounts were reached. */
  selection: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  /** Platform account ids chosen from the `options` list. */
  picked: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(200),
  ),
}).annotate({ identifier: "ConnectChoose" });

export const ConnectSecretSchema = Schema.Struct({
  /** Account identifier beside the secret (Bluesky handle, Telegram chat id/username, etc.). */
  identifier: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  ),
  /** Platform secret (app password, bot token, Discord webhook URL, or API key). */
  secret: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  /** Optional server URL for self-hosted platforms. */
  server: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048))),
  /** Existing social account id to reconnect with new credentials. */
  reconnectAccountId: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
  /** Login variant where applicable. */
  login: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
}).annotate({ identifier: "ConnectSecret" });

export const ConnectedAccountSchema = Schema.Struct({
  socialAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
}).annotate({ identifier: "ConnectedAccount" });

export const ConnectOutcomeSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("connected"),
    socialAccountIds: Schema.Array(Schema.String),
    accounts: Schema.Array(ConnectedAccountSchema),
  }),
  Schema.Struct({
    status: Schema.Literal("choose"),
    /** Opaque selection token to submit to `POST /api/v1/connect/{platform}/accounts`. */
    selection: Schema.String,
    expiresAt: Schema.DateTimeUtc,
    options: Schema.Array(
      Schema.Struct({
        platformAccountId: Schema.String,
        handle: Schema.String,
        displayName: Schema.NullOr(Schema.String),
      }),
    ),
  }),
]).annotate({ identifier: "ConnectOutcome" });

const platformParam = { platform: Schema.String };
const connectErrors = [
  ...workspaceErrors,
  PlatformNotSupported,
  SocialAccountNotFound,
  OAuthAppNotFound,
  ConnectFailed,
  ConnectConflict,
  ConnectRateLimited,
  PlatformUnreachable,
];
const docs = OpenApi.annotations({
  externalDocs: docsLink("/peal-creative/channels", "Programmatic connect"),
  override: tagLabel("Connect"),
});

export class ConnectGroup extends HttpApiGroup.make("connect")
  .add(
    HttpApiEndpoint.get("platforms", "/platforms", {
      headers: workspaceHeaders,
      success: Schema.Struct({ platforms: Schema.Array(ConnectPlatformInfoSchema) }).annotate({
        identifier: "ConnectPlatformList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List connectable platforms and capabilities",
        description:
          "Lists every platform configured on this server, how it signs in (`oauth` or `secret`), its login modes, and which publishing and live-change capabilities it supports. Needs social-accounts:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("start", "/:platform", {
      headers: commandHeaders,
      params: platformParam,
      payload: StartConnectSchema,
      success: StartedConnectSchema,
      error: connectErrors,
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Start a programmatic OAuth connection",
          description:
            "Starts an OAuth sign-in for a platform and returns the platform authorization URL and exact `redirectUri` without requiring the Peal dashboard. Supports custom `redirectUrl`, custom `scopes`, reconnecting an existing account via `reconnectAccountId`, and bring-your-own OAuth app credentials via `oauthAppId`. Needs social-accounts:connect.",
        }),
      )
      .annotateMerge(
        notReplayed(
          "runsAgain",
          "Its answer's address holds the sign-in's state, which works once.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("callback", "/:platform/callback", {
      headers: commandHeaders,
      params: platformParam,
      payload: ConnectCallbackSchema,
      success: ConnectOutcomeSchema,
      error: connectErrors,
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Complete a programmatic OAuth callback",
          description:
            "Exchanges the `state` and `code` received at your OAuth callback URL and connects the account(s) to the workspace, or returns a `choose` list when multiple pages/accounts were authorized. Needs social-accounts:connect.",
        }),
      )
      .annotateMerge(
        notReplayed("runsAgain", "Its answer may hold a selection token, which works once."),
      ),
  )
  .add(
    HttpApiEndpoint.post("choose", "/:platform/accounts", {
      headers: commandHeaders,
      params: platformParam,
      payload: ConnectChooseSchema,
      success: ConnectOutcomeSchema,
      error: connectErrors,
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Select accounts from a multi-account OAuth sign-in",
          description:
            "Connects the platform account ids chosen from a `choose` outcome returned by `POST /api/v1/connect/{platform}/callback`. Needs social-accounts:connect.",
        }),
      )
      .annotateMerge(
        notReplayed("runsAgain", "Its answer may hold a selection token, which works once."),
      ),
  )
  .add(
    HttpApiEndpoint.post("secret", "/:platform/secret", {
      headers: commandHeaders,
      params: platformParam,
      payload: ConnectSecretSchema,
      success: ConnectOutcomeSchema,
      error: connectErrors,
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Connect a secret-based platform account",
          description:
            "Connects a platform that authenticates with a secret (such as a Bluesky app password, Telegram bot token, or Discord webhook URL) directly through the API. Rate-limited per workspace per hour. Needs social-accounts:connect.",
        }),
      )
      .annotateMerge(
        notReplayed("runsAgain", "Its answer may hold a selection token, which works once."),
      ),
  )
  .annotateMerge(docs)
  .prefix("/api/v1/connect") {}
