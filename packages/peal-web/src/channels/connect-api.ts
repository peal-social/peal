import { Effect, Schema } from "effect";
import { ChannelPlatformSchema } from "peal-contract/platform";
import type { ChannelPlatform } from "peal-contract/platform";
import { Login } from "peal-domain-social-accounts/Platform";
import type { Login as LoginType } from "peal-domain-social-accounts/Platform";
import { callRoute } from "#api/server-route.ts";
import type { RouteBody } from "#api/server-route.ts";

// The server's connect routes (peal-server's `Platforms/Connect`), which a
// member's browser goes through to connect a social account: they talk to
// the platform and keep its tokens, so connecting is not a command of the
// social accounts model's Api.

/** What the server does with a platform's accounts beyond publishing. */
export const CapabilitiesSchema = Schema.Struct({
  accountCounts: Schema.Boolean,
  comments: Schema.Boolean,
  edit: Schema.Boolean,
  maxMedia: Schema.Number,
  postCounts: Schema.Boolean,
  posts: Schema.Boolean,
  reply: Schema.Boolean,
  threads: Schema.Boolean,
  unpublish: Schema.Boolean,
});

export type Capabilities = typeof CapabilitiesSchema.Type;

/** How the server connects a platform: through its page or with a secret. */
export const ConnectableSchema = Schema.Struct({
  capabilities: Schema.optionalKey(CapabilitiesSchema),
  logins: Login.pipe(Schema.Array, Schema.optionalKey),
  platform: ChannelPlatformSchema,
  server: Schema.Boolean,
  signIn: Schema.Literals(["page", "secret"]),
});

export type Connectable = typeof ConnectableSchema.Type;

const isConnectable = Schema.is(ConnectableSchema);

const PlatformsSchema = Schema.Struct({
  platforms: Schema.Array(Schema.Json),
});

const StartedSchema = Schema.Struct({ url: Schema.String });

/** One account a sign-in reached, offered for the member to pick. */
export const ConnectOptionSchema = Schema.Struct({
  displayName: Schema.NullOr(Schema.String),
  handle: Schema.String,
  platformAccountId: Schema.String,
});

export type ConnectOption = typeof ConnectOptionSchema.Type;

/** One account a sign-in connected, with what the platform shows of it. */
export const ConnectedAccountSchema = Schema.Struct({
  displayName: Schema.NullOr(Schema.String),
  handle: Schema.String,
  socialAccountId: Schema.String,
});

export type ConnectedAccount = typeof ConnectedAccountSchema.Type;

/** How a sign-in ended: accounts connected, or a choice among those reached. */
export const EndedSchema = Schema.Union([
  Schema.TaggedStruct("Connected", {
    accounts: ConnectedAccountSchema.pipe(Schema.Array, Schema.optionalKey),
    socialAccountIds: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("Choose", {
    expiresAt: Schema.String,
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
  }),
]);

export type Ended = typeof EndedSchema.Type;

/** The address of a platform's connect routes, as the server names them. */
export const connectPath = (platform: ChannelPlatform, step = ""): string =>
  `/api/v1/social-accounts/connect/${platform}${step}`;

/** Lists the platforms this server connects, and how each signs in. */
export const fetchConnectables = () =>
  callRoute({ path: "/api/v1/social-accounts/connect" }, PlatformsSchema).pipe(
    Effect.map(({ platforms }) => platforms.filter(isConnectable)),
  );

/** Starts an OAuth sign-in on the platform's page and returns the redirect URL. */
export const startConnect = (request: {
  readonly login?: LoginType;
  readonly platform: ChannelPlatform;
  readonly server?: string;
  readonly socialAccountId?: string;
  readonly workspaceId: string;
}) => {
  const body: RouteBody = {
    ...(request.login === undefined ? {} : { login: request.login }),
    ...(request.server === undefined ? {} : { server: request.server }),
    ...(request.socialAccountId === undefined ? {} : { socialAccountId: request.socialAccountId }),
    workspaceId: request.workspaceId,
  };

  return callRoute(
    {
      body,
      path: connectPath(request.platform),
      workspaceId: request.workspaceId,
    },
    StartedSchema,
  ).pipe(Effect.map(({ url }) => url));
};

/** Sends what the platform returned on its callback URL to the server. */
export const completeConnect = (request: {
  readonly code?: string;
  readonly error?: string;
  readonly iss?: string;
  readonly platform: ChannelPlatform;
  readonly state: string;
  readonly workspaceId: string;
}) => {
  const body: RouteBody = {
    ...(request.code === undefined ? {} : { code: request.code }),
    ...(request.error === undefined ? {} : { error: request.error }),
    ...(request.iss === undefined ? {} : { iss: request.iss }),
    state: request.state,
  };

  return callRoute(
    {
      body,
      path: connectPath(request.platform, "/callback"),
      workspaceId: request.workspaceId,
    },
    EndedSchema,
  );
};

/** Submits the accounts picked from a multi-account OAuth callback choice. */
export const chooseAccounts = (request: {
  readonly picked: readonly string[];
  readonly platform: ChannelPlatform;
  readonly selection: string;
  readonly workspaceId: string;
}) =>
  callRoute(
    {
      body: { picked: request.picked, selection: request.selection },
      path: connectPath(request.platform, "/accounts"),
      workspaceId: request.workspaceId,
    },
    EndedSchema,
  );

/** Connects a platform that signs in with a secret (app password, bot token, key). */
export const connectWithSecret = (request: {
  readonly identifier?: string;
  readonly login?: LoginType;
  readonly platform: ChannelPlatform;
  readonly secret: string;
  readonly server?: string;
  readonly socialAccountId?: string;
  readonly workspaceId: string;
}) => {
  const body: RouteBody = {
    ...(request.identifier === undefined ? {} : { identifier: request.identifier }),
    ...(request.login === undefined ? {} : { login: request.login }),
    secret: request.secret,
    ...(request.server === undefined ? {} : { server: request.server }),
    ...(request.socialAccountId === undefined ? {} : { socialAccountId: request.socialAccountId }),
    workspaceId: request.workspaceId,
  };

  return callRoute(
    {
      body,
      path: connectPath(request.platform, "/secret"),
      workspaceId: request.workspaceId,
    },
    EndedSchema,
  );
};
