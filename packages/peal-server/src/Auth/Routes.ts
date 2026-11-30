import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { RuntimeContext } from "alchemy";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as ServerRequest from "effect/http/HttpServerRequest";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { atSurface } from "../Public/Domain.ts";
import { Auth, authBasePath } from "./Auth.ts";
import { trustedOriginsOf } from "./AuthSettings.ts";
import { issueKey } from "./IssueKey.ts";
import { apiResourceOf, issuerOf, mcpPath, mcpResourceOf, workspaceScopes } from "./OAuth.ts";

const answer = (status: number, body: unknown) => HttpServerResponse.jsonUnsafe(body, { status });

const inAuth = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** Better Auth's own handler for a web request, as it answers it (status, redirects, `Set-Cookie`). */
const handled = (handler: (request: Request) => Promise<Response>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const web = yield* Effect.orDie(ServerRequest.toWeb(request));
    return HttpServerResponse.fromWeb(yield* Effect.promise(() => handler(web)));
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
  const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(TokenBody)), Effect.option);
  if (Option.isNone(body)) return answer(400, { code: "INVALID_TOKEN", message: "Send { token }." });
  const instance = yield* inAuth(auth.auth);
  const web = yield* Effect.orDie(ServerRequest.toWeb(request));
  const response = yield* Effect.promise(() =>
    instance.api.verifyEmail({ query: { token: body.value.token }, headers: web.headers, asResponse: true }),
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
  if (request.method === "POST" && path === `${authBasePath}/confirm-email`) return yield* confirmEmail;
  return yield* inAuth(auth.fetch);
});

/** RFC 9728 metadata for one of Peal's resources: who issues its tokens, and the scopes they carry. */
const resourceMetadata = (resource: (publicUrl: string) => string) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const { publicUrl } = auth.settings;
    return HttpServerResponse.jsonUnsafe(
      {
        resource: resource(publicUrl),
        authorization_servers: [issuerOf(publicUrl)],
        bearer_methods_supported: ["header"],
        scopes_supported: workspaceScopes,
      },
      { headers: { "cache-control": "public, max-age=3600" } },
    );
  });

/** The authorization server's own discovery documents, at the origin's root as RFC 8414 places them. */
const serverMetadata = (of: "oauth" | "openid") =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* inAuth(auth.auth);
    return yield* handled(of === "oauth" ? oauthProviderAuthServerMetadata(instance) : oauthProviderOpenIdConfigMetadata(instance));
  });

/** The person a browser's session is, for Peal's own routes: a trusted origin and a session read fresh. */
const personOf = Effect.gen(function* () {
  const auth = yield* Auth;
  const request = yield* HttpServerRequest;
  const origin = request.headers["origin"];
  if (origin === undefined || !trustedOriginsOf(auth.settings).includes(origin)) return Option.none();
  const session = yield* inAuth(
    auth.api.getSession({
      headers: new globalThis.Headers(Object.entries(request.headers)),
      query: { disableCookieCache: true },
    }),
  ).pipe(Effect.orElseSucceed(() => null));
  return Option.fromNullOr(session);
});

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
  return yield* access
    .AcceptInvitation(
      { workspaceId: invitation.workspaceId, invitationId: id.value, userId: UserId.make(user.id), email: user.email },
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
  const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(PickBody)), Effect.option);
  if (Option.isNone(body)) return answer(400, { code: "BAD_REQUEST", message: "Send { workspaceId }." });
  const access = yield* AccessInternalApi.Client;
  const standing = yield* access.Standing.get(WorkspaceId.make(body.value.workspaceId)).pipe(Effect.orDie);
  if (standing?.members[person.value.user.id] === undefined) return answer(404, { _tag: "WorkspaceNotFound" });
  const instance = yield* inAuth(auth.auth);
  const context = yield* Effect.promise(() => instance.$context);
  yield* Effect.promise(() =>
    context.internalAdapter.updateSession(person.value.session.token, { activeWorkspaceId: body.value.workspaceId }),
  );
  return answer(200, { workspaceId: body.value.workspaceId });
});

/**
 * The MCP endpoint refuses a request that carries an `Origin`, before its
 * credential is read: MCP clients are programs, and a web page that reaches
 * the endpoint from a browser, with whatever the browser holds, is refused
 * (403, as a JSON-RPC error).
 */
export const McpOriginGuard = HttpRouter.middleware(
  (httpEffect) =>
    Effect.flatMap(HttpServerRequest, (request) => {
      const path = request.url.split("?")[0] ?? "";
      const atMcp = path === mcpPath || path.startsWith(`${mcpPath}/`);
      return atMcp && request.headers["origin"] !== undefined
        ? Effect.succeed(
            HttpServerResponse.jsonUnsafe(
              { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Requests from a browser page are refused." } },
              { status: 403 },
            ),
          )
        : httpEffect;
    }),
  { global: true },
);

const authRoutes = HttpRouter.addAll([
  HttpRouter.route("*", `${authBasePath}/*`, authRoute),
  HttpRouter.route("GET", `/.well-known/oauth-authorization-server${authBasePath}`, serverMetadata("oauth")),
  HttpRouter.route("GET", `/.well-known/openid-configuration${authBasePath}`, serverMetadata("openid")),
  HttpRouter.route("GET", "/.well-known/oauth-protected-resource/api", resourceMetadata(apiResourceOf)),
  HttpRouter.route("GET", `/.well-known/oauth-protected-resource${mcpPath}`, resourceMetadata(mcpResourceOf)),
  HttpRouter.route("POST", "/api/invitations/:id/accept", acceptInvitation),
  HttpRouter.route("POST", "/api/oauth/workspace", pickWorkspace),
]);

/** Sign-in's routes, its discovery documents, Peal's own sign-in routes, and the MCP endpoint's guard. */
export const AuthRoutes = Layer.mergeAll(authRoutes, McpOriginGuard);

const KeyBody = Schema.Struct({
  name: Schema.NonEmptyString,
  permissions: Schema.Array(Schema.String),
  expiresAt: Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString)),
});

/**
 * `POST /api/keys`: issue an API key in the workspace `Peal-Workspace`
 * names, for the caller (a session, or a key holding apiKey:create). The
 * answer carries the key's secret, `key`, this once: only its digest is
 * kept. The model judges the caller (`CreateKey`), so the answer is its
 * verdict: 401 without a credential, 404 for a workspace the caller is not
 * in, 403 for a permission or a missing second step, 400 for an expiry.
 */
export const KeyRoutes = HttpRouter.add(
  "POST",
  "/api/keys",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(KeyBody)), Effect.option);
    const named = request.headers[workspaceHeader];
    if (Option.isNone(body) || named === undefined) {
      return answer(400, { _tag: "BadRequest", message: "Send { name, permissions, expiresAt? } and the Peal-Workspace header." });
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
);
