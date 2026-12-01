import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { ChannelPlatformSchema } from "peal-contract/platform";
import type { ChannelPlatform } from "peal-contract/platform";
import { Login } from "peal-domain-social-accounts/Platform";
import type { Login as LoginType } from "peal-domain-social-accounts/Platform";

import { callRoute } from "#api/server-route.ts";

// The server's connect routes (peal-server's `Platforms/Connect`), which a
// member's browser goes through to connect a social account: they talk to
// the platform and keep its tokens, so connecting is not a command of the
// social accounts model's Api. Each step is the model's command first, on
// the server, with the member's cookie and the workspace's header, so the
// session and social-accounts:connect are checked before the platform is
// asked anything. A refusal is a `RouteRefused` of the route's kind.

/** What the server does with a platform's accounts beyond publishing. */
export const CapabilitiesSchema = Schema.Struct({
  /** Whether its accounts take posts (a website's take articles). */
  posts: Schema.Boolean,
  threads: Schema.Boolean,
  maxMedia: Schema.Number,
  /** Whether a post that went out can be taken back. */
  unpublish: Schema.Boolean,
  edit: Schema.Boolean,
  reply: Schema.Boolean,
  /** Whether a post's counts are read. */
  postCounts: Schema.Boolean,
  accountCounts: Schema.Boolean,
  comments: Schema.Boolean,
});

export type Capabilities = typeof CapabilitiesSchema.Type;

/**
 * How the server connects a platform: through its page, or with a secret
 * the member gives; the ways in a member chooses between, where it has
 * several; and what it does with the platform's accounts.
 */
export const ConnectableSchema = Schema.Struct({
  platform: ChannelPlatformSchema,
  signIn: Schema.Literals(["page", "secret"]),
  /** Whether the member names a server first (a Mastodon instance). */
  server: Schema.Boolean,
  /** The ways in, in the order the server offers them; empty where there is one. */
  logins: Schema.optionalKey(Schema.Array(Login)),
  capabilities: Schema.optionalKey(CapabilitiesSchema),
});

export type Connectable = typeof ConnectableSchema.Type;

const isConnectable = Schema.is(ConnectableSchema);

const PlatformsSchema = Schema.Struct({
  platforms: Schema.Array(Schema.Json),
});

const StartedSchema = Schema.Struct({ url: Schema.String });

/** One account a sign-in reached, offered for the member to pick. */
export const OptionSchema = Schema.Struct({
  platformAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
});

export type ConnectOption = typeof OptionSchema.Type;

/** One account a sign-in connected, with what the platform shows of it. */
export const ConnectedAccountSchema = Schema.Struct({
  socialAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
});

export type ConnectedAccount = typeof ConnectedAccountSchema.Type;

/** How a sign-in ended: accounts connected, or a choice among those reached. */
export const EndedSchema = Schema.Union([
  Schema.TaggedStruct("Connected", {
    socialAccountIds: Schema.Array(Schema.String),
    /** Each account connected, named as the platform shows it. */
    accounts: Schema.optionalKey(Schema.Array(ConnectedAccountSchema)),
  }),
  Schema.TaggedStruct("Choose", {
    /** What the browser sends back with its pick; the server keeps its digest only. */
    selection: Schema.String,
    expiresAt: Schema.String,
    options: Schema.Array(OptionSchema),
  }),
]);

export type Ended = typeof EndedSchema.Type;

/** The address of a platform's connect routes, as the server names them. */
export const connectPath = (platform: ChannelPlatform, step = ""): string =>
  `/api/v1/social-accounts/connect/${platform}${step}`;

/**
 * The platforms this server connects, and how, read once a tab. A
 * platform whose entry it does not understand is left out.
 */
/** How the accounts a sign-in connected are named: the platform's name for them, else the handle. */
export const connectedNames = (ended: Ended): readonly string[] =>
  ended._tag === "Connected"
    ? (ended.accounts ?? []).map(
        (account) => account.displayName ?? account.handle
      )
    : [];

export const connectablesAtom = Atom.make(
  callRoute({ path: "/api/v1/social-accounts/connect" }, PlatformsSchema).pipe(
    Effect.map(({ platforms }) => platforms.filter(isConnectable))
  )
);

/**
 * Starts a sign-in on the platform's page, for a new account or to connect
 * one of the workspace's again (`socialAccountId`): answers the page to
 * send the browser to.
 */
export const startConnect = (request: {
  readonly workspaceId: string;
  readonly platform: ChannelPlatform;
  readonly server?: string | undefined;
  readonly socialAccountId?: string | undefined;
  /** The way in the member chose, where the platform has several. */
  readonly login?: LoginType | undefined;
}) =>
  callRoute(
    {
      body: {
        login: request.login,
        server: request.server,
        socialAccountId: request.socialAccountId,
        workspaceId: request.workspaceId,
      },
      path: connectPath(request.platform),
      workspaceId: request.workspaceId,
    },
    StartedSchema
  ).pipe(Effect.map(({ url }) => url));

/** What the platform sent the browser back with, for the server to finish. */
export const completeConnect = (request: {
  readonly workspaceId: string | null;
  readonly platform: ChannelPlatform;
  readonly state: string;
  readonly code: string | null;
  readonly error: string | null;
  /** The `iss` the platform sent back, where it names itself (Bluesky's). */
  readonly iss?: string | null;
}) =>
  callRoute(
    {
      body: {
        code: request.code ?? undefined,
        error: request.error ?? undefined,
        iss: request.iss ?? undefined,
        state: request.state,
      },
      path: connectPath(request.platform, "/callback"),
      workspaceId: request.workspaceId,
    },
    EndedSchema
  );

/** The accounts the member picked among those a sign-in reached. */
export const chooseAccounts = (request: {
  readonly workspaceId: string | null;
  readonly platform: ChannelPlatform;
  readonly selection: string;
  readonly picked: readonly string[];
}) =>
  callRoute(
    {
      body: { picked: request.picked, selection: request.selection },
      path: connectPath(request.platform, "/accounts"),
      workspaceId: request.workspaceId,
    },
    EndedSchema
  );

/**
 * A sign-in with a secret the member gives (Bluesky's handle and app
 * password, a chat's webhook or bot, a site's key or application
 * password), for a new account or one of the workspace's again.
 */
export const connectWithSecret = (request: {
  readonly workspaceId: string;
  readonly platform: ChannelPlatform;
  /** What names the account beside the secret (a handle, a chat, a user); left out where the secret alone does. */
  readonly identifier?: string | undefined;
  /** The server the member names: a self-hosted site's address. */
  readonly server?: string | undefined;
  readonly secret: string;
  readonly socialAccountId?: string | undefined;
  readonly login?: LoginType | undefined;
}) =>
  callRoute(
    {
      body: {
        identifier:
          request.identifier === undefined || request.identifier === ""
            ? undefined
            : request.identifier,
        login: request.login,
        secret: request.secret,
        server: request.server,
        socialAccountId: request.socialAccountId,
        workspaceId: request.workspaceId,
      },
      path: connectPath(request.platform, "/secret"),
      workspaceId: request.workspaceId,
    },
    EndedSchema
  );
