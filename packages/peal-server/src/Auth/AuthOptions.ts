import {
  DEVICE_CODE_GRANT_TYPE,
  oauthDeviceAuthorization,
  oauthProvider,
} from "@better-auth/oauth-provider";
import type { BetterAuthOptions, GenericEndpointContext, User } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { lastLoginMethod } from "better-auth/plugins";
import { admin } from "better-auth/plugins/admin";
import { captcha } from "better-auth/plugins/captcha";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import type { GenericOAuthConfig } from "better-auth/plugins/generic-oauth";
import { jwt } from "better-auth/plugins/jwt";
import { twoFactor } from "better-auth/plugins/two-factor";
import * as Encoding from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AuthMessage, Locale } from "./AuthMail.ts";
import type { AuthSettings, OidcClient, ProviderClient } from "./AuthSettings.ts";
import { trustedOriginsOf } from "./AuthSettings.ts";
import { refuseImpersonated } from "./Impersonation.ts";
import {
  apiResourceOf,
  cliClientId,
  issuerOf,
  mcpResourcesOf,
  oauthPages,
  oauthScopes,
  registrationAllowedScopes,
  registrationDefaultScopes,
  workspaceClaim,
} from "./OAuth.ts";
import { admitProviderUser } from "./ProviderAdmission.ts";
import { admitsSignUp } from "./SignUpGate.ts";

/** Where Better Auth's routes are served, and the links it writes start. */
export const authBasePath = "/api/auth";

/** Session cookies are `peal.session_token`, or `__Secure-peal.session_token` over HTTPS. */
export const cookiePrefix = "peal";

/**
 * The cookie naming how this browser last signed in (`email`, `google`,
 * `oidc`), which the web app's sign-in and sign-up pages read to offer
 * that way first (peal-web's `lastSignInCookie`). Readable by the page; it
 * names a way, never a person.
 */
export const lastSignInCookie = "peal.last-sign-in";

/**
 * The way a sign-in path signs someone in: a provider's callback names the
 * provider; a password, an emailed confirmation and a second step all
 * complete a sign-in by password. Any other path sets nothing.
 */
export const signInMethodOf = (path: string, providerId?: string): string | null => {
  for (const prefix of ["/callback/", "/oauth2/callback/"]) {
    if (path.startsWith(prefix)) {
      if (providerId !== undefined && providerId !== "") return providerId;
      const segment = path.slice(prefix.length).split("/")[0];
      return segment && !segment.startsWith(":") ? segment : null;
    }
  }
  if (path === "/sign-in/email" || path === "/sign-up/email" || path === "/verify-email")
    return "email";
  if (path.startsWith("/two-factor/verify-")) return "email";
  return null;
};

/** The header a sign-up names the invitation it answers with, where sign-up is by invitation. */
export const signUpInvitationHeader = "peal-invitation";

/** The code a sign-up the server's mode refuses answers with. */
export const signUpByInvitationCode = "SIGN_UP_BY_INVITATION";

const fifteenMinutes = 15 * 60;
const oneHour = 60 * 60;
const oneDay = 24 * oneHour;
const thirtyDays = 30 * oneDay;

/** What sign-in asks of the rest of the server, as promises: Better Auth awaits them. */
export interface AuthHooks {
  /** Hands a message to the email service and returns at once, whatever becomes of it. */
  readonly mail: (message: AuthMessage) => void;
  /** Whether a pending invitation with this id went to this address. */
  readonly invited: (email: string, invitationId: string) => Promise<boolean>;
  /** Whether someone is a member of a workspace now: the OAuth workspace picker's check. */
  readonly isMember: (userId: string, workspaceId: string) => Promise<boolean>;
  /** An account was just made: told and never awaited, so nothing that follows can fail a sign-up. */
  readonly created: (userId: string) => void;
}

/**
 * Better Auth's routes Peal does not serve (`disabledPaths`), each answered
 * 404. Its functions still run when the server calls them itself.
 *
 * - The admin plugin's routes: staff act through Peal's staff routes, which
 *   record each action (`StaffAccounts.ts`), stopping acting as someone
 *   included.
 * - A provider reaches an account only through an address both sides
 *   confirmed, never a link the person asks for, and Peal keeps none of a
 *   provider's tokens to hand out or renew.
 * - Opening an email's link never confirms an address: the web app's page
 *   posts the token to `/confirm-email`, which the server answers.
 * - OAuth clients are registered by the server (the command line's) or by
 *   MCP clients themselves, never by a signed-in person; the device grant's
 *   own token route is left for the OAuth provider's, and the JWT plugin's
 *   session tokens would be signed with the keys that sign access tokens.
 */
export const disabledPaths = [
  "/admin/ban-user",
  "/admin/create-user",
  "/admin/get-user",
  "/admin/has-permission",
  "/admin/impersonate-user",
  "/admin/list-user-sessions",
  "/admin/list-users",
  "/admin/remove-user",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/set-role",
  "/admin/set-user-password",
  "/admin/stop-impersonating",
  "/admin/unban-user",
  "/admin/update-user",
  "/account-info",
  "/get-access-token",
  "/link-social",
  "/refresh-token",
  "/unlink-account",
  "/verify-email",
  "/device/token",
  "/oauth2/create-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/update-client",
  "/oauth2/delete-client",
  "/oauth2/client/rotate-secret",
  "/admin/oauth2/create-client",
  "/admin/oauth2/update-client",
  "/token",
];

export interface LocalizedUser {
  readonly locale?: string | null | undefined;
}

/** The language a user's emails are in: theirs, else English. */
export const localeOf = (user: User | LocalizedUser): Locale =>
  "locale" in user && user.locale === "fr" ? "fr" : "en";

/** The web app's page a link in an email opens, with its token. */
const pageLink = (publicUrl: string, locale: Locale, page: string, token: string) =>
  `${publicUrl}${locale === "en" ? "" : `/${locale}`}${page}?token=${encodeURIComponent(token)}`;

interface WorkspaceSession {
  readonly id: string;
  readonly activeWorkspaceId?: unknown;
}

/** The workspace the person picked for an MCP client, in their session. */
const pickedWorkspace = (session: WorkspaceSession): string | undefined =>
  Predicate.isString(session.activeWorkspaceId) && session.activeWorkspaceId !== ""
    ? session.activeWorkspaceId
    : undefined;

const decodeEmail = Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String }));

const decodeRefreshGrantToken = Schema.decodeUnknownOption(
  Schema.Struct({
    grant_type: Schema.Literal("refresh_token"),
    refresh_token: Schema.String,
  }),
);

const decodeReturnedRefreshToken = Schema.decodeUnknownOption(
  Schema.Struct({ refresh_token: Schema.String }),
);

const hashOAuthToken = async (token: string): Promise<string> => {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Encoding.encode(new Uint8Array(hash));
};

const grantWhereOf = (userId: string, clientId: string, referenceId: string | null) => [
  { field: "userId", value: userId },
  { field: "clientId", value: clientId },
  { field: "referenceId", value: referenceId },
];

const deleteGrantTokens = async (
  adapter: GenericEndpointContext["context"]["adapter"],
  userId: string,
  clientId: string,
  referenceId: string | null,
) => {
  const where = grantWhereOf(userId, clientId, referenceId);
  await adapter.transaction(async (trx) => {
    await trx.deleteMany({ model: "oauthAccessToken", where });
    await trx.deleteMany({ model: "oauthRefreshToken", where });
  });
};

interface OAuthConsentRow {
  readonly id?: string;
}

interface OAuthRefreshTokenRow {
  readonly clientId?: unknown;
  readonly userId?: unknown;
  readonly referenceId?: unknown;
}

const consentExists = async (
  adapter: GenericEndpointContext["context"]["adapter"],
  userId: string,
  clientId: string,
  referenceId: string | null,
): Promise<boolean> => {
  const consent = await adapter.findOne<OAuthConsentRow>({
    model: "oauthConsent",
    where: grantWhereOf(userId, clientId, referenceId),
  });
  return consent !== null;
};

const grantRevokedError = () =>
  new APIError("BAD_REQUEST", {
    error: "invalid_grant",
    error_description: "grant revoked",
  });

/**
 * Refuses a `refresh_token` grant whose application consent was revoked
 * (before rotation starts) and deletes any orphaned tokens left for that
 * grant. Trusted device-code grants (`peal-cli`) carry no consent row.
 */
const refuseRevokedRefreshToken = async (ctx: GenericEndpointContext): Promise<void> => {
  if (ctx.path !== "/oauth2/token") return;
  const presented = decodeRefreshGrantToken(ctx.body);
  if (Option.isNone(presented)) return;
  const row = await ctx.context.adapter.findOne<OAuthRefreshTokenRow>({
    model: "oauthRefreshToken",
    where: [{ field: "token", value: await hashOAuthToken(presented.value.refresh_token) }],
  });
  if (row === null) return;
  const clientId = Predicate.isString(row.clientId) ? row.clientId : "";
  const userId = Predicate.isString(row.userId) ? row.userId : "";
  const referenceId = Predicate.isString(row.referenceId) ? row.referenceId : null;
  if (clientId === "" || userId === "" || clientId === cliClientId) return;
  if (await consentExists(ctx.context.adapter, userId, clientId, referenceId)) return;
  await deleteGrantTokens(ctx.context.adapter, userId, clientId, referenceId);
  throw grantRevokedError();
};

/**
 * Closes the rotation-vs-revocation window: if an application consent was
 * revoked while `/oauth2/token` was rotating its refresh token, the newly
 * minted tokens are removed and the response is rejected with `invalid_grant`.
 */
const enforceConsentAfterRefresh = async (ctx: GenericEndpointContext): Promise<void> => {
  if (ctx.path !== "/oauth2/token") return;
  if (Option.isNone(decodeRefreshGrantToken(ctx.body))) return;
  const returned = "returned" in ctx.context ? ctx.context.returned : undefined;
  const minted = returned instanceof Error ? Option.none() : decodeReturnedRefreshToken(returned);
  if (Option.isNone(minted)) return;
  const row = await ctx.context.adapter.findOne<OAuthRefreshTokenRow>({
    model: "oauthRefreshToken",
    where: [{ field: "token", value: await hashOAuthToken(minted.value.refresh_token) }],
  });
  if (row === null) throw grantRevokedError();
  const clientId = Predicate.isString(row.clientId) ? row.clientId : "";
  const userId = Predicate.isString(row.userId) ? row.userId : "";
  const referenceId = Predicate.isString(row.referenceId) ? row.referenceId : null;
  if (clientId === "" || userId === "" || clientId === cliClientId) return;
  if (await consentExists(ctx.context.adapter, userId, clientId, referenceId)) return;
  await deleteGrantTokens(ctx.context.adapter, userId, clientId, referenceId);
  throw grantRevokedError();
};

/**
 * Refuses a password sign-up the server's mode does not admit, with 403
 * `SIGN_UP_BY_INVITATION`: the same answer for every refusal, whatever the
 * address, its account or its invitation.
 */
const refuseUnadmittedSignUps = async (
  ctx: GenericEndpointContext,
  settings: AuthSettings,
  hooks: AuthHooks,
) => {
  if (ctx.path !== "/sign-up/email") return;
  const body = decodeEmail(ctx.body);
  if (Option.isNone(body)) return;
  const invitationId = ctx.headers?.get(signUpInvitationHeader) ?? undefined;
  if (await admitsSignUp(ctx, settings.signUp, hooks, body.value.email, invitationId)) return;
  throw APIError.from("FORBIDDEN", {
    code: signUpByInvitationCode,
    message:
      "Accounts on this server are made by invitation: open the link of the invitation, and sign up with the address it went to.",
  });
};

const IdTokenClaims = Schema.Struct({
  sub: Schema.String,
  email: Schema.optional(Schema.Unknown),
  email_verified: Schema.optional(Schema.Unknown),
  name: Schema.optional(Schema.Unknown),
  hd: Schema.optional(Schema.Unknown),
});
const decodeIdTokenClaims = Schema.decodeUnknownOption(Schema.fromJsonString(IdTokenClaims));

/**
 * The provider's profile is the verified ID token's claims and nothing else:
 * Better Auth calls this once it has checked the token against the
 * provider's discovery. An answer without an ID token signs nobody in.
 */
const profileFromIdToken: NonNullable<GenericOAuthConfig["getUserInfo"]> = async ({ idToken }) => {
  await Promise.resolve();
  if (idToken === undefined) return null;
  const [, payload] = idToken.split(".");
  if (payload === undefined) return null;
  const decoded = decodeIdTokenClaims(Buffer.from(payload, "base64url").toString("utf8"));
  if (Option.isNone(decoded)) return null;
  const claims = decoded.value;
  return {
    id: claims.sub,
    sub: claims.sub,
    email: Predicate.isString(claims.email) ? claims.email.trim() : undefined,
    emailVerified: claims.email_verified === true || claims.email_verified === "true",
    name: Predicate.isString(claims.name) ? claims.name.slice(0, 100) : undefined,
    hd: Predicate.isString(claims.hd) ? claims.hd : undefined,
  };
};

/**
 * What every provider shares: an account is made only where the page asks
 * for one, signing out of Peal leaves the provider's session alone, and the
 * provider never overwrites an account's name or address.
 */
const common = (client: ProviderClient) =>
  ({
    clientId: client.clientId,
    clientSecret: Redacted.value(client.clientSecret),
    discoveryUrl: client.discoveryUrl,
    disableImplicitSignUp: true,
    disableProviderLogout: true,
    getUserInfo: profileFromIdToken,
    mapProfileToUser: (profile) => ({
      image: undefined,
      name: profile.name ?? profile.email?.split("@")[0] ?? "",
    }),
    overrideUserInfo: false,
    pkce: true,
    requireIdTokenVerification: true,
  }) satisfies Partial<GenericOAuthConfig>;

/** Google, as the OpenID provider it is. No offline access: Peal keeps none of its tokens. */
const googleProvider = (client: ProviderClient): GenericOAuthConfig => ({
  ...common(client),
  providerId: "google",
  name: "Google",
  prompt: "select_account",
  scopes: ["openid", "email", "profile"],
});

/**
 * The OpenID Connect provider a self-hoster set. Its identities are kept
 * under `<issuer>|<sub>`: a subject is unique at its issuer only, so a
 * server that moves to another provider never signs its subjects in to the
 * accounts the old one's joined.
 */
const oidcProvider = (client: OidcClient): GenericOAuthConfig => ({
  ...common(client),
  providerId: "oidc",
  name: client.name,
  scopes: [...client.scopes],
  accountSubject: ({ profile }) =>
    `${client.issuer.replace(/\/+$/u, "")}|${String(profile.sub ?? profile.id)}`,
});

/** The sign-in providers the server has set; none without settings. */
export const providersOf = (
  settings: Pick<AuthSettings, "google" | "oidc">,
): ReadonlyArray<GenericOAuthConfig> => [
  ...Option.match(settings.google, {
    onNone: () => [],
    onSome: (client) => [googleProvider(client)],
  }),
  ...Option.match(settings.oidc, { onNone: () => [], onSome: (client) => [oidcProvider(client)] }),
];

/**
 * The OAuth authorization server, for the HTTP API and the MCP endpoint.
 * Access tokens are JWTs signed by the JWT plugin's keys, which resource
 * checks verify locally, so they last fifteen minutes; refresh tokens renew
 * them, once each. A token issued after the person picked a workspace is
 * bound to it (the `workspace_id` claim); the command line's to none.
 */
const oauthServer = (settings: AuthSettings, hooks: AuthHooks) =>
  oauthProvider({
    loginPage: oauthPages.signIn,
    consentPage: oauthPages.consent,
    scopes: oauthScopes,
    accessTokenExpiresIn: fifteenMinutes,
    // A refresh token sent again within 30 seconds gets the answer it got
    // the first time (two commands renewing one saved sign-in); later, it
    // reads as stolen, and its user's and client's refresh tokens go.
    refreshTokenReuseInterval: 30,
    // No client credentials grant: scripts use API keys.
    grantTypes: ["authorization_code", "refresh_token", DEVICE_CODE_GRANT_TYPE],
    resources: [apiResourceOf(settings.publicUrl), ...mcpResourcesOf(settings.publicUrl)],
    resourceSeedMode: "merge",
    cachedTrustedClients: new Set([cliClientId]),
    customAccessTokenClaims: ({ referenceId }) =>
      Predicate.isString(referenceId) && referenceId !== ""
        ? { [workspaceClaim]: referenceId }
        : {},
    // The workspace picker: an authorization asks which workspace the
    // client may use, and the consent is kept per workspace. The command
    // line's device grant never comes here.
    postLogin: {
      page: oauthPages.workspace,
      consentReferenceId: ({ session }) => {
        const picked = pickedWorkspace(session);
        if (picked === undefined) {
          throw APIError.from("BAD_REQUEST", {
            code: "WORKSPACE_REQUIRED",
            message: "Pick the workspace the client may use.",
          });
        }
        return picked;
      },
      shouldRedirect: async ({ isContinuation, session, user }) => {
        const picked = pickedWorkspace(session);
        return !isContinuation || picked === undefined || !(await hooks.isMember(user.id, picked));
      },
    },
    ...(settings.dynamicClientRegistration
      ? {
          allowDynamicClientRegistration: true,
          allowUnauthenticatedClientRegistration: true,
          clientRegistrationDefaultScopes: registrationDefaultScopes,
          clientRegistrationAllowedScopes: registrationAllowedScopes,
          clientRegistrationDefaultApplicationType: "infer" as const,
          // A client that registers itself reaches the MCP endpoint, never the HTTP API.
          clientRegistrationDefaultResources: [...mcpResourcesOf(settings.publicUrl)],
        }
      : {}),
  });

/**
 * Better Auth's options, but the database, the secondary storage and the
 * secret, which Alchemy's layers supply. Every plugin that shapes tables is
 * always on, whatever the settings, so every deployment has the same tables
 * (`AuthSchema.ts`, generated from these options).
 *
 * - Email and password, 12 characters at least, the address confirmed
 *   before the first sign-in unless `AUTH_REQUIRE_EMAIL_VERIFICATION=false`;
 *   a reset ends every session.
 * - `admin`: staff, bans, staff acting as someone for an hour.
 * - `twoFactor`: an authenticator app's codes and recovery codes.
 * - `jwt`: signs OAuth access tokens; publishes its keys at `/api/auth/jwks`.
 * - The OAuth provider with the device grant (RFC 8628) the command line
 *   signs in with, and self-registration for MCP clients where allowed.
 * - Google and one OpenID Connect provider, each when set; Turnstile on
 *   sign-up, sign-in and password resets when its key is set.
 * - Sessions last 30 days, renewed daily, always validated against storage (no cookie cache).
 * - The routes' rate limits count in the secondary storage, by the
 *   client's address as `AUTH_IP_HEADERS` names it.
 */
export const authOptions = (settings: AuthSettings, hooks: AuthHooks) => {
  const providers = providersOf(settings);
  return {
    appName: "Peal",
    basePath: authBasePath,
    baseURL: settings.publicUrl,
    trustedOrigins: [...trustedOriginsOf(settings)],
    disabledPaths,
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix,
      // Better Auth leaves out its check of the addresses a request asks to
      // be sent back to when NODE_ENV is test: written here, tests run it
      // as production does.
      disableOriginCheck: false,
      database: { generateId: "uuid" },
      ipAddress: {
        ipAddressHeaders: [...settings.ipAddressHeaders],
        trustedProxies: [...settings.trustedProxies],
      },
    },
    account: {
      // A provider reaches an account only through an address both sides
      // confirmed; no provider is trusted without it, and a link copies
      // nothing onto the account.
      accountLinking: {
        enabled: true,
        allowDifferentEmails: false,
        trustedProviders: [],
        updateUserInfoOnLink: false,
      },
      encryptOAuthTokens: true,
      updateAccountOnSignIn: false,
    },
    databaseHooks: {
      // A new account starts its welcome (the notifications model's), told and not awaited.
      user: {
        create: {
          after: async (user) => {
            hooks.created(user.id);
            await Promise.resolve();
          },
        },
      },
      account: {
        // Peal keeps none of a provider's tokens: only who the person is there.
        create: { before: async (account) => ({ data: withoutProviderTokens(account) }) },
        update: { before: async (account) => ({ data: withoutProviderTokens(account) }) },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      requireEmailVerification: settings.requireEmailVerification,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const locale = localeOf(user);
        hooks.mail({
          _tag: "ResetPassword",
          to: user.email,
          locale,
          url: pageLink(settings.publicUrl, locale, "/reset-password", token),
        });
        await Promise.resolve();
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, token }) => {
        const locale = localeOf(user);
        hooks.mail({
          _tag: "ConfirmEmail",
          to: user.email,
          locale,
          url: pageLink(settings.publicUrl, locale, "/confirm-email", token),
        });
        await Promise.resolve();
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        await refuseImpersonated(ctx);
        await refuseUnadmittedSignUps(ctx, settings, hooks);
        await refuseRevokedRefreshToken(ctx);
      }),
      after: createAuthMiddleware(async (ctx) => {
        await enforceConsentAfterRefresh(ctx);
      }),
    },
    // A provider's callback that fails before its state is read sends the
    // browser back to Peal's sign-in page, never Better Auth's own.
    onAPIError: { errorURL: `${settings.publicUrl}${oauthPages.signIn}` },
    session: {
      expiresIn: thirtyDays,
      updateAge: oneDay,
      cookieCache: { enabled: false },
      // Sessions are read from the secondary storage; the table keeps a copy
      // for the staff's and the person's lists of sessions.
      storeSessionInDatabase: true,
      additionalFields: {
        // The workspace the person picked for an MCP client: set by Peal's
        // own route, never through Better Auth's.
        activeWorkspaceId: { type: "string", required: false, input: false },
      },
    },
    user: {
      additionalFields: {
        locale: { type: ["en", "fr"], required: false, defaultValue: "en", input: true },
        // The person's choice about the web app's measurement, and when they
        // made it, on the server's clock: only `PUT /api/me/measurement`
        // writes them (src/Auth/Me.ts), and only `GET /api/me` reads them.
        measurement: {
          type: ["granted", "refused"],
          required: false,
          input: false,
          returned: false,
        },
        measurementAt: { type: "date", required: false, input: false, returned: false },
      },
      validateUserInfo: admitProviderUser(settings.signUp, hooks),
    },
    rateLimit: {
      enabled: settings.rateLimit,
      storage: "secondary-storage",
      window: 60,
      max: 100,
    },
    plugins: [
      admin({ adminRoles: ["admin"], impersonationSessionDuration: oneHour }),
      // Before the OAuth server: on a sign-in during an authorization, its
      // after hook deletes the session the password made before the OAuth
      // server resumes the authorization with it.
      twoFactor({ issuer: "Peal" }),
      jwt({ disableSettingJwtHeader: true, jwt: { issuer: issuerOf(settings.publicUrl) } }),
      // The way this browser last signed in, set beside the session cookie.
      lastLoginMethod({
        cookieName: lastSignInCookie,
        customResolveMethod: (ctx) => {
          const id = ctx.params?.["id"];
          return signInMethodOf(ctx.path ?? "", Predicate.isString(id) ? id : undefined);
        },
      }),
      ...(providers.length === 0 ? [] : [genericOAuth({ config: [...providers] })]),
      oauthServer(settings, hooks),
      // The command line's sign-in: it shows a code, which the person enters
      // on the web app's /device page.
      oauthDeviceAuthorization({
        expiresIn: "10m",
        interval: "5s",
        verificationUri: oauthPages.device,
      }),
      ...Option.match(settings.captcha, {
        onNone: () => [],
        onSome: (keys) => [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: Redacted.value(keys.secretKey),
            endpoints: ["/sign-up/email", "/sign-in/email", "/request-password-reset"],
            ...Option.match(keys.verifyUrl, {
              onNone: () => ({}),
              onSome: (url) => ({ siteVerifyURLOverride: url }),
            }),
          }),
        ],
      }),
    ],
  } satisfies BetterAuthOptions;
};

/** The provider token columns of `auth.account`, emptied: Peal needs none once the person is signed in. */
const withoutProviderTokens = <A extends Record<string, unknown>>(account: A): A =>
  account["providerId"] === "credential"
    ? account
    : {
        ...account,
        accessToken: null,
        accessTokenExpiresAt: null,
        idToken: null,
        refreshToken: null,
        refreshTokenExpiresAt: null,
        scope: null,
      };
