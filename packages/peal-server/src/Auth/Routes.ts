import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { RuntimeContext } from "alchemy";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as ServerRequest from "effect/http/HttpServerRequest";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentMcpCaller, type McpCaller } from "peal-mcp/PealMcp";
import { InviteeAddresses } from "../Access/InviteeAddresses.ts";
import { McpResourcePath } from "../McpAddress.ts";
import { atSurface } from "../Public/Domain.ts";
import { Auth, authBasePath } from "./Auth.ts";
import { Authenticator, holdsStaffRole, presentedBy } from "./Authenticator.ts";
import { providersOf } from "./AuthOptions.ts";
import { trustedOriginsOf } from "./AuthSettings.ts";
import { Impersonated } from "./Impersonated.ts";
import { impersonationRefused } from "./Impersonation.ts";
import { issueKey } from "./IssueKey.ts";
import { ApiKeySecrets } from "./KeySecrets.ts";
import {
  apiResourceOf,
  isMcpPath,
  issuerOf,
  mcpPaths,
  mcpResourceOf,
  mcpSupportedScopes,
  workspaceScopes,
} from "./OAuth.ts";

const answer = <T>(status: number, body: T) => HttpServerResponse.jsonUnsafe(body, { status });

const inAuth = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** Better Auth's own handler for a web request, as it answers it (status, redirects, `Set-Cookie`). */
const handled = (handler: (request: Request) => Promise<Response>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const web = yield* Effect.orDie(ServerRequest.toWeb(request));
    const response = yield* Effect.promise(() => handler(web));

    return HttpServerResponse.fromWeb(response);
  });

const TokenBody = Schema.Struct({ token: Schema.NonEmptyString });

/**
 * `POST /api/auth/confirm-email` `{ token }`: confirms an address and signs
 * its person in. The web app's page posts the token from the email's link:
 * Better Auth's own `GET /verify-email`, which a mail scanner opening the
 * link would trigger, is not served.
 */
const confirmEmail = Effect.gen(function* () {
  const auth = yield* Auth;
  const request = yield* HttpServerRequest;
  const body = yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(TokenBody)),
    Effect.option,
  );
  if (Option.isNone(body))
    return answer(400, { code: "INVALID_TOKEN", message: "Send { token }." });
  const instance = yield* inAuth(auth.auth);
  const web = yield* Effect.orDie(ServerRequest.toWeb(request));
  const response = yield* Effect.promise(() =>
    instance.api.verifyEmail({
      query: { token: body.value.token },
      headers: web.headers,
      asResponse: true,
    }),
  );

  return HttpServerResponse.fromWeb(response);
});

/**
 * Better Auth's routes under `/api/auth`: sign-up, sign-in, sign-out,
 * sessions, two-step verification, the providers' callbacks, the OAuth
 * provider and the device grant, answered as Better Auth answers them. The
 * paths it does not serve (`disabledPaths`) answer 404.
 */
const authRoute = Effect.gen(function* () {
  const auth = yield* Auth;
  const request = yield* HttpServerRequest;
  const path = request.url.split("?")[0];
  if (request.method === "POST" && path === `${authBasePath}/confirm-email`)
    return yield* confirmEmail;
  return yield* inAuth(auth.fetch);
});

/** RFC 9728 metadata for one of Peal's resources: who issues its tokens, and the scopes they carry. */
const resourceMetadata = (resource: (publicUrl: string) => string, scopes: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const auth = yield* Auth;

    const { publicUrl } = auth.settings;
    return HttpServerResponse.jsonUnsafe(
      {
        resource: resource(publicUrl),
        authorization_servers: [issuerOf(publicUrl)],
        bearer_methods_supported: ["header"],
        scopes_supported: scopes,
      },
      {
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "public, max-age=3600",
        },
      },
    );
  });

/** The authorization server's own discovery documents, at the origin's root as RFC 8414 places them. */
const serverMetadata = (of: "oauth" | "openid") =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* inAuth(auth.auth);
    const response = yield* handled(
      of === "oauth"
        ? oauthProviderAuthServerMetadata(instance)
        : oauthProviderOpenIdConfigMetadata(instance),
    );

    return HttpServerResponse.setHeader(response, "access-control-allow-origin", "*");
  });

/** OpenAI ChatGPT Apps domain verification challenge token, served as plain text when configured. */
const openaiAppsChallenge = Effect.gen(function* () {
  const auth = yield* Auth;

  return Option.match(auth.settings.openaiAppsChallenge, {
    onNone: () => HttpServerResponse.empty({ status: 404 }),
    onSome: (token) =>
      HttpServerResponse.text(token, {
        status: 200,
        headers: {
          "cache-control": "no-store",
          "content-type": "text/plain; charset=utf-8",
        },
      }),
  });
});

/**
 * The person a browser's session is, for Peal's own routes that change
 * something: a trusted origin, a session read fresh, and never staff
 * acting as them (`Impersonated`), whose joining a workspace or binding an
 * application to one would outlive the impersonation.
 */
const personOf = Effect.gen(function* () {
  const auth = yield* Auth;
  const request = yield* HttpServerRequest;
  const origin = request.headers["origin"];
  if (origin === undefined || !trustedOriginsOf(auth.settings).includes(origin))
    return Option.none();
  const session = yield* inAuth(
    auth.api.getSession({
      headers: new globalThis.Headers(Object.entries(request.headers)),
      query: { disableCookieCache: true },
    }),
  ).pipe(Effect.orElseSucceed(() => null));
  if (
    session !== null &&
    Predicate.isString(session.session.impersonatedBy) &&
    session.session.impersonatedBy !== ""
  ) {
    return yield* Impersonated.make();
  }

  return Option.fromNullOr(session);
});

/** The answer to staff acting as someone on a route that would outlive it, as Better Auth's own routes give it. */
const refusedToStaff = () => Effect.succeed(answer(403, impersonationRefused));

/**
 * `POST /api/invitations/{id}/accept`: the person signed in joins the
 * workspace the invitation is to, when it went to the address their account
 * confirmed. Any other case reads as not found, whatever the reason.
 */
const acceptInvitation = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const person = yield* personOf;
  if (Option.isNone(person)) return answer(401, { _tag: "Unauthorized" });
  const { user } = person.value;
  const notFound = answer(404, { _tag: "InvitationNotFound" });
  const id = Schema.decodeUnknownOption(InvitationId)(params["id"]);
  if (Option.isNone(id) || !user.emailVerified) return notFound;
  const access = yield* AccessInternalApi.Client;
  const invitation = yield* access.Invitations.get(id.value).pipe(Effect.orDie);
  if (invitation?._tag !== "Pending") return notFound;
  // The model compares the confirmed address's keyed digest, never the address.
  const addressDigest = yield* (yield* InviteeAddresses).digestOf(user.email);
  return yield* access
    .AcceptInvitation(
      {
        workspaceId: invitation.workspaceId,
        invitationId: id.value,
        userId: UserId.make(user.id),
        addressDigest,
      },
      { consistency: "strong" },
    )
    .pipe(
      Effect.map(() => answer(200, { workspaceId: invitation.workspaceId })),
      Effect.catchTags({
        InvitationNotFound: () => Effect.succeed(notFound),
        AlreadyMember: (e) => Effect.succeed(answer(409, e)),
        NoRoom: (e) => Effect.succeed(answer(403, e)),
      }),
      Effect.orDie,
    );
}).pipe(Effect.catchTag("Impersonated", refusedToStaff));

/** The person a browser's session is, for a read: a `GET` carries no `Origin`, and changes nothing. */
const readerOf = Effect.gen(function* () {
  const auth = yield* Auth;
  const request = yield* HttpServerRequest;
  const session = yield* inAuth(
    auth.api.getSession({
      headers: new globalThis.Headers(Object.entries(request.headers)),
      query: { disableCookieCache: true },
    }),
  ).pipe(Effect.orElseSucceed(() => null));
  if (session === null) return Option.none();
  const instance = yield* inAuth(auth.auth);
  const context = yield* Effect.promise(() => instance.$context);
  interface UserActivityRow {
    readonly banned?: unknown;
    readonly banExpires?: unknown;
    readonly role?: unknown;
  }
  const nowUtc = yield* DateTime.now;
  const now = DateTime.toDateUtc(nowUtc);
  const active = (row: UserActivityRow | null) =>
    row !== null &&
    !(
      row.banned === true &&
      (row.banExpires === null ||
        row.banExpires === undefined ||
        (row.banExpires instanceof Date && row.banExpires > now))
    );
  const userRow = yield* Effect.promise(() =>
    context.internalAdapter.findUserById(session.user.id),
  );
  if (!active(userRow as UserActivityRow | null)) return Option.none();
  const impersonatedBy = session.session.impersonatedBy;
  if (Predicate.isString(impersonatedBy) && impersonatedBy !== "") {
    const staffRow = (yield* Effect.promise(() =>
      context.internalAdapter.findUserById(impersonatedBy),
    )) as UserActivityRow | null;
    const staffRole = staffRow?.role;
    if (!active(staffRow) || !holdsStaffRole(Predicate.isString(staffRole) ? staffRole : null)) {
      return Option.none();
    }
  }

  return Option.some(session);
});

/**
 * `GET /api/invitations`: the invitations waiting for the person signed in,
 * those sent to the address their account confirmed, still pending and not
 * expired: each with its workspace (id, and its name as it was when the
 * invitation went), the role it gives and until when. An address not
 * confirmed has none waiting. 401 without a session.
 */
const waitingInvitations = Effect.gen(function* () {
  const person = yield* readerOf;
  if (Option.isNone(person)) return answer(401, { _tag: "Unauthorized" });
  const { user } = person.value;
  if (!user.emailVerified) return answer(200, { items: [] });
  const access = yield* AccessInternalApi.Client;
  // Found by the keyed digest of the confirmed address, never the address.
  const address = yield* (yield* InviteeAddresses).digestOf(user.email);
  const sent = yield* access.InvitationsFor.get(address).pipe(Effect.orDie);
  const now = yield* DateTime.now;
  const items = yield* Effect.forEach(
    sent?.invitations ?? [],
    ({ invitationId, workspaceName }) =>
      access.Invitations.get(invitationId).pipe(
        Effect.orDie,
        Effect.map((invitation) =>
          invitation?._tag === "Pending" &&
          invitation.addressDigest === address &&
          DateTime.isGreaterThan(invitation.expiresAt, now)
            ? [
                {
                  invitationId,
                  workspaceId: invitation.workspaceId,
                  workspaceName,
                  role: invitation.role,
                  expiresAt: DateTime.formatIso(invitation.expiresAt),
                },
              ]
            : [],
        ),
      ),
    { concurrency: 8 },
  );

  return answer(200, { items: items.flat() });
});

/**
 * `GET /api/sign-in-settings`, for anyone: who may sign up (`open`, or
 * `invitation`; `open` on a server by invitation that has no account yet,
 * whose first account may sign up), the providers people may sign in with
 * besides their password (id and the name their button shows), and the
 * captcha's site key when the captcha is on (`TURNSTILE_SITE_KEY` beside
 * `TURNSTILE_SECRET_KEY`), else null.
 */
const signInSettings = Effect.gen(function* () {
  const auth = yield* Auth;
  const { settings } = auth;
  const siteKey = yield* Config.option(Config.NonEmptyString("TURNSTILE_SITE_KEY")).pipe(
    Effect.orDie,
  );
  const instance = yield* inAuth(auth.auth);
  const context = yield* Effect.promise(() => instance.$context);
  const accounts =
    settings.signUp === "open"
      ? 1
      : yield* Effect.promise(() => context.internalAdapter.countTotalUsers());

  return HttpServerResponse.jsonUnsafe(
    {
      signUp: settings.signUp === "invitation" && accounts > 0 ? "invitation" : "open",
      signInProviders: providersOf(settings).map(({ providerId, name }) => ({
        id: providerId,
        name: name ?? providerId,
      })),
      turnstileSiteKey: Option.isSome(settings.captcha) ? Option.getOrNull(siteKey) : null,
    },
    { headers: { "cache-control": "no-store" } },
  );
});

const PickBody = Schema.Struct({ workspaceId: Schema.NonEmptyString });

/**
 * `POST /api/oauth/workspace` `{ workspaceId }`: the OAuth workspace
 * picker's choice, kept in the person's session, so the authorization that
 * follows binds the application's tokens to that workspace. Only a
 * workspace they are a member of.
 */
const pickWorkspace = Effect.gen(function* () {
  const auth = yield* Auth;
  const request = yield* HttpServerRequest;
  const person = yield* personOf;
  if (Option.isNone(person)) return answer(401, { _tag: "Unauthorized" });
  const body = yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(PickBody)),
    Effect.option,
  );
  if (Option.isNone(body))
    return answer(400, { code: "BAD_REQUEST", message: "Send { workspaceId }." });
  const access = yield* AccessInternalApi.Client;
  const standing = yield* access.Standing.get(WorkspaceId.make(body.value.workspaceId)).pipe(
    Effect.orDie,
  );
  if (standing?.members[person.value.user.id] === undefined)
    return answer(404, { _tag: "WorkspaceNotFound" });
  const instance = yield* inAuth(auth.auth);
  const context = yield* Effect.promise(() => instance.$context);
  yield* Effect.promise(() =>
    context.internalAdapter.updateSession(person.value.session.token, {
      activeWorkspaceId: body.value.workspaceId,
    }),
  );

  return answer(200, { workspaceId: body.value.workspaceId });
}).pipe(Effect.catchTag("Impersonated", refusedToStaff));

const mcpCorsHeaders = (origin: string) => ({
  "access-control-allow-headers":
    "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, x-peal-mcp-provider",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-origin": origin,
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version, www-authenticate",
  vary: "Origin",
});

const mcpChallengeScope = mcpSupportedScopes.join(" ");

const mcpUnauthorizedResponse = (
  metadataUrl: string,
  invalidToken: boolean,
  cors: Record<string, string> | undefined,
) =>
  HttpServerResponse.jsonUnsafe(
    {
      error: invalidToken ? "invalid_token" : "unauthorized",
      error_description: invalidToken
        ? "Bearer token is invalid or expired."
        : "Bearer token required.",
    },
    {
      status: 401,
      headers: {
        "cache-control": "no-store",
        "www-authenticate": invalidToken
          ? `Bearer error="invalid_token", resource_metadata="${metadataUrl}", scope="${mcpChallengeScope}"`
          : `Bearer resource_metadata="${metadataUrl}", scope="${mcpChallengeScope}"`,
        ...cors,
      },
    },
  );

/**
 * Guards the MCP endpoint on two layers in strict order:
 * 1. Refuses any request carrying an `Origin` outside `MCP_ALLOWED_ORIGINS` (403, before reading
 *    credentials), while handling CORS preflight for explicitly allowed origins.
 * 2. Requires a valid Bearer credential (OAuth 2.1 access token or workspace API key — never a
 *    browser session cookie), returning HTTP 401 with an RFC 9728 `WWW-Authenticate` header on
 *    missing/invalid credentials while preserving 403 (`SecondStepRequired`) and 404
 *    (`WorkspaceNotFound`) so compliant clients do not loop OAuth.
 */
export const McpOriginGuard = HttpRouter.middleware(
  Effect.gen(function* () {
    const auth = yield* Auth;
    const authenticator = yield* Authenticator;
    const allowedOrigins = new Set(auth.settings.mcpAllowedOrigins);
    const { publicUrl } = auth.settings;

    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const path = request.url.split("?")[0] ?? "";
        if (!isMcpPath(path)) return yield* httpEffect;

        const origin = request.headers["origin"];
        if (origin !== undefined && !allowedOrigins.has(origin)) {
          return HttpServerResponse.jsonUnsafe(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32000, message: "Requests from a browser page are refused." },
            },
            { status: 403 },
          );
        }

        const cors = origin === undefined ? undefined : mcpCorsHeaders(origin);
        if (request.method === "OPTIONS" && cors !== undefined) {
          return HttpServerResponse.empty({ status: 204, headers: cors });
        }

        const rewrittenPath = yield* McpResourcePath;
        const resourcePath = path.startsWith("/api/mcp") ? "/api/mcp" : rewrittenPath;
        const metadataUrl = `${publicUrl}/.well-known/oauth-protected-resource${resourcePath}`;

        const presented = presentedBy(request.headers);
        if (presented._tag !== "Bearer") {
          return mcpUnauthorizedResponse(metadataUrl, false, cors);
        }

        const outcome = yield* Effect.result(
          authenticator.authenticate(Headers.set(request.headers, surfaceHeader, "mcp"), {
            write: false,
          }),
        );

        if (Result.isFailure(outcome)) {
          const failure = outcome.failure;
          if (failure._tag === "SecondStepRequired") {
            return HttpServerResponse.jsonUnsafe(
              {
                _tag: "SecondStepRequired",
                message: "Two-step verification is required for this workspace.",
              },
              { status: 403, headers: { "cache-control": "no-store", ...cors } },
            );
          }
          if (failure._tag === "WorkspaceNotFound") {
            return HttpServerResponse.jsonUnsafe(
              { _tag: "WorkspaceNotFound", message: "Workspace not found." },
              { status: 404, headers: { "cache-control": "no-store", ...cors } },
            );
          }
          return mcpUnauthorizedResponse(metadataUrl, true, cors);
        }

        const actor = outcome.success;
        if (actor._tag !== "Member") {
          return mcpUnauthorizedResponse(metadataUrl, true, cors);
        }

        const caller: McpCaller = {
          workspaceId: actor.workspaceId,
          credential: actor.via?._tag ?? "Session",
          permissions: actor.permissions,
        };
        const response = yield* Effect.provideService(
          httpEffect,
          CurrentMcpCaller,
          Option.some(caller),
        );

        return cors === undefined ? response : HttpServerResponse.setHeaders(response, cors);
      });
  }),
  { global: true },
);

const authRoutes = HttpRouter.addAll([
  HttpRouter.route("*", `${authBasePath}/*`, authRoute),
  // Root discovery fallbacks alongside RFC 8414 / RFC 9728 path-inserted routes for older MCP clients.
  HttpRouter.route("GET", "/.well-known/oauth-authorization-server", serverMetadata("oauth")),
  HttpRouter.route(
    "GET",
    `/.well-known/oauth-authorization-server${authBasePath}`,
    serverMetadata("oauth"),
  ),
  HttpRouter.route("GET", "/.well-known/openid-configuration", serverMetadata("openid")),
  HttpRouter.route(
    "GET",
    `/.well-known/openid-configuration${authBasePath}`,
    serverMetadata("openid"),
  ),
  HttpRouter.route(
    "GET",
    "/.well-known/oauth-protected-resource",
    resourceMetadata((publicUrl) => mcpResourceOf(publicUrl, "/api/mcp"), mcpSupportedScopes),
  ),
  HttpRouter.route(
    "GET",
    "/.well-known/oauth-protected-resource/api",
    resourceMetadata(apiResourceOf, workspaceScopes),
  ),
  ...mcpPaths.map((path) =>
    HttpRouter.route(
      "GET",
      `/.well-known/oauth-protected-resource${path}`,
      resourceMetadata((publicUrl) => mcpResourceOf(publicUrl, path), mcpSupportedScopes),
    ),
  ),
  HttpRouter.route("GET", "/.well-known/openai-apps-challenge", openaiAppsChallenge),
  HttpRouter.route("POST", "/api/invitations/:id/accept", acceptInvitation),
  HttpRouter.route("GET", "/api/invitations", waitingInvitations),
  HttpRouter.route("GET", "/api/sign-in-settings", signInSettings),
  HttpRouter.route("POST", "/api/oauth/workspace", pickWorkspace),
]);

/** Sign-in's routes, its discovery documents, Peal's own sign-in routes, and the MCP endpoint's guard. */
export const AuthRoutes = Layer.mergeAll(authRoutes, McpOriginGuard);

const KeyBody = Schema.Struct({
  name: Schema.NonEmptyString,
  permissions: Schema.Array(Schema.String),
  expiresAt: Schema.DateTimeUtcFromString.pipe(Schema.NullOr, Schema.optional),
});

/**
 * `POST /api/keys`: issue an API key in the workspace `Peal-Workspace`
 * names, for the caller (a session, or a key holding apiKey:create). The
 * model judges the caller (`CreateKey`), so the answer is its verdict:
 * 401 without a credential, 404 for a workspace the caller is not in,
 * 403 for a permission or a missing second step, 400 for an expiry.
 *
 * `GET /api/keys/:keyId/secret`: reveal an active, unrevoked workspace
 * API key's sealed secret to a signed-in member with `apiKey:read`
 * (never to staff impersonating a person, never to a bearer API key).
 */
export const KeyRoutes = HttpRouter.addAll([
  HttpRouter.route(
    "POST",
    "/api/keys",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const body = yield* request.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(KeyBody)),
        Effect.option,
      );
      const named = request.headers[workspaceHeader];
      if (Option.isNone(body) || named === undefined) {
        return answer(400, {
          _tag: "BadRequest",
          message: "Send { name, permissions, expiresAt? } and the Peal-Workspace header.",
        });
      }
      return yield* issueKey(
        {
          workspaceId: WorkspaceId.make(named),
          name: body.value.name,
          permissions: body.value.permissions,
          expiresAt: body.value.expiresAt ?? null,
        },
        atSurface("api", request.headers),
      ).pipe(
        Effect.map((issued) => answer(201, issued)),
        Effect.catchTags({
          Unauthorized: (e) => Effect.succeed(answer(401, e)),
          WorkspaceNotFound: (e) => Effect.succeed(answer(404, e)),
          SecondStepRequired: (e) => Effect.succeed(answer(403, e)),
          MissingPermission: (e) => Effect.succeed(answer(403, e)),
          PermissionNotGrantable: (e) => Effect.succeed(answer(403, e)),
          InvalidExpiry: (e) => Effect.succeed(answer(400, e)),
        }),
        Effect.orDie,
      );
    }),
  ),
  HttpRouter.route(
    "GET",
    "/api/keys/:keyId/secret",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const params = yield* HttpRouter.params;
      const person = yield* readerOf;
      if (Option.isNone(person)) {
        return answer(401, { _tag: "Unauthorized" });
      }
      if (
        Predicate.isString(person.value.session.impersonatedBy) &&
        person.value.session.impersonatedBy !== ""
      ) {
        return answer(403, impersonationRefused);
      }
      const named = request.headers[workspaceHeader];
      const keyId = Schema.decodeUnknownOption(KeyId)(params["keyId"]);
      if (named === undefined || Option.isNone(keyId)) {
        return answer(400, {
          _tag: "BadRequest",
          message: "Send a valid keyId and the Peal-Workspace header.",
        });
      }
      const workspaceId = WorkspaceId.make(named);
      const access = yield* AccessApi.Client;
      const secrets = yield* ApiKeySecrets;
      return yield* access.Keys.get(workspaceId, {
        headers: atSurface("api", request.headers),
      }).pipe(
        Effect.flatMap((state) =>
          Effect.gen(function* () {
            const listed = state?.keys[keyId.value];
            const now = yield* DateTime.now;
            const expired =
              listed?.expiresAt !== null &&
              listed?.expiresAt !== undefined &&
              !DateTime.isGreaterThan(listed.expiresAt, now);
            if (listed === undefined || listed.revokedAt !== null || expired) {
              if (listed !== undefined) {
                yield* secrets.remove(workspaceId, keyId.value);
              }
              return answer(404, { _tag: "KeyNotFound" });
            }
            const revealed = yield* secrets.reveal(workspaceId, keyId.value);
            if (Option.isNone(revealed)) {
              return answer(404, { _tag: "KeyNotFound" });
            }

            return HttpServerResponse.jsonUnsafe(
              { key: revealed.value },
              { status: 200, headers: { "cache-control": "no-store" } },
            );
          }),
        ),
        Effect.catchTags({
          Unauthorized: (e) => Effect.succeed(answer(401, e)),
          WorkspaceNotFound: (e) => Effect.succeed(answer(404, e)),
          SecondStepRequired: (e) => Effect.succeed(answer(403, e)),
          MissingPermission: (e) => Effect.succeed(answer(403, e)),
        }),
        Effect.orDie,
      );
    }),
  ),
]);
