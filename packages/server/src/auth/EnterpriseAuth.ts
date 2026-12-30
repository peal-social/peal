import { resolveTxt } from "node:dns/promises";
import { queueAfterTransactionHook } from "@better-auth/core/context";
import {
  oauthProvider,
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { scim } from "@better-auth/scim";
import { sso } from "@better-auth/sso";
import type { AuthContext, BetterAuthPlugin, GenericEndpointContext, Where } from "better-auth";
import { betterAuth, getCurrentAdapter } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  APIError,
  createAuthMiddleware,
  createEmailVerificationToken,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { jwt, twoFactor } from "better-auth/plugins";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { SqlClient } from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import type { CompiledQuery, DatabaseConnection, Dialect, Driver, QueryResult } from "kysely";
import { PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { OperationalStoreError, OperationalStoreShape } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import type { MailerShape } from "../mail/Mailer.ts";
import { Mailer } from "../mail/Mailer.ts";
import { takeVerificationMail } from "../mail/UserMail.ts";
import { releasePostgresAdvisoryLock } from "../shared/AdvisoryLock.ts";
import { stripTrailingDots, stripTrailingSlashes, toMs } from "../shared/ServerHelpers.ts";
import type { PostHogServiceShape } from "../telemetry/PostHogService.ts";
import { extractPostHogSessionId, PostHogService } from "../telemetry/PostHogService.ts";
import { CLIENT_ADDRESS_HEADER } from "./ClientAddressHeader.ts";
import {
  deleteDirectoryData,
  deleteLeftoverDirectories,
  deleteUnclaimedDeprovisionedUser,
  pruneExpiredScimTombstones,
} from "./DirectoryErasure.ts";
import type {
  DirectoryMember,
  DirectoryMembers,
  DirectoryMembersError,
} from "./DirectoryMembers.ts";
import { isEmailOnDomain, syncDirectoryMember } from "./DirectoryMembers.ts";
import {
  checkConfirmationLink,
  chosenPasswordIdentifier,
  confirmationLinkSent,
  confirmWithPassword,
  dropUnconfirmedAccess,
  rememberChosenPassword,
} from "./EmailConfirmation.ts";
import type { OAuthGrant, OAuthGrantKey, OAuthGrantOwner } from "./OAuthGrants.ts";
import {
  consentReferenceId,
  deleteOAuthGrants,
  findOAuthGrant,
  listOAuthGrants as listStoredOAuthGrants,
  memberGrantsWhere,
  OAUTH_WORKSPACE_CLAIM,
  oauthGrants,
  revokeOAuthGrant as revokeStoredOAuthGrant,
  splitScopes,
} from "./OAuthGrants.ts";
import { findPrivateNetworkRedirect } from "./OAuthRedirects.ts";
import { refuseOversizedSamlResponse, SAML_RESPONSE_PATH } from "./SamlResponseLimits.ts";

const SignupTermsAcceptanceAuditSchema = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.String,
    termsAcceptedAtIso: Schema.String,
    termsAcceptedVersion: Schema.String,
  }),
);

const SIGNUP_TERMS_VERSION_PATTERN = /^[\w.:-]{1,64}$/u;
const CLOUD_OAUTH_TERMS_VERSION = "2026-12-25";

export const parseSignupTermsVersionHeader = (
  headers: globalThis.Headers | undefined,
): string | null => {
  const raw = headers?.get("x-peal-terms-version")?.trim();

  return raw !== undefined && SIGNUP_TERMS_VERSION_PATTERN.test(raw) ? raw : null;
};

export const recordSignupTermsAcceptance = (input: {
  readonly method: string;
  readonly store: OperationalStoreShape;
  readonly termsAcceptedVersion: string;
  readonly userId: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const metadataJson = yield* Schema.encodeEffect(SignupTermsAcceptanceAuditSchema)({
      method: input.method,
      termsAcceptedAtIso: createdAtIso,
      termsAcceptedVersion: input.termsAcceptedVersion,
    }).pipe(Effect.orElseSucceed(() => "{}"));

    yield* input.store.recordAuditEvent({
      action: "auth.terms_accepted",
      actorId: input.userId,
      actorKind: "human",
      actorLabel: input.userId,
      category: "auth",
      createdAtIso,
      id: `aud_terms_${input.userId}`,
      ipAddress: "auth-signup",
      metadataJson,
      targetId: input.userId,
      workspaceId: "_account",
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Failed to persist signup Terms acceptance audit event").pipe(
        Effect.annotateLogs({ error: error.reason, userId: input.userId }),
      ),
    ),
  );

export const handleCreatedUserTermsAcceptance = (input: {
  readonly billingEnabled: boolean;
  readonly headers: globalThis.Headers | undefined;
  readonly path: string | undefined;
  readonly store: OperationalStoreShape;
  readonly userId: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (!input.billingEnabled) {
      return;
    }

    const headerVersion = parseSignupTermsVersionHeader(input.headers);
    const isSocialCallback = input.path?.startsWith("/callback/") === true;
    const termsAcceptedVersion =
      headerVersion ?? (isSocialCallback ? CLOUD_OAUTH_TERMS_VERSION : null);

    if (termsAcceptedVersion !== null) {
      yield* recordSignupTermsAcceptance({
        method: input.path ?? "signup",
        store: input.store,
        termsAcceptedVersion,
        userId: input.userId,
      });

      return;
    }

    yield* Effect.logWarning("Peal Cloud user created without x-peal-terms-version header").pipe(
      Effect.annotateLogs({
        path: input.path ?? "unknown",
        userId: input.userId,
      }),
    );
  });

/**
 * Better Auth posts sign-out notices to an app's `backchannel_logout_uri` with a plain `fetch`,
 * outside the checks `PublicHttp` makes on every other URL a user gives. Anyone can register an
 * app, and Peal does not use these notices, so an app cannot ask for them.
 */
const BackchannelLogoutTargetSchema = Schema.Struct({ backchannel_logout_uri: Schema.Unknown });

const asksForBackchannelLogout = Schema.is(
  Schema.Union([
    BackchannelLogoutTargetSchema,
    Schema.Struct({ update: BackchannelLogoutTargetSchema }),
  ]),
);

/** The OAuth server metadata, without the sign-out notices Better Auth adds to it. */
const withoutBackchannelLogout =
  (metadata: (request: Request) => Promise<Response>) =>
  async (request: Request): Promise<Response> => {
    const response = await metadata(request);
    const document = await Schema.decodeUnknownPromise(Schema.Record(Schema.String, Schema.Json))(
      await response.json(),
    );
    const headers = new globalThis.Headers(response.headers);
    headers.delete("content-length");

    return Response.json(
      {
        ...document,
        backchannel_logout_session_supported: false,
        backchannel_logout_supported: false,
      },
      { headers, status: response.status },
    );
  };

const USER_CLEANUP_RETRY_SCHEDULE = Schedule.exponential("100 millis").pipe(
  Schedule.upTo({ times: 3 }),
);

const USER_CLEANUP_RETRY_DELAY_MS = 15_000;
const USER_ANALYTICS_ERASURE_DELAY_MS = 60_000;
export const USER_CLEANUP_JOB_WORKSPACE_ID = "__system_user_cleanup__";

const UserCleanupJobPayloadJson = Schema.fromJsonString(
  Schema.Struct({
    userId: Schema.String,
  }),
);

const encodeUserCleanupPayload = Schema.encodeEffect(UserCleanupJobPayloadJson);

/** Stores the job that deletes what is left of a deleted account, due after `delayMs`. */
export const recordUserCleanup = (
  store: OperationalStoreShape,
  userId: string,
  delayMs: number,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const payloadJson = yield* encodeUserCleanupPayload({ userId }).pipe(Effect.orDie);
    yield* store.enqueueJob({
      fingerprint: null,
      id: `user_cleanup_${userId}`,
      kind: "userCleanup",
      maxAttempts: 5,
      payloadJson,
      runAtMs: nowMs + delayMs,
      targetRef: userId,
      workspaceId: USER_CLEANUP_JOB_WORKSPACE_ID,
    });
  });

/**
 * Deletes a deleted user's operational memberships and revokes API keys with bounded retries,
 * then sets when the durable `userCleanup` job, stored before the account was deleted, purges their
 * PostHog analytics profile (and retries local operational cleanup if needed).
 *
 * When immediate local cleanup succeeds, the job waits 60 seconds because PostHog only deletes
 * events captured before the bulk-delete request, giving the client time to reset and flush
 * without recreating the person. When local cleanup fails, the job runs after 15 seconds.
 */
export const cleanupDeletedUserOperationalData = (
  store: OperationalStoreShape,
  { email, id: userId }: { readonly email?: string; readonly id: string },
): Effect.Effect<void> =>
  store.deleteUserData(userId, email).pipe(
    Effect.retry(USER_CLEANUP_RETRY_SCHEDULE),
    Effect.as(USER_ANALYTICS_ERASURE_DELAY_MS),
    Effect.catchCause((cause) =>
      Effect.logError(
        `CRITICAL: post-delete operational cleanup exhausted retries for deleted user ${userId}; leaving it to the durable userCleanup job`,
        cause,
      ).pipe(Effect.as(USER_CLEANUP_RETRY_DELAY_MS)),
    ),
    Effect.flatMap((delayMs) =>
      recordUserCleanup(store, userId, delayMs).pipe(
        Effect.retry(USER_CLEANUP_RETRY_SCHEDULE),
        Effect.catchCause((cause) =>
          Effect.logError(
            `Failed to reschedule the userCleanup job of deleted user ${userId}`,
            cause,
          ),
        ),
      ),
    ),
  );

export const PEAL_OAUTH_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "workspace:read",
  "workspace:write",
  "workspace:publish",
  "ads:read",
  "ads:propose",
] as const;

/**
 * Canonical Better Auth core and enabled Enterprise plugin tables verified by Postgres readiness probes.
 */
export const REQUIRED_AUTH_TABLES: readonly string[] = [
  "user",
  "session",
  "account",
  "verification",
  "jwks",
  "twoFactor",
  "oauthClient",
  "oauthAccessToken",
  "oauthRefreshToken",
  "oauthConsent",
  "ssoProvider",
  "scimUser",
  "scimGroup",
];

export class EnterpriseAuthError extends Schema.TaggedError<
  EnterpriseAuthError,
  { readonly brand: unique symbol }
>()("EnterpriseAuthError", {
  reason: Schema.String,
}) {}

/** What a session or token rests on couldn't be read, so nobody can tell yet whether it works. */
export class CredentialReadError extends Schema.TaggedError<
  CredentialReadError,
  { readonly brand: unique symbol }
>()("CredentialReadError", {
  reason: Schema.String,
}) {}

/**
 * Asks Better Auth about a session or token. It turns one down with a 4xx `APIError`, which is
 * answered as `null`, and wraps a read that failed in a 500 or throws it as it is.
 */
const readCredential = <A>(read: () => Promise<A>): Effect.Effect<A | null, CredentialReadError> =>
  Effect.tryPromise({
    catch: (error) =>
      isAPIError(error) && error.statusCode < 500
        ? null
        : new CredentialReadError({
            reason: String(
              error instanceof Error && error.cause !== undefined ? error.cause : error,
            ),
          }),
    try: read,
  }).pipe(Effect.catchIf(Predicate.isNull, () => Effect.succeed(null)));

const SamlProviderConfigJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    callbackUrl: Schema.String,
    cert: Schema.String,
    entryPoint: Schema.String,
    idpMetadata: Schema.Struct({
      cert: Schema.String,
      entityID: Schema.String,
      singleSignOnService: Schema.Array(
        Schema.Struct({
          Binding: Schema.String,
          Location: Schema.String,
        }),
      ),
    }),
    issuer: Schema.String,
    spMetadata: Schema.Struct({
      entityID: Schema.String,
    }),
    wantAssertionsSigned: Schema.Boolean,
  }),
);

const AuthErrorBodySchema = Schema.Struct({
  body: Schema.optional(
    Schema.Struct({
      error_description: Schema.optional(Schema.String),
      message: Schema.optional(Schema.String),
    }),
  ),
  message: Schema.optional(Schema.String),
});

const SessionRecordSchema = Schema.Struct({
  id: Schema.String,
  secondFactorVerified: Schema.optional(Schema.NullOr(Schema.Boolean)),
  token: Schema.String,
});

const LinkedAccountRowSchema = Schema.Struct({
  providerId: Schema.optional(Schema.NullOr(Schema.String)),
});

const SessionUserSchema = Schema.Struct({
  email: Schema.String,
  emailVerified: Schema.optional(Schema.NullOr(Schema.Boolean)),
  id: Schema.String,
  name: Schema.String,
  twoFactorEnabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
});

const JwtOAuthClaimsSchema = Schema.Struct({
  azp: Schema.optional(Schema.String),
  client_id: Schema.optional(Schema.String),
  iat: Schema.optional(Schema.Finite),
  scope: Schema.optional(Schema.String),
  sid: Schema.optional(Schema.String),
  sub: Schema.optional(Schema.String),
  [OAUTH_WORKSPACE_CLAIM]: Schema.optional(Schema.String),
});

const jwtGrantKey = (claims: typeof JwtOAuthClaimsSchema.Type): OAuthGrantKey => ({
  clientId: claims.azp ?? claims.client_id ?? "",
  issuedAtMs: claims.iat !== undefined ? claims.iat * 1000 : null,
  userId: claims.sub ?? "",
  workspaceId: claims[OAUTH_WORKSPACE_CLAIM],
});

const OAuthAccessTokenRowSchema = Schema.Struct({
  clientId: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: Schema.optional(Schema.NullOr(Schema.Union([Schema.Date, Schema.String]))),
  expiresAt: Schema.optional(Schema.NullOr(Schema.Union([Schema.Date, Schema.String]))),
  referenceId: Schema.optional(Schema.NullOr(Schema.String)),
  resources: Schema.optional(
    Schema.NullOr(Schema.Union([Schema.Array(Schema.String), Schema.String])),
  ),
  revoked: Schema.optional(
    Schema.NullOr(Schema.Union([Schema.Boolean, Schema.Date, Schema.String])),
  ),
  scopes: Schema.optional(
    Schema.NullOr(Schema.Union([Schema.Array(Schema.String), Schema.String])),
  ),
  sessionId: Schema.optional(Schema.NullOr(Schema.String)),
  userId: Schema.optional(Schema.NullOr(Schema.String)),
});

const OAuthClientRowSchema = Schema.Struct({
  disabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
});

const SessionRowSchema = Schema.Struct({
  expiresAt: Schema.optional(Schema.NullOr(Schema.Union([Schema.Date, Schema.String]))),
});

const ScimUserRowSchema = Schema.Struct({
  email: Schema.optional(Schema.String),
  name: Schema.optional(Schema.NullOr(Schema.String)),
});

const DirectoryEntryRowsSchema = Schema.Array(
  Schema.Struct({
    active: Schema.Boolean,
    displayName: Schema.optional(Schema.NullOr(Schema.String)),
    primaryEmail: Schema.String,
    provisioningDomainId: Schema.String,
    userId: Schema.String,
  }),
);

const decodeDirectoryEntries = Schema.decodeUnknownEffect(DirectoryEntryRowsSchema);

const DirectoryUserResource = Schema.Struct({ id: Schema.String });

const DirectoryUserParams = Schema.Struct({ userId: Schema.String });

const DirectoryUserEntry = Schema.Struct({ active: Schema.Boolean, userId: Schema.String });

const SsoProviderDomainRowSchema = Schema.Struct({
  domain: Schema.String,
  domainVerified: Schema.optional(Schema.NullOr(Schema.Boolean)),
  organizationId: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Longest name an account can have, in UTF-16 code units. */
const maxUserNameLength = 120;

const namedAccountPaths = new Set(["/sign-up/email", "/update-user"]);

const hasTooLongName = Schema.is(
  Schema.Struct({ name: Schema.String.check(Schema.isMinLength(maxUserNameLength + 1)) }),
);

const DeleteUserBodySchema = Schema.Struct({
  password: Schema.optional(Schema.String),
  token: Schema.optional(Schema.String),
});

/** Refuses what a request may not contain, whatever the rest of it says. */
const refuseUnsupportedInput = (context: GenericEndpointContext) => {
  if (namedAccountPaths.has(context.path) && hasTooLongName(context.body)) {
    throw new APIError("BAD_REQUEST", {
      code: "NAME_TOO_LONG",
      message: `Use a name of at most ${String(maxUserNameLength)} characters.`,
    });
  }

  if (context.path.includes("/oauth2/") && asksForBackchannelLogout(context.body)) {
    throw new APIError("BAD_REQUEST", {
      error: "invalid_client_metadata",
      error_description: "backchannel_logout_uri is not supported",
    });
  }

  // Peal's own calls carry no request: they register an app for a workspace owner, whose tool may
  // well run inside their network.
  if (context.request !== undefined && context.path.includes("/oauth2/")) {
    const refused = findPrivateNetworkRedirect(context.body);
    if (refused !== undefined) {
      throw new APIError("BAD_REQUEST", {
        error: "invalid_redirect_uri",
        error_description: `redirect URI must not point to a private or reserved address: ${refused}`,
      });
    }
  }
};

/** Asks for the current password before an account that has one is deleted without a mailed link. */
const requirePasswordToDelete = async (context: GenericEndpointContext) => {
  const maybeBody = Schema.decodeUnknownOption(DeleteUserBodySchema)(context.body);
  const token = Option.isSome(maybeBody) ? maybeBody.value.token : undefined;
  if (token !== undefined && token.length > 0) {
    return;
  }

  const password = Option.isSome(maybeBody) ? maybeBody.value.password : undefined;
  if (password !== undefined && password.length > 0) {
    return;
  }

  const session = await getSessionFromCtx(context, {
    disableCookieCache: true,
    disableRefresh: true,
  });
  if (session === null) {
    return;
  }

  const credentialAccount = await context.context.internalAdapter.findCredentialAccount(
    session.user.id,
  );
  if (
    credentialAccount !== null &&
    credentialAccount.password !== null &&
    credentialAccount.password !== undefined &&
    credentialAccount.password.length > 0
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_PASSWORD",
      message: "Current password is required to delete this account.",
    });
  }
};

const SsoProviderOwnerRowSchema = Schema.Struct({
  id: Schema.String,
  organizationId: Schema.optional(Schema.NullOr(Schema.String)),
});

const utf8Encoder = new TextEncoder();

/**
 * Matches `@better-auth/oauth-provider`'s default `storeTokens: "hashed"` digest:
 * SHA-256 encoded as unpadded base64url.
 */
export const sha256Base64UrlUnpadded = (value: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", utf8Encoder.encode(value));

    return Buffer.from(digest).toString("base64url");
  });

const isJwtFormat = (token: string): boolean => token.split(".").length === 3;

interface EffectKyselyConnection extends DatabaseConnection {
  readonly closeScope: Scope.Closeable;
  readonly rawConn: Connection;
}

const isEffectKyselyConnection = (
  connection: DatabaseConnection,
): connection is EffectKyselyConnection => "closeScope" in connection && "rawConn" in connection;

/**
 * Kysely PostgreSQL dialect backed directly by `@effect/sql-pg` `SqlClient`,
 * so Better Auth shares the exact same Postgres 18 pool as Effect Cluster and `OperationalStorePostgres`.
 */
const makeEffectSqlPgDialect = (sql: SqlClient): Dialect => ({
  createAdapter: () => new PostgresAdapter(),
  createDriver: (): Driver => ({
    acquireConnection: async (): Promise<DatabaseConnection> => {
      const closeScope = Scope.makeUnsafe();
      const rawConn = await Effect.runPromise(Scope.provide(sql.reserve, closeScope));

      const connection: EffectKyselyConnection = {
        closeScope,
        executeQuery: async <R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> => {
          const rows = await Effect.runPromise(
            sql
              .unsafe<R & object>(compiledQuery.sql, [...compiledQuery.parameters])
              .pipe(Effect.provideService(sql.transactionService, [rawConn, 0])),
          );

          return { rows: [...rows] };
        },
        rawConn,
        streamQuery: async function* <R>(): AsyncIterableIterator<QueryResult<R>> {
          yield* [];
          throw new Error("Better Auth does not use streaming Kysely queries");
        },
      };

      return connection;
    },
    beginTransaction: async (connection) => {
      if (isEffectKyselyConnection(connection)) {
        await Effect.runPromise(connection.rawConn.executeUnprepared("BEGIN", [], undefined));
      }
    },
    commitTransaction: async (connection) => {
      if (isEffectKyselyConnection(connection)) {
        await Effect.runPromise(connection.rawConn.executeUnprepared("COMMIT", [], undefined));
      }
    },
    destroy: async () => {},
    init: async () => {},
    releaseConnection: async (connection) => {
      if (isEffectKyselyConnection(connection)) {
        await Effect.runPromise(Scope.close(connection.closeScope, Exit.void));
      }
    },
    rollbackTransaction: async (connection) => {
      if (isEffectKyselyConnection(connection)) {
        await Effect.runPromise(connection.rawConn.executeUnprepared("ROLLBACK", [], undefined));
      }
    },
  }),
  createIntrospector: (db) => new PostgresIntrospector(db),
  createQueryCompiler: () => new PostgresQueryCompiler(),
});

const deriveScimHashSecret = (authSecret: string): string =>
  authSecret.length >= 32
    ? authSecret
    : `${authSecret}-peal-scim-managed-credential-hash-secret`.slice(0, 64);

/** Sign-in paths where the person has just entered a valid second-factor code. */
const SECOND_FACTOR_PATHS: ReadonlySet<string> = new Set([
  "/two-factor/verify-backup-code",
  "/two-factor/verify-otp",
  "/two-factor/verify-totp",
]);

/** Account changes after which every browser has to enter a second-factor code again. */
const FORGET_TRUSTED_BROWSERS_PATHS: ReadonlySet<string> = new Set([
  "/change-password",
  "/revoke-other-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/two-factor/disable",
]);

/** Matches the records Better Auth keeps of browsers that skip the second-factor code. */
const ANY_TRUSTED_BROWSER = {
  field: "identifier",
  operator: "starts_with",
  value: "trust-device-",
} satisfies Where;

/** One person in a workspace's directory, as Better Auth names the route. */
const DIRECTORY_USER_PATH = "/scim/v2/Users/:userId";

/** How long the link lasts that is mailed to people a directory adds. Other links last an hour. */
const DIRECTORY_LINK_SECONDS = 7 * 24 * 60 * 60;

/**
 * Directory writes handled at once. Each keeps a database connection for its whole transaction
 * and needs others from the same pool to finish, so this has to stay well below the pool size.
 */
const DIRECTORY_WRITE_LIMIT = 4;

/**
 * Single sign-on callbacks handled at once. Those of one identity provider wait for each other
 * while each keeps a database connection, so a busy one must not take the whole pool.
 */
const SSO_CALLBACK_LIMIT = 4;

interface MemoryDbStore {
  [table: string]: globalThis.Array<object>;
}

const isCrossSiteHttps = (appUrl: string, apiUrl: string): boolean => {
  try {
    const app = new URL(appUrl);
    const api = new URL(apiUrl);
    if (app.protocol !== "https:" || api.protocol !== "https:") {
      return false;
    }

    const appHost = app.hostname.toLowerCase();
    const apiHost = api.hostname.toLowerCase();
    if (appHost === apiHost) {
      return false;
    }

    const appSite = appHost.split(".").slice(-2).join(".");
    const apiSite = apiHost.split(".").slice(-2).join(".");
    return appSite !== apiSite;
  } catch {
    return false;
  }
};

const buildBetterAuthInstance = (input: {
  readonly config: ServerConfigValues;
  readonly database:
    | { readonly dialect: Dialect; readonly transaction: boolean; readonly type: "postgres" }
    | ReturnType<typeof memoryAdapter>;
  readonly directoryMembers: () => DirectoryMembers | null;
  readonly mailer: MailerShape | null;
  readonly posthog: PostHogServiceShape | null;
  readonly store: OperationalStoreShape;
}) => {
  const { config, database, directoryMembers, mailer, posthog, store } = input;
  const authSecret = Redacted.value(config.authSecret);
  const apiBase = stripTrailingSlashes(config.apiUrl);
  const appBase = stripTrailingSlashes(config.appUrl);
  const mcpResourceUrl = `${apiBase}/api/mcp`;
  const requireEmailVerification =
    config.nodeEnv.toLowerCase() === "production" || Option.isSome(config.resendApiKey);

  const google =
    Option.isSome(config.googleClientId) && Option.isSome(config.googleClientSecret)
      ? {
          google: {
            clientId: config.googleClientId.value,
            clientSecret: Redacted.value(config.googleClientSecret.value),
            requireEmailVerification,
          },
        }
      : {};

  const github =
    Option.isSome(config.githubClientId) && Option.isSome(config.githubClientSecret)
      ? {
          github: {
            clientId: config.githubClientId.value,
            clientSecret: Redacted.value(config.githubClientSecret.value),
            requireEmailVerification,
          },
        }
      : {};

  /** A confirmation link always leads back to the app, which may be on another host than the API. */
  const leadBackToApp = (verifyUrl: string): string => {
    const link = new URL(verifyUrl);
    const target = link.searchParams.get("callbackURL") ?? "/";
    if (!URL.canParse(target)) {
      link.searchParams.set("callbackURL", `${appBase}/${target.replace(/^\/+/u, "")}`);
    }

    return link.href;
  };

  /**
   * A single sign-on callback asks for this mail inside its transaction. Counting the mail needs a
   * second database connection, so it waits until the transaction has given up its own.
   */
  const sendVerificationEmail = (input: {
    readonly url: string;
    readonly user: { readonly email: string; readonly name: string };
  }) =>
    queueAfterTransactionHook(async () => {
      if (
        mailer === null ||
        !(await Effect.runPromise(takeVerificationMail(store, input.user.email)))
      ) {
        return;
      }

      await Effect.runPromise(
        mailer
          .send({
            email: {
              kind: "verifyEmail",
              recipientName: input.user.name || input.user.email,
              verifyUrl: leadBackToApp(input.url),
            },
            to: input.user.email,
          })
          .pipe(Effect.ignore),
      );
    });

  /** Mails a confirmation link for an account that already exists. */
  const sendConfirmationLink = async (
    user: { readonly email: string; readonly id: string; readonly name: string },
    expiresInSeconds?: number,
  ) => {
    const token = await createEmailVerificationToken(
      authSecret,
      user.email,
      undefined,
      expiresInSeconds,
      { userId: user.id },
    );
    const query = new URLSearchParams({ callbackURL: `${appBase}/`, token });
    await sendVerificationEmail({
      url: `${apiBase}/api/auth/verify-email?${query.toString()}`,
      user,
    });
  };

  /** Changes who is in a workspace, as the workspace itself records it. */
  const changeMember = async <A>(
    change: (members: DirectoryMembers) => Effect.Effect<A, DirectoryMembersError>,
  ): Promise<A> => {
    const members = directoryMembers();
    if (members === null) {
      throw new Error("This server is not connected to its workspaces yet.");
    }

    const outcome = await Effect.runPromise(change(members).pipe(Effect.result));
    if (Result.isFailure(outcome)) {
      throw new APIError(outcome.failure.conflict ? "CONFLICT" : "INTERNAL_SERVER_ERROR", {
        message: outcome.failure.reason,
      });
    }

    return outcome.success;
  };

  /** Directory sync only covers addresses on the domain the workspace proved in DNS. */
  const requireDirectoryDomain = async (workspaceId: string, emails: readonly string[]) => {
    const saml = await Effect.runPromise(store.getSamlConfig(workspaceId));
    if (saml === null || !saml.domainVerified || saml.domain.length === 0) {
      throw new APIError("FORBIDDEN", {
        message:
          "This workspace has no verified domain. Verify one in Settings → Security to add or update people.",
      });
    }
    if (!emails.every((email) => isEmailOnDomain(email, saml.domain))) {
      throw new APIError("FORBIDDEN", {
        message: `Email addresses must be on this workspace's verified domain, ${saml.domain}.`,
      });
    }
  };

  const rawScim = scim({
    authentication: {
      verifyBearerToken: async ({ token }) => {
        const tokenHash = await Effect.runPromise(sha256Hex(token));
        const lookup = await Effect.runPromise(
          store.findScimByTokenHash(tokenHash).pipe(
            Effect.tapError(({ reason }) =>
              Effect.logError("Could not check a directory's token").pipe(
                Effect.annotateLogs({ reason }),
              ),
            ),
            Effect.result,
          ),
        );
        // An identity provider told that its token is wrong can stop syncing until someone replaces it.
        if (Result.isFailure(lookup)) {
          throw new APIError("SERVICE_UNAVAILABLE", {
            detail: "Peal couldn't check this token. Try again in a moment.",
            schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
            status: "503",
          });
        }
        const record = lookup.success;

        if (record === null) {
          return null;
        }

        return {
          connection: {
            id: record.connectionId,
            provisioningDomainId: record.workspaceId,
          },
          credentialId: `scim_cred_${record.workspaceId}`,
          scopes: ["scim.users.read", "scim.users.write", "scim.groups.read", "scim.groups.write"],
        };
      },
    },
    connections: [],
    identity: {
      resolveUser: async ({ provisioningDomainId, resource }) => {
        await requireDirectoryDomain(provisioningDomainId, [resource.primaryEmail]);

        return { action: "create" };
      },
      // The directory decides who is in the workspace, not what someone's Peal account looks like.
      // Left as the manager of the account, its updates would also fail as soon as anyone else
      // used the address it has on file, including the one that takes a person's access away.
      reconcileUser: async (state, context) => {
        if (state.profileSourceId !== undefined) {
          await context.database.update({
            model: "scimSubject",
            update: { profileSourceId: null },
            where: [{ field: "userId", value: state.userId }],
          });
        }
      },
    },
    managedConnections: {
      credentialHashSecret: deriveScimHashSecret(authSecret),
    },
    projection: {
      reconcileUser: async (projected, context) => {
        const workspaceId = projected.provisioningDomainId;
        const userId = projected.userId;

        // Removing someone works even when the domain is no longer verified.
        if (!projected.active) {
          await changeMember((members) => members.remove({ userId, workspaceId }));
          await Effect.runPromise(store.deleteMembership(workspaceId, userId));
          await deleteOAuthGrants(context.database, memberGrantsWhere(workspaceId, userId));
          await context.database.deleteMany({
            model: "session",
            where: [{ field: "userId", value: userId }],
          });
          await Effect.runPromise(
            deleteUnclaimedDeprovisionedUser(context.database, store, userId),
          );
        } else {
          const rawEntries = await context.database.findMany<object>({
            model: "scimUser",
            where: [
              { field: "provisioningDomainId", value: workspaceId },
              { field: "userId", value: userId },
            ],
          });
          const entries = (await Effect.runPromise(decodeDirectoryEntries(rawEntries))).filter(
            (entry) => entry.active,
          );
          await requireDirectoryDomain(
            workspaceId,
            entries.map((entry) => entry.primaryEmail),
          );

          const rawUser = await context.database.findOne<object>({
            model: "user",
            where: [{ field: "id", value: userId }],
          });
          const user = Option.getOrUndefined(
            Schema.decodeUnknownOption(ScimUserRowSchema)(rawUser),
          );
          // The address is the one the person signs in with; the name is the directory's.
          const email = user?.email ?? `${userId}@scim.local`;
          const name = entries.find((entry) => (entry.displayName ?? "").length > 0)?.displayName;

          const joined = await changeMember((members) =>
            syncDirectoryMember(store, members, {
              email,
              name: name ?? user?.name ?? email,
              userId,
              workspaceId,
            }),
          );
          // A grant older than the membership belongs to an earlier one and must not work again.
          if (joined) {
            await deleteOAuthGrants(context.database, memberGrantsWhere(workspaceId, userId));
          }
        }

        // Atomically update SCIM sync timestamp & member count without clobbering concurrent token/enabled edits.
        const nowMs = await Effect.runPromise(Clock.currentTimeMillis);
        await Effect.runPromise(
          store
            .updateScimSyncStatus(workspaceId, DateTime.formatIso(DateTime.makeUnsafe(nowMs)))
            .pipe(Effect.ignore),
        );
      },
    },
  });

  const findDirectoryEntry = async (context: AuthContext, scimUserId: string) =>
    Option.getOrNull(
      Schema.decodeUnknownOption(DirectoryUserEntry)(
        await context.adapter.findOne<object>({
          model: "scimUser",
          where: [{ field: "id", value: scimUserId }],
        }),
      ),
    );

  /** Someone added by a directory has no password, and SAML only signs in confirmed addresses. */
  const invitePersonToConfirm = async (context: AuthContext, scimUserId: string) => {
    const entry = await findDirectoryEntry(context, scimUserId);
    const user =
      entry !== null && entry.active
        ? await context.internalAdapter.findUserById(entry.userId)
        : null;
    if (user !== null && !user.emailVerified) {
      await sendConfirmationLink(user, DIRECTORY_LINK_SECONDS);
    }
  };

  /** Directory updates of an entry that is still inactive, whose person may need a link once it is active. */
  const updatesOfInactiveEntries = new WeakSet<Request>();

  const noteInactiveEntry = async (context: GenericEndpointContext) => {
    const maybeParams = Schema.decodeUnknownOption(DirectoryUserParams)(context.params);
    const entry = Option.isSome(maybeParams)
      ? await findDirectoryEntry(context.context, maybeParams.value.userId)
      : null;
    if (entry !== null && !entry.active && context.request !== undefined) {
      updatesOfInactiveEntries.add(context.request);
    }
  };

  type PluginSchema = NonNullable<BetterAuthPlugin["schema"]>;
  const scimSchema: PluginSchema = {};
  for (const [tableName, tableDef] of Object.entries(rawScim.schema)) {
    if (tableDef !== undefined) {
      scimSchema[tableName] = tableDef;
    }
  }
  const scimPlugin = { ...rawScim, schema: scimSchema };

  let transferOwnedSsoProviders:
    | ((
        userId: string,
        survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>>,
      ) => Promise<void>)
    | null = null;
  let cleanupDeletedUserPluginData: ((userId: string, email: string) => Promise<void>) | null =
    null;
  let dropAccessBeforeConfirmation: ((userId: string) => Promise<void>) | null = null;
  let isGrantActive: ((key: OAuthGrantKey) => Promise<boolean>) | null = null;

  const auth = betterAuth({
    account: {
      encryptOAuthTokens: true,
    },
    advanced: {
      disableCSRFCheck: false,
      disableOriginCheck: false,
      // Its sign-in and registration limits count per address. Without one, everyone shares a count.
      ipAddress: { ipAddressHeaders: [CLIENT_ADDRESS_HEADER] },
      ...(isCrossSiteHttps(config.appUrl, config.apiUrl)
        ? {
            defaultCookieAttributes: {
              sameSite: "none" as const,
              secure: true,
            },
          }
        : {}),
    },
    baseURL: config.apiUrl,
    database,
    databaseHooks: {
      session: {
        create: {
          before: async (_session, context) => ({
            data: {
              secondFactorVerified: context !== null && SECOND_FACTOR_PATHS.has(context.path ?? ""),
            },
          }),
        },
      },
      user: {
        create: {
          after: async (createdUser, context) => {
            await Effect.runPromise(
              handleCreatedUserTermsAcceptance({
                billingEnabled: config.billingEnabled,
                headers: context?.headers,
                path: context?.path,
                store,
                userId: createdUser.id,
              }),
            );

            if (posthog === null) {
              return;
            }

            const rawSessionId = context?.headers?.get("x-posthog-session-id");
            const posthogSessionId =
              rawSessionId !== null && rawSessionId !== undefined
                ? extractPostHogSessionId(
                    Headers.fromInput({ "x-posthog-session-id": rawSessionId }),
                  )
                : undefined;

            await Effect.runPromise(
              posthog
                .capture({
                  distinctId: createdUser.id,
                  event: "user_signed_up",
                  ...(posthogSessionId !== undefined ? { posthogSessionId } : {}),
                })
                .pipe(Effect.ignoreCause),
            );
          },
        },
        update: {
          // A workspace's directory never changes the address a person signs in with, not even for
          // someone added by an earlier version that is still running during an update.
          before: async (_user, context) =>
            context?.path?.startsWith("/scim/") === true
              ? { data: { email: undefined, emailVerified: undefined } }
              : undefined,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      // The app shows the same answer for every address, so a pending account gets its link here.
      onExistingUserSignUp: async ({ user }) => {
        if (!user.emailVerified) {
          await sendConfirmationLink(user);
        }
      },
      requireEmailVerification,
    },
    emailVerification: {
      autoSignInAfterVerification: true,
      // Whoever opened the account before the address was confirmed may not be its owner.
      beforeEmailVerification: async (unconfirmedUser) => {
        await dropAccessBeforeConfirmation?.(unconfirmedUser.id);
      },
      // A refused sign-in sends a new link, because the first one expires after an hour.
      sendOnSignIn: true,
      sendOnSignUp: true,
      sendVerificationEmail,
    },
    hooks: {
      after: createAuthMiddleware(async (context) => {
        const { returned } = context.context;
        const failed = isAPIError(returned);
        if (context.path === "/sign-up/email" && !failed) {
          await rememberChosenPassword(context);

          return;
        }
        if (
          context.path === "/sign-in/email" &&
          failed &&
          returned.body?.code === "EMAIL_NOT_VERIFIED"
        ) {
          await rememberChosenPassword(context);

          throw confirmationLinkSent();
        }
        if (context.path === "/scim/v2/Users" && context.method === "POST" && !failed) {
          const maybeCreatedUser = Schema.decodeUnknownOption(DirectoryUserResource)(returned);
          if (Option.isSome(maybeCreatedUser)) {
            await invitePersonToConfirm(context.context, maybeCreatedUser.value.id);
          }

          return;
        }
        if (context.path === DIRECTORY_USER_PATH) {
          const maybeParams = Schema.decodeUnknownOption(DirectoryUserParams)(context.params);
          if (
            !failed &&
            Option.isSome(maybeParams) &&
            context.request !== undefined &&
            updatesOfInactiveEntries.has(context.request)
          ) {
            await invitePersonToConfirm(context.context, maybeParams.value.userId);
          }

          return;
        }

        const userId = context.context.session?.user.id;
        if (userId === undefined || !FORGET_TRUSTED_BROWSERS_PATHS.has(context.path) || failed) {
          return;
        }

        await context.context.adapter.deleteMany({
          model: "verification",
          where: [{ field: "value", value: userId }, ANY_TRUSTED_BROWSER],
        });
      }),
      before: createAuthMiddleware(async (context) => {
        refuseUnsupportedInput(context);

        if (context.path === "/verify-email") {
          await checkConfirmationLink(context, `${appBase}/login?confirm=email`);
        } else if (context.path === "/sign-in/email") {
          await confirmWithPassword(context);
        } else if (
          context.path === DIRECTORY_USER_PATH &&
          (context.method === "PUT" || context.method === "PATCH")
        ) {
          await noteInactiveEntry(context);
        } else if (context.path === "/delete-user") {
          await requirePasswordToDelete(context);
        } else if (context.path === SAML_RESPONSE_PATH) {
          refuseOversizedSamlResponse(context, `${appBase}/login`);
        }
      }),
    },
    // A sign-in at Google or GitHub that was refused or expired comes back to the API's address,
    // where nobody can sign in.
    onAPIError: { errorURL: `${appBase}/login` },
    plugins: [
      jwt({
        disableSettingJwtHeader: true,
      }),
      twoFactor({
        issuer: "Peal",
      }),
      oauthProvider({
        // The consent page lists scopes, so a client gets personal details only through the
        // `profile` and `email` scopes. Better Auth ignores an OIDC `claims.userinfo` name that is
        // missing from this list.
        advertisedMetadata: {
          claims_supported: ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp"],
        },
        // RFC 7591 native MCP clients often omit application_type when registering loopback or
        // custom-scheme callbacks; "infer" keeps web defaults for HTTPS while allowing native URIs.
        clientRegistrationDefaultApplicationType: "infer",
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultResources: [mcpResourceUrl, apiBase],
        consentPage: `${appBase}/oauth/consent`,
        customAccessTokenClaims: ({ referenceId }) =>
          referenceId !== undefined ? { [OAUTH_WORKSPACE_CLAIM]: referenceId } : {},
        customUserInfoClaims: async ({ jwt: payload }) => {
          const maybeClaims = Schema.decodeOption(JwtOAuthClaimsSchema)(payload);
          if (
            isGrantActive === null ||
            Option.isNone(maybeClaims) ||
            !(await isGrantActive(jwtGrantKey(maybeClaims.value)))
          ) {
            throw new APIError("UNAUTHORIZED", {
              error: "invalid_token",
              error_description: "This access was revoked.",
            });
          }

          return {};
        },
        enforcePerClientResources: false,
        loginPage: `${appBase}/login`,
        // The consent page asks for the workspace itself, so no page runs between login and consent.
        postLogin: {
          consentReferenceId,
          page: `${appBase}/oauth/consent`,
          shouldRedirect: () => false,
        },
        resources: [mcpResourceUrl, apiBase],
        scopes: [...PEAL_OAUTH_SCOPES],
      }),
      oauthGrants(store),
      sso({
        domainVerification: {
          enabled: true,
          tokenPrefix: "peal-sso-verify",
        },
        // Defense-in-depth alongside HTTP route blocking: reject any Better Auth SSO
        // update/delete mutation outside Peal's workspace owner enterprise APIs.
        guardProviderMutation: () => {
          throw new Error(
            "SSO providers must be managed via Peal workspace owner enterprise APIs.",
          );
        },
        // Disables unprivileged public self-registration via POST /api/auth/sso/register;
        // SAML providers are managed exclusively by workspace owners via /api/enterprise/:workspaceId/saml.
        providersLimit: 0,
      }),
      scimPlugin,
    ],
    secret: authSecret,
    session: {
      additionalFields: {
        secondFactorVerified: { input: false, required: false, type: "boolean" },
      },
    },
    socialProviders: {
      ...google,
      ...github,
    },
    trustedOrigins: [config.appUrl, config.apiUrl],
    user: {
      deleteUser: {
        afterDelete: async (deletedUser) => {
          await Effect.runPromise(cleanupDeletedUserOperationalData(store, deletedUser));
          if (cleanupDeletedUserPluginData !== null) {
            await cleanupDeletedUserPluginData(deletedUser.id, deletedUser.email);
          }
        },
        beforeDelete: async (targetUser) => {
          const safety = await Effect.runPromise(
            store.checkUserDeletionSafety(targetUser.id),
          ).catch(() => {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              code: "ACCOUNT_DELETE_PRECHECK_FAILED",
              message: "Could not verify workspace ownership before deleting account.",
            });
          });

          const soleOwner = () =>
            new APIError("CONFLICT", {
              code: "SOLE_WORKSPACE_OWNER",
              message:
                "You are the only owner of a workspace. Delete it in Settings → General, or make another member an owner, then delete your account. If you just deleted the workspace, try again in a minute.",
            });
          if (!safety.allowed) {
            throw soleOwner();
          }

          if (transferOwnedSsoProviders !== null) {
            await transferOwnedSsoProviders(targetUser.id, safety.survivingOwnersByWorkspace);
          }

          // Recorded before the account goes, so that a server stop can't leave its data behind.
          await Effect.runPromise(
            recordUserCleanup(store, targetUser.id, USER_ANALYTICS_ERASURE_DELAY_MS),
          ).catch(() => {
            throw new APIError("INTERNAL_SERVER_ERROR", {
              code: "ACCOUNT_DELETE_PRECHECK_FAILED",
              message: "Could not prepare the deletion of your account. Try again.",
            });
          });

          // A workspace would go on counting a deleted account as an owner, and let its last real
          // one leave. It also has the last word on who that is, so this happens while the account
          // can still be kept.
          for (const workspaceId of safety.workspaceIds) {
            try {
              await changeMember((members) =>
                members.remove({ userId: targetUser.id, workspaceId }),
              );
            } catch (error) {
              throw isAPIError(error) && error.status === "CONFLICT" ? soleOwner() : error;
            }
            await Effect.runPromise(store.deleteMembership(workspaceId, targetUser.id));
          }
        },
        enabled: true,
      },
      // Runs for new, newly linked and returning people alike.
      validateUserInfo: async ({ source, user }, context) => {
        if (source.method !== "sso-saml" && source.method !== "sso-oidc") {
          return;
        }

        const rejected = {
          error: "email_outside_saml_domain",
          errorDescription: "This email address isn't on the domain verified for this sign-in.",
        };
        if (context === null) {
          return rejected;
        }

        // Runs inside the sign-in's transaction, so it must not wait for a second connection.
        const database = await getCurrentAdapter(context.context.adapter);
        const maybeProvider = Schema.decodeUnknownOption(SsoProviderDomainRowSchema)(
          await database.findOne<object>({
            model: "ssoProvider",
            where: [{ field: "providerId", value: source.sso?.providerId ?? "" }],
          }),
        );
        if (Option.isNone(maybeProvider) || maybeProvider.value.domainVerified !== true) {
          return rejected;
        }

        const emails = [user.email ?? ""];
        if (source.action !== "create-user") {
          const account = await context.context.internalAdapter.findUserById(user.id ?? "");
          emails.push(account?.email ?? "");
        }

        if (!emails.every((email) => isEmailOnDomain(email, maybeProvider.value.domain))) {
          return rejected;
        }
        if (source.action !== "create-user") {
          return;
        }

        // The directory renamed someone who already has an account under their earlier address.
        const renamed = await database.findOne<object>({
          model: "scimUser",
          where: [
            { field: "provisioningDomainId", value: maybeProvider.value.organizationId ?? "" },
            { field: "primaryEmail", mode: "insensitive", value: user.email ?? "" },
          ],
        });

        return renamed === null
          ? undefined
          : {
              error: "email_changed_in_directory",
              errorDescription:
                "Your address changed in your company's directory. Sign in to Peal with your earlier address.",
            };
      },
    },
  });

  dropAccessBeforeConfirmation = async (userId) => {
    await dropUnconfirmedAccess(await auth.$context, userId);
  };

  transferOwnedSsoProviders = async (userId, survivingOwnersByWorkspace) => {
    const context = await auth.$context;
    let rawProviders: readonly object[];
    try {
      rawProviders = await context.adapter.findMany<object>({
        model: "ssoProvider",
        where: [{ field: "userId", value: userId }],
      });
    } catch (cause) {
      await Effect.runPromise(
        Effect.logWarning(
          `Failed to inspect SAML providers owned by deleting user ${userId}`,
          cause,
        ),
      );
      throw new APIError("INTERNAL_SERVER_ERROR", {
        code: "SSO_PROVIDER_TRANSFER_FAILED",
        message: "Could not inspect workspace SAML providers before deleting account.",
      });
    }

    for (const rawProvider of rawProviders) {
      const maybeProvider = Schema.decodeUnknownOption(SsoProviderOwnerRowSchema)(rawProvider);
      if (Option.isNone(maybeProvider)) {
        continue;
      }

      const workspaceId = maybeProvider.value.organizationId;
      if (workspaceId === null || workspaceId === undefined || workspaceId.length === 0) {
        continue;
      }

      let candidateOwnerIds = survivingOwnersByWorkspace[workspaceId];
      if (candidateOwnerIds === undefined) {
        const workspaceMembers = await Effect.runPromise(
          store.listWorkspaceMembers(workspaceId),
        ).catch(() => {
          throw new APIError("INTERNAL_SERVER_ERROR", {
            code: "SSO_PROVIDER_TRANSFER_FAILED",
            message: "Could not verify surviving workspace owners for SAML provider transfer.",
          });
        });
        candidateOwnerIds = workspaceMembers
          .filter((member) => member.userId !== userId && member.role === "owner")
          .map((member) => member.userId)
          .toSorted();
      }

      // Solo workspace with no surviving co-owner: leave for post-delete cleanup / FK cascade.
      if (candidateOwnerIds.length === 0) {
        continue;
      }

      let transferred = false;
      for (const candidateOwnerId of candidateOwnerIds) {
        try {
          const existingOwner = await context.adapter.findOne<{ readonly id: string }>({
            model: "user",
            where: [{ field: "id", value: candidateOwnerId }],
          });
          if (existingOwner === null) {
            continue;
          }

          await context.adapter.update({
            model: "ssoProvider",
            update: { userId: existingOwner.id },
            where: [{ field: "id", value: maybeProvider.value.id }],
          });
          transferred = true;
          break;
        } catch {
          // Candidate co-owner may have been deleted concurrently; try next surviving owner.
        }
      }

      if (!transferred) {
        throw new APIError("INTERNAL_SERVER_ERROR", {
          code: "SSO_PROVIDER_TRANSFER_FAILED",
          message: "Could not transfer workspace SAML provider ownership before deleting account.",
        });
      }
    }
  };

  isGrantActive = async (key) =>
    (await findOAuthGrant((await auth.$context).adapter, key)) !== null;

  cleanupDeletedUserPluginData = async (userId: string, email: string) => {
    const context = await auth.$context;
    for (const model of [
      "oauthAccessToken",
      "oauthRefreshToken",
      "oauthConsent",
      "oauthClient",
      "twoFactor",
      "ssoProvider",
      "scimProjectionGrant",
      "scimUser",
      "scimSubject",
      "scimIdentityTombstone",
    ]) {
      try {
        await context.adapter.deleteMany({
          model,
          where: [{ field: "userId", value: userId }],
        });
      } catch {
        // Table may already be empty or cascaded by Postgres foreign-key constraints.
      }
    }

    const verificationSelectors: readonly Where[] = [
      { field: "value", value: userId },
      { field: "identifier", value: chosenPasswordIdentifier(userId) },
      ...(email !== ""
        ? [{ field: "identifier", mode: "insensitive" as const, value: email }]
        : []),
    ];
    for (const selector of verificationSelectors) {
      try {
        await context.adapter.deleteMany({
          model: "verification",
          where: [selector],
        });
      } catch {
        // Table may already be empty.
      }
    }
  };

  return auth;
};

export type PealBetterAuthInstance = ReturnType<typeof buildBetterAuthInstance>;

export interface OAuthIntrospectionOutcome {
  readonly active: boolean;
  readonly clientId?: string;
  readonly scopes: readonly string[];
  readonly userId?: string;
  readonly workspaceId?: string;
}

export interface PealBetterAuthShape {
  readonly auth: PealBetterAuthInstance;
  readonly authServerMetadata: (request: Request) => Promise<Response>;
  /**
   * Connects directory sync to the workspace's own member list. The domain client depends on this
   * service, so the HTTP layer binds it once both exist; until then, sync requests fail.
   */
  readonly bindDirectoryMembers: (members: DirectoryMembers) => void;
  /** Ends every grant a person has in one workspace. Run it when they join or leave. */
  readonly deleteMemberOAuthGrants: (
    workspaceId: string,
    userId: string,
  ) => Effect.Effect<void, EnterpriseAuthError>;
  readonly deleteWorkspaceAuthData: (workspaceId: string) => Effect.Effect<void>;
  readonly deleteWorkspaceAuthDataStrict: (
    workspaceId: string,
  ) => Effect.Effect<void, EnterpriseAuthError>;
  /** The address someone signs in with, or null if they have no account. */
  readonly emailOf: (userId: string) => Effect.Effect<string | null, EnterpriseAuthError>;
  readonly disableSamlProvider: (providerId: string) => Effect.Effect<void, EnterpriseAuthError>;
  /** The session behind a request, or null when it has none that still works. */
  readonly getSession: (headers: globalThis.Headers) => Effect.Effect<
    {
      readonly email: string;
      readonly emailVerified: boolean;
      readonly name: string;
      readonly secondFactorVerified: boolean;
      readonly sessionId: string | null;
      readonly sessionToken: string | null;
      readonly twoFactorEnabled: boolean;
      readonly userId: string;
    } | null,
    CredentialReadError
  >;
  readonly handler: (request: Request) => Promise<Response>;
  readonly listDirectoryMembers: Effect.Effect<readonly DirectoryMember[], EnterpriseAuthError>;
  /** Non-credential auth provider IDs (for example `google`, `github`) linked to a user. */
  readonly listLinkedProviders: (
    userId: string,
  ) => Effect.Effect<readonly string[], EnterpriseAuthError>;
  readonly listOAuthGrants: (
    owner: OAuthGrantOwner,
  ) => Effect.Effect<readonly OAuthGrant[], EnterpriseAuthError>;
  readonly openIdConfigMetadata: (request: Request) => Promise<Response>;
  /** Deletes SCIM identity tombstones whose `deletedAt` timestamp is older than `olderThanMs`. */
  readonly pruneExpiredScimTombstones: (
    olderThanMs: number,
  ) => Effect.Effect<number, EnterpriseAuthError>;
  readonly registerOAuthApp: (input: {
    readonly name: string;
    readonly redirectUri: string;
    readonly scopes: readonly string[];
  }) => Effect.Effect<
    { readonly clientId: string; readonly clientSecret: string | null },
    EnterpriseAuthError
  >;
  /**
   * Checks the settings and turns them on for sign-in. Until the domain is proven they are only
   * checked: sign-in finds a provider by its domain, so an unproven claim would hide the real one.
   */
  readonly registerSamlProvider: (input: {
    readonly acsUrl: string;
    readonly certificate: string;
    readonly domain: string;
    readonly domainVerified: boolean;
    readonly entityId: string;
    readonly entryPoint: string;
    readonly issuer: string;
    readonly ownerUserId: string;
    readonly providerId: string;
    readonly workspaceId: string;
  }) => Effect.Effect<void, EnterpriseAuthError>;
  readonly revokeOAuthClient: (clientId: string) => Effect.Effect<void>;
  readonly revokeOAuthClientStrict: (clientId: string) => Effect.Effect<void, EnterpriseAuthError>;
  /** Ends a grant and every token issued from it. Returns null when the owner has no such grant. */
  readonly revokeOAuthGrant: (
    grantId: string,
    owner: OAuthGrantOwner,
  ) => Effect.Effect<
    { readonly clientId: string; readonly workspaceId: string } | null,
    EnterpriseAuthError
  >;
  readonly userExists: (userId: string) => Effect.Effect<boolean, EnterpriseAuthError>;
  /** What an access token allows. One that is unknown, ended or revoked is not `active`. */
  readonly verifyOAuthBearer: (
    token: string,
  ) => Effect.Effect<OAuthIntrospectionOutcome, CredentialReadError>;
  readonly verifySamlDomainDns: (input: {
    readonly domain: string;
    readonly expectedToken: string;
  }) => Effect.Effect<{ readonly verified: boolean; readonly reason?: string }>;
}

/**
 * Unified Better Auth Enterprise service hosting:
 * - Email/password (with email verification) + Google/GitHub social sign-in
 * - TOTP Multi-Factor Authentication (`twoFactor`)
 * - OAuth 2.1 / OIDC Authorization Server + RFC 7591 Dynamic Client Registration (`@better-auth/oauth-provider` + `jwt`)
 * - Enterprise SAML 2.0 / OIDC SSO (`@better-auth/sso` with domain verification & locked registration)
 * - Enterprise SCIM 2.0 Directory Provisioning (`@better-auth/scim` with workspace projection)
 */
export class PealBetterAuth extends Context.Service<PealBetterAuth, PealBetterAuthShape>()(
  "Peal/BetterAuth",
) {}

/**
 * Overridable DNS TXT lookup resolver for SAML domain verification.
 * Defaults to Node's `dns/promises` `resolveTxt`; tests may override via `Layer.succeed`.
 */
export const SamlDnsTxtResolver = Context.Reference<
  (host: string) => Promise<readonly (readonly string[])[]>
>("Peal/SamlDnsTxtResolver", {
  defaultValue: () => resolveTxt,
});

const isLoopbackHttpRedirect = (uri: string): boolean => {
  try {
    const parsed = new URL(uri);

    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
};

const formatBetterAuthFailure = (error: Error | string): string => {
  const maybeErrorBody = Schema.decodeUnknownOption(AuthErrorBodySchema)(error);

  if (Option.isSome(maybeErrorBody)) {
    const description =
      maybeErrorBody.value.body?.error_description ??
      maybeErrorBody.value.body?.message ??
      maybeErrorBody.value.message;
    if (description !== undefined && description.length > 0) {
      return description;
    }
  }

  return error instanceof Error ? error.message : error;
};

/**
 * Live scoped `PealBetterAuth` layer.
 * - Shares `@effect/sql-pg` `SqlClient` via a Kysely PostgreSQL dialect and auto-runs Better Auth core + plugin migrations when `SqlClient` is provided.
 * - Uses deterministic `memoryAdapter` when `SqlClient` is absent (unit tests and zero-DB local dev).
 */
export const PealBetterAuthLive: Layer.Layer<
  PealBetterAuth,
  EnterpriseAuthError,
  ServerConfig | OperationalStore
> = Layer.effect(
  PealBetterAuth,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePostHog = yield* Effect.serviceOption(PostHogService);
    const resolveTxtFn = yield* SamlDnsTxtResolver;

    let database:
      | { readonly dialect: Dialect; readonly transaction: boolean; readonly type: "postgres" }
      | ReturnType<typeof memoryAdapter>;
    let memoryDb: MemoryDbStore | null = null;

    if (Option.isSome(maybeSql)) {
      database = {
        dialect: makeEffectSqlPgDialect(maybeSql.value),
        transaction: true,
        type: "postgres",
      };
    } else {
      memoryDb = {
        account: [],
        jwks: [],
        oauthAccessToken: [],
        oauthClient: [],
        oauthConsent: [],
        oauthRefreshToken: [],
        oauthResource: [],
        scimProvider: [],
        session: [],
        ssoProvider: [],
        twoFactor: [],
        user: [],
        verification: [],
      };
      database = memoryAdapter(memoryDb);
    }

    let boundDirectoryMembers: DirectoryMembers | null = null;
    const auth = buildBetterAuthInstance({
      config,
      database,
      directoryMembers: () => boundDirectoryMembers,
      mailer: Option.isSome(maybeMailer) ? maybeMailer.value : null,
      posthog: Option.isSome(maybePostHog) ? maybePostHog.value : null,
      store,
    });

    if (Option.isSome(maybeSql)) {
      yield* Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({
            reason: `Better Auth Postgres migration failed: ${String(error)}`,
          }),
        try: async () => {
          const migrations = await getMigrations(auth.options);
          // Earlier versions trusted every browser that passed two-factor sign-in without asking.
          // They have no `secondFactorVerified` column, so this happens once, just before it exists.
          const trustedWithoutAsking = migrations.toBeAdded.some(
            ({ fields, table }) => table === "session" && "secondFactorVerified" in fields,
          );
          if (trustedWithoutAsking) {
            const { adapter } = await auth.$context;
            await adapter.deleteMany({ model: "verification", where: [ANY_TRUSTED_BROWSER] });
          }
          await migrations.runMigrations();

          // Apps registered before Peal refused these addresses.
          const { adapter } = await auth.$context;
          await adapter.updateMany({
            model: "oauthClient",
            update: { backchannelLogoutUri: null },
            where: [{ field: "backchannelLogoutUri", operator: "ne", value: null }],
          });

          // Settings saved before Peal waited for proof of the domain. See `registerSamlProvider`.
          for (const domainVerified of [false, null]) {
            await adapter.deleteMany({
              model: "ssoProvider",
              where: [{ field: "domainVerified", value: domainVerified }],
            });
          }
        },
      });
    } else if (memoryDb !== null) {
      const targetMemoryDb = memoryDb;
      yield* Effect.promise(async () => {
        const context = await auth.$context;
        for (const [key, table] of Object.entries(context.tables)) {
          targetMemoryDb[key] = targetMemoryDb[key] ?? [];
          if (table.modelName !== undefined) {
            targetMemoryDb[table.modelName] = targetMemoryDb[table.modelName] ?? [];
          }
        }
      });
    }

    // Earlier versions let a directory manage the accounts it created. See `reconcileUser`.
    yield* Effect.tryPromise({
      catch: (error) =>
        new EnterpriseAuthError({
          reason: `Could not release accounts managed by a directory: ${String(error)}`,
        }),
      try: async () => {
        const { adapter } = await auth.$context;
        await adapter.updateMany({
          model: "scimSubject",
          update: { profileSourceId: null },
          where: [{ field: "profileSourceId", operator: "ne", value: null }],
        });
        await adapter.updateMany({
          model: "scimIdentityTombstone",
          update: { profile: "preserve" },
          where: [{ field: "profile", value: "manage" }],
        });
      },
    });

    const { adapter: authAdapter } = yield* Effect.promise(() => auth.$context);
    yield* deleteLeftoverDirectories(authAdapter, store).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("Could not delete the directories of deleted workspaces", cause),
      ),
    );

    const apiBase = stripTrailingSlashes(config.apiUrl);
    const mcpResourceUrl = `${apiBase}/api/mcp`;
    const authServerMetadata = withoutBackchannelLogout(oauthProviderAuthServerMetadata(auth));
    const openIdConfigMetadata = withoutBackchannelLogout(oauthProviderOpenIdConfigMetadata(auth));
    const resourceActions = oauthProviderResourceClient(auth).getActions();

    const listLinkedProviders: PealBetterAuthShape["listLinkedProviders"] = (userId) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({
            reason: `Failed to list linked auth providers: ${String(error)}`,
          }),
        try: async () => {
          const context = await auth.$context;
          const rawAccounts = await context.adapter.findMany<object>({
            model: "account",
            select: ["providerId"],
            where: [{ field: "userId", value: userId }],
          });
          const providerSet = new Set<string>();
          for (const rawAccount of rawAccounts) {
            const maybeAccount = Schema.decodeOption(LinkedAccountRowSchema)(rawAccount);
            const providerId = Option.isSome(maybeAccount)
              ? maybeAccount.value.providerId?.trim().toLowerCase()
              : undefined;
            if (providerId !== undefined && providerId.length > 0 && providerId !== "credential") {
              providerSet.add(providerId);
            }
          }

          return globalThis.Array.from(providerSet);
        },
      });

    const getSession: PealBetterAuthShape["getSession"] = (headers) =>
      readCredential(async () => {
        const result = await auth.api.getSession({ headers });
        if (result === null || result === undefined) {
          return null;
        }

        const maybeUser = Schema.decodeOption(SessionUserSchema)(result.user);
        if (Option.isNone(maybeUser)) {
          return null;
        }

        const maybeSession = Schema.decodeOption(SessionRecordSchema)(result.session);
        const sessionId = Option.isSome(maybeSession) ? maybeSession.value.id : null;
        const sessionToken = Option.isSome(maybeSession) ? maybeSession.value.token : null;

        return {
          email: maybeUser.value.email,
          emailVerified: maybeUser.value.emailVerified === true,
          name: maybeUser.value.name,
          secondFactorVerified:
            Option.isSome(maybeSession) && maybeSession.value.secondFactorVerified === true,
          sessionId,
          sessionToken,
          twoFactorEnabled: maybeUser.value.twoFactorEnabled === true,
          userId: maybeUser.value.id,
        };
      });

    const listDirectoryMembers: PealBetterAuthShape["listDirectoryMembers"] = Effect.tryPromise({
      catch: (error) =>
        new EnterpriseAuthError({ reason: `Failed to list directory members: ${String(error)}` }),
      try: async () => {
        const context = await auth.$context;

        return await context.adapter.findMany<object>({
          limit: 2_147_483_647,
          model: "scimUser",
          where: [{ field: "active", value: true }],
        });
      },
    }).pipe(
      Effect.flatMap(decodeDirectoryEntries),
      Effect.map((entries) =>
        entries.map((entry) => ({
          userId: entry.userId,
          workspaceId: entry.provisioningDomainId,
        })),
      ),
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(
          new EnterpriseAuthError({ reason: `Unreadable directory members: ${String(error)}` }),
        ),
      ),
    );

    const registerOAuthApp: PealBetterAuthShape["registerOAuthApp"] = ({
      name,
      redirectUri,
      scopes,
    }) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({
            reason: `OAuth 2.1 client registration failed: ${formatBetterAuthFailure(
              error instanceof Error ? error : String(error),
            )}`,
          }),
        try: async () => {
          const normalizedScopes = globalThis.Array.from(
            new Set(["openid", "profile", "email", ...scopes]),
          );
          const isNativeLoopback = isLoopbackHttpRedirect(redirectUri);
          const registered = await auth.api.registerOAuthClient({
            body: {
              application_type: isNativeLoopback ? "native" : "web",
              client_name: name,
              grant_types: ["authorization_code", "refresh_token"],
              redirect_uris: [redirectUri],
              response_types: ["code"],
              scope: normalizedScopes.join(" "),
              token_endpoint_auth_method: isNativeLoopback ? "none" : "client_secret_basic",
            },
          });

          return {
            clientId: registered.client_id,
            clientSecret: registered.client_secret ?? null,
          };
        },
      });

    const revokeOAuthClientStrict: PealBetterAuthShape["revokeOAuthClientStrict"] = (clientId) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({
            reason: `Failed to revoke OAuth client "${clientId}": ${String(error)}`,
          }),
        try: async () => {
          const context = await auth.$context;
          await context.adapter.updateMany({
            model: "oauthClient",
            update: { disabled: true },
            where: [{ field: "clientId", value: clientId }],
          });
          await deleteOAuthGrants(context.adapter, [{ field: "clientId", value: clientId }]);
        },
      });

    const revokeOAuthClient: PealBetterAuthShape["revokeOAuthClient"] = (clientId) =>
      revokeOAuthClientStrict(clientId).pipe(Effect.ignore);

    const listOAuthGrants: PealBetterAuthShape["listOAuthGrants"] = (owner) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({ reason: `Failed to list connected apps: ${String(error)}` }),
        try: async () => listStoredOAuthGrants((await auth.$context).adapter, store, owner),
      });

    const revokeOAuthGrant: PealBetterAuthShape["revokeOAuthGrant"] = (grantId, owner) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({ reason: `Failed to revoke app access: ${String(error)}` }),
        try: async () => revokeStoredOAuthGrant((await auth.$context).adapter, grantId, owner),
      });

    const emailOf: PealBetterAuthShape["emailOf"] = (userId) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({ reason: `Failed to look up an account: ${String(error)}` }),
        try: async () =>
          (await (await auth.$context).internalAdapter.findUserById(userId))?.email ?? null,
      });

    const userExists: PealBetterAuthShape["userExists"] = (userId) =>
      emailOf(userId).pipe(Effect.map((email) => email !== null));

    const deleteMemberOAuthGrants: PealBetterAuthShape["deleteMemberOAuthGrants"] = (
      workspaceId,
      userId,
    ) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({
            reason: `Failed to delete a member's app access: ${String(error)}`,
          }),
        try: async () =>
          deleteOAuthGrants((await auth.$context).adapter, memberGrantsWhere(workspaceId, userId)),
      });

    const registerSamlProvider: PealBetterAuthShape["registerSamlProvider"] = (input) =>
      Effect.gen(function* () {
        if (input.entryPoint.trim().length === 0) {
          return yield* new EnterpriseAuthError({
            reason: "SAML IdP SSO URL (entryPoint) is required.",
          });
        }

        if (input.certificate.trim().length === 0 || input.certificate.trim() === "PENDING") {
          return yield* new EnterpriseAuthError({
            reason: "A valid IdP X.509 PEM certificate is required to enable SAML 2.0.",
          });
        }

        const appBase = stripTrailingSlashes(config.appUrl);
        const samlConfigJson = yield* Schema.encodeEffect(SamlProviderConfigJsonSchema)({
          callbackUrl: `${appBase}/`,
          cert: input.certificate,
          entryPoint: input.entryPoint,
          idpMetadata: {
            cert: input.certificate,
            entityID: input.issuer,
            singleSignOnService: [
              {
                Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
                Location: input.entryPoint,
              },
            ],
          },
          issuer: input.entityId,
          spMetadata: {
            entityID: input.entityId,
          },
          wantAssertionsSigned: true,
        }).pipe(
          Effect.mapError(
            (error) =>
              new EnterpriseAuthError({
                reason: `Failed to serialize SAML 2.0 configuration: ${String(error)}`,
              }),
          ),
        );

        yield* Effect.tryPromise({
          catch: (error) =>
            new EnterpriseAuthError({
              reason: `SAML 2.0 provider persistence failed: ${String(error)}`,
            }),
          try: async () => {
            const context = await auth.$context;
            if (!input.domainVerified) {
              await context.adapter.deleteMany({
                model: "ssoProvider",
                where: [{ field: "providerId", value: input.providerId }],
              });

              return;
            }

            const ownerUser = await context.adapter.findOne<{ readonly id: string }>({
              model: "user",
              where: [{ field: "id", value: input.ownerUserId }],
            });
            if (ownerUser === null) {
              throw new Error(
                `Acting owner user "${input.ownerUserId}" does not exist in Better Auth user table`,
              );
            }

            const existing = await context.adapter.findOne<{ readonly id: string }>({
              model: "ssoProvider",
              where: [{ field: "providerId", value: input.providerId }],
            });

            if (existing !== null) {
              await context.adapter.update({
                model: "ssoProvider",
                update: {
                  domain: input.domain,
                  domainVerified: input.domainVerified,
                  issuer: input.issuer,
                  organizationId: input.workspaceId,
                  samlConfig: samlConfigJson,
                },
                where: [{ field: "id", value: existing.id }],
              });

              return;
            }

            await context.adapter.create({
              data: {
                domain: input.domain,
                domainVerified: input.domainVerified,
                issuer: input.issuer,
                organizationId: input.workspaceId,
                providerId: input.providerId,
                samlConfig: samlConfigJson,
                userId: ownerUser.id,
              },
              model: "ssoProvider",
            });
          },
        });
      });

    const disableSamlProvider: PealBetterAuthShape["disableSamlProvider"] = (providerId) =>
      Effect.tryPromise({
        catch: (error) =>
          new EnterpriseAuthError({
            reason: `Failed to disable SAML provider "${providerId}": ${String(error)}`,
          }),
        try: async () => {
          const context = await auth.$context;
          await context.adapter.deleteMany({
            model: "ssoProvider",
            where: [{ field: "providerId", value: providerId }],
          });
        },
      });

    const verifySamlDomainDns: PealBetterAuthShape["verifySamlDomainDns"] = ({
      domain,
      expectedToken,
    }) =>
      Effect.gen(function* () {
        const cleanDomain = stripTrailingDots(domain.trim().toLowerCase());
        if (cleanDomain.length === 0 || expectedToken.trim().length === 0) {
          return { reason: "Domain and verification token are required.", verified: false };
        }

        const lookups = [`_peal-sso-verify.${cleanDomain}`, cleanDomain];
        let matched = false;

        for (const host of lookups) {
          const records = yield* Effect.tryPromise({
            catch: () => new EnterpriseAuthError({ reason: `DNS TXT lookup failed for ${host}` }),
            try: () => resolveTxtFn(host),
          }).pipe(Effect.orElseSucceed(() => [] as readonly (readonly string[])[]));
          if (records.some((chunks) => chunks.join("").includes(expectedToken))) {
            matched = true;
            break;
          }
        }

        if (!matched) {
          return {
            reason: `DNS TXT record containing "${expectedToken}" not found on _peal-sso-verify.${cleanDomain} or ${cleanDomain}.`,
            verified: false,
          };
        }

        return { verified: true };
      });

    const deleteWorkspaceAuthDataStrict: PealBetterAuthShape["deleteWorkspaceAuthDataStrict"] = (
      workspaceId,
    ) =>
      Effect.gen(function* () {
        const apps = yield* store.listOAuthApps(workspaceId).pipe(
          Effect.mapError(
            (error) =>
              new EnterpriseAuthError({
                reason: `Failed to list OAuth apps for workspace "${workspaceId}": ${error.reason}`,
              }),
          ),
        );
        for (const app of apps) {
          yield* revokeOAuthClientStrict(app.clientId);
        }

        yield* Effect.tryPromise({
          catch: (error) =>
            new EnterpriseAuthError({
              reason: `Failed to delete Better Auth grants and SSO providers for workspace "${workspaceId}": ${String(error)}`,
            }),
          try: async () => {
            const context = await auth.$context;
            await deleteOAuthGrants(context.adapter, [
              { field: "referenceId", value: workspaceId },
            ]);
            await context.adapter.deleteMany({
              model: "ssoProvider",
              where: [{ field: "organizationId", value: workspaceId }],
            });
          },
        });

        yield* deleteDirectoryData(authAdapter, store, workspaceId).pipe(
          Effect.mapError(
            (error) =>
              new EnterpriseAuthError({
                reason: `Failed to delete directory data for workspace "${workspaceId}": ${error.reason}`,
              }),
          ),
        );
      });

    const deleteWorkspaceAuthData: PealBetterAuthShape["deleteWorkspaceAuthData"] = (workspaceId) =>
      deleteWorkspaceAuthDataStrict(workspaceId).pipe(Effect.ignore);

    const pruneExpiredScimTombstonesEffect: PealBetterAuthShape["pruneExpiredScimTombstones"] = (
      olderThanMs,
    ) =>
      pruneExpiredScimTombstones(authAdapter, store, olderThanMs).pipe(
        Effect.mapError(
          (error) =>
            new EnterpriseAuthError({
              reason: `Failed to prune expired SCIM identity tombstones: ${error.reason}`,
            }),
        ),
      );

    const checkClientActiveAndWorkspace = (clientId: string) =>
      Effect.gen(function* () {
        const appRow = yield* store
          .findOAuthAppByClientId(clientId)
          .pipe(Effect.mapError(({ reason }) => new CredentialReadError({ reason })));

        if (appRow !== null && appRow.status === "revoked") {
          return { allowed: false as const };
        }

        const rawClient = yield* readCredential(async () => {
          const context = await auth.$context;

          return await context.adapter.findOne<object>({
            model: "oauthClient",
            where: [{ field: "clientId", value: clientId }],
          });
        });

        if (rawClient !== null) {
          const maybeClient = Schema.decodeOption(OAuthClientRowSchema)(rawClient);
          if (Option.isNone(maybeClient) || maybeClient.value.disabled === true) {
            return { allowed: false as const };
          }
        }

        return {
          allowed: true as const,
          ...(appRow !== null ? { workspaceId: appRow.workspaceId } : {}),
        };
      });

    const verifySessionNotExpired = (sessionId: string | null | undefined, nowMs: number) =>
      Effect.gen(function* () {
        if (sessionId === null || sessionId === undefined || sessionId.length === 0) {
          return true;
        }

        const rawSession = yield* readCredential(async () => {
          const context = await auth.$context;

          return await context.adapter.findOne<object>({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });
        });

        if (rawSession === null) {
          return false;
        }

        const maybeSession = Schema.decodeOption(SessionRowSchema)(rawSession);
        if (Option.isNone(maybeSession)) {
          return false;
        }

        const expMs = toMs(maybeSession.value.expiresAt);

        return expMs === null || expMs > nowMs;
      });

    /**
     * Accepts a validly signed or stored token only while its session, client, and grant stand,
     * and limits it to the grant's workspace and scopes.
     */
    const resolveGrantedToken = (
      key: OAuthGrantKey,
      token: { readonly scopes: readonly string[]; readonly sessionId: string | null | undefined },
      nowMs: number,
    ): Effect.Effect<OAuthIntrospectionOutcome, CredentialReadError> =>
      Effect.gen(function* () {
        const [sessionOk, clientCheck, grant] = yield* Effect.all(
          [
            verifySessionNotExpired(token.sessionId, nowMs),
            checkClientActiveAndWorkspace(key.clientId),
            readCredential(async () => findOAuthGrant((await auth.$context).adapter, key)),
          ],
          { concurrency: 3 },
        );
        if (
          !sessionOk ||
          !clientCheck.allowed ||
          grant === null ||
          (clientCheck.workspaceId !== undefined && clientCheck.workspaceId !== grant.workspaceId)
        ) {
          return { active: false, scopes: [] };
        }

        return {
          active: true,
          clientId: key.clientId,
          scopes: token.scopes.filter((scope) => grant.scopes.includes(scope)),
          userId: key.userId,
          workspaceId: grant.workspaceId,
        };
      });

    const verifyOAuthBearer: PealBetterAuthShape["verifyOAuthBearer"] = (token) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;

        // 1. Verify signed JWT access tokens issued for RFC 8707 `resource` audiences
        if (isJwtFormat(token)) {
          const jwtPayload = yield* readCredential(() =>
            resourceActions.verifyBearerToken(token, {
              verifyOptions: {
                audience: [mcpResourceUrl, apiBase],
              },
            }),
          );

          if (jwtPayload === null) {
            return { active: false, scopes: [] };
          }

          const maybeClaims = Schema.decodeOption(JwtOAuthClaimsSchema)(jwtPayload);
          if (Option.isNone(maybeClaims)) {
            return { active: false, scopes: [] };
          }

          const claims = maybeClaims.value;
          const key = jwtGrantKey(claims);
          if (key.userId.length === 0 || key.clientId.length === 0) {
            return { active: false, scopes: [] };
          }

          return yield* resolveGrantedToken(
            key,
            { scopes: splitScopes(claims.scope ?? ""), sessionId: claims.sid },
            nowMs,
          );
        }

        // 2. Verify opaque OAuth access tokens (Better Auth stores SHA-256 base64url unpadded hashes)
        const hashedToken = yield* sha256Base64UrlUnpadded(token);
        const rawRow = yield* readCredential(async () => {
          const context = await auth.$context;

          return await context.adapter.findOne<object>({
            model: "oauthAccessToken",
            where: [{ field: "token", value: hashedToken }],
          });
        });

        if (rawRow === null) {
          return { active: false, scopes: [] };
        }

        const maybeRow = Schema.decodeOption(OAuthAccessTokenRowSchema)(rawRow);
        if (Option.isNone(maybeRow)) {
          return { active: false, scopes: [] };
        }

        const row = maybeRow.value;
        // Better Auth `@better-auth/oauth-provider` stores `revoked` as `Date | null` (or ISO string / boolean).
        const isRevoked =
          row.revoked !== undefined && row.revoked !== null && row.revoked !== false;
        if (isRevoked) {
          return { active: false, scopes: [] };
        }

        const expiresAtMs = toMs(row.expiresAt);
        if (expiresAtMs !== null && expiresAtMs <= nowMs) {
          return { active: false, scopes: [] };
        }

        // Enforce RFC 8707 audience/resource binding on opaque tokens when resources are attached.
        let tokenResources: readonly string[] = [];
        if (Schema.is(Schema.String)(row.resources)) {
          tokenResources = row.resources
            .split(/[\s,]+/u)
            .map((entry) => stripTrailingSlashes(entry))
            .filter((entry) => entry.length > 0);
        } else if (row.resources !== undefined && row.resources !== null) {
          tokenResources = row.resources
            .map((entry) => stripTrailingSlashes(entry))
            .filter((entry) => entry.length > 0);
        }

        if (
          Array.isReadonlyArrayNonEmpty(tokenResources) &&
          !tokenResources.some((resource) => resource === mcpResourceUrl || resource === apiBase)
        ) {
          return { active: false, scopes: [] };
        }

        const clientId =
          row.clientId !== undefined && row.clientId !== null && row.clientId.length > 0
            ? row.clientId
            : undefined;
        const userId =
          row.userId !== undefined && row.userId !== null && row.userId.length > 0
            ? row.userId
            : undefined;

        if (clientId === undefined || userId === undefined) {
          return { active: false, scopes: [] };
        }

        return yield* resolveGrantedToken(
          {
            clientId,
            issuedAtMs: toMs(row.createdAt),
            userId,
            workspaceId: row.referenceId,
          },
          { scopes: splitScopes(row.scopes ?? []), sessionId: row.sessionId },
          nowMs,
        );
      });

    const deleteUserSemaphore = Semaphore.makeUnsafe(1);
    const requestServices = yield* Effect.context<never>();
    const runRequestPromise = Effect.runPromiseWith(requestServices);

    const requestPath = (request: Request): string => {
      try {
        return stripTrailingSlashes(
          new URL(request.url, config.apiUrl).pathname.replace(/\/+/gu, "/"),
        ).toLowerCase();
      } catch {
        return "";
      }
    };

    const isDeleteUserRequest = (request: Request): boolean =>
      request.method === "POST" && requestPath(request).endsWith("/delete-user");

    const directoryWrites = Semaphore.makeUnsafe(DIRECTORY_WRITE_LIMIT);
    const isDirectoryWrite = (request: Request): boolean =>
      request.method !== "GET" && requestPath(request).includes("/scim/");

    const ssoCallbacks = Semaphore.makeUnsafe(SSO_CALLBACK_LIMIT);
    const isSsoCallback = (request: Request): boolean => requestPath(request).includes("/sso/");

    const limitFor = (request: Request): Semaphore.Semaphore | null => {
      if (isDirectoryWrite(request)) {
        return directoryWrites;
      }

      return isSsoCallback(request) ? ssoCallbacks : null;
    };

    const runSerializedDeleteUser = (request: Request): Promise<Response> =>
      runRequestPromise(
        deleteUserSemaphore.withPermits(1)(
          Option.isNone(maybeSql)
            ? Effect.promise(() => auth.handler(request))
            : Effect.scoped(
                Effect.gen(function* () {
                  const sql = maybeSql.value;
                  const connection = yield* sql.reserve;
                  const onConn = <A, E>(query: Effect.Effect<A, E>) =>
                    query.pipe(Effect.provideService(sql.transactionService, [connection, 0]));

                  return yield* Effect.acquireUseRelease(
                    onConn(
                      sql`SELECT pg_advisory_lock(hashtextextended('peal_account_delete', 0))`,
                    ),
                    () => Effect.promise(() => auth.handler(request)),
                    () => releasePostgresAdvisoryLock(sql, onConn, "peal_account_delete"),
                  );
                }),
              ).pipe(
                Effect.catchTag("SqlError", () =>
                  Effect.succeed(
                    new Response(
                      JSON.stringify({
                        code: "ACCOUNT_DELETE_PRECHECK_FAILED",
                        message: "Could not acquire account deletion lock.",
                      }),
                      {
                        headers: { "content-type": "application/json" },
                        status: 500,
                      },
                    ),
                  ),
                ),
              ),
        ),
      );

    return {
      auth,
      authServerMetadata,
      bindDirectoryMembers: (members) => {
        boundDirectoryMembers = members;
      },
      deleteMemberOAuthGrants,
      deleteWorkspaceAuthData,
      deleteWorkspaceAuthDataStrict,
      disableSamlProvider,
      emailOf,
      getSession,
      handler: (request) => {
        if (isDeleteUserRequest(request)) {
          return runSerializedDeleteUser(request);
        }

        const limit = limitFor(request);

        return limit === null
          ? auth.handler(request)
          : runRequestPromise(limit.withPermits(1)(Effect.promise(() => auth.handler(request))));
      },
      listDirectoryMembers,
      listLinkedProviders,
      listOAuthGrants,
      openIdConfigMetadata,
      pruneExpiredScimTombstones: pruneExpiredScimTombstonesEffect,
      registerOAuthApp,
      registerSamlProvider,
      revokeOAuthClient,
      revokeOAuthClientStrict,
      revokeOAuthGrant,
      userExists,
      verifyOAuthBearer,
      verifySamlDomainDns,
    };
  }),
);
