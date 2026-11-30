import { createHash, randomBytes } from "node:crypto";
import { ConnectLinkId } from "peal-domain-social-accounts/ConnectLink/ConnectLink.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Platform, SocialPlatform } from "peal-domain-social-accounts/Platform";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { atSurface } from "../../Public/Domain.ts";
import { PlatformAdapters } from "../Registry.ts";
import { ConnectFlow, type ConnectFailure, type Ended } from "./ConnectFlow.ts";
import { LinkClients } from "./LinkClients.ts";

// The routes a browser goes through to connect a social account. The
// platforms send the browser back to the web app's page
// `<PUBLIC_URL>/connect/<platform>/callback` (the address registered at
// each platform, unchanged), which posts what came back here. Every answer
// is JSON; a refusal names its kind and never a platform's words.

const Start = Schema.Struct({
  workspaceId: WorkspaceId,
  server: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 253))),
  socialAccountId: Schema.optionalKey(SocialAccountId),
});
const Callback = Schema.Struct({
  state: Schema.String.check(Schema.isBetweenLength(1, 256)),
  code: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
});
const Choose = Schema.Struct({
  selection: Schema.String.check(Schema.isBetweenLength(1, 256)),
  picked: Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 512))).check(Schema.isBetweenLength(1, 200)),
});
const SecretSignIn = Schema.Struct({
  workspaceId: WorkspaceId,
  identifier: Schema.String.check(Schema.isBetweenLength(1, 256)),
  secret: Schema.String.check(Schema.isBetweenLength(1, 512)),
  socialAccountId: Schema.optionalKey(SocialAccountId),
});
const LinkStart = Schema.Struct({
  platform: SocialPlatform,
  server: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 253))),
});

/** The status of each refusal: the platform's, the server's, the model's. */
const statusOf = (tag: string): number => {
  switch (tag) {
    case "Unauthorized":
      return 401;
    case "MissingPermission":
      return 403;
    case "NotConnectable":
    case "WorkspaceNotFound":
    case "AccountNotFound":
    case "LinkNotFound":
      return 404;
    case "AlreadyConnected":
    case "AccountIdTaken":
    case "ReconnectMismatch":
      return 409;
    case "Unavailable":
    case "RpcClientError":
    case "ConsistencyTimeout":
      return 503;
    case "InvalidConnectState":
    case "NotOffered":
    case "SchemaError":
    case "HttpServerError":
      return 400;
    default:
      return 422;
  }
};

/** A refusal as the browser reads it: its kind, and the reason the platform's refusals carry. */
const refused = (failure: { readonly _tag: string }) =>
  HttpServerResponse.json(
    { _tag: failure._tag, ...("reason" in failure && typeof failure.reason === "string" ? { reason: failure.reason } : {}) },
    { status: statusOf(failure._tag) },
  ).pipe(Effect.orDie);

const answered = (ended: Ended) => HttpServerResponse.json(ended).pipe(Effect.orDie);

const platformOf = (params: Readonly<Record<string, string | undefined>>) =>
  Schema.decodeUnknownEffect(Platform)(params["platform"]);

const ConnectFlowService = Effect.gen(function* () {
  return yield* ConnectFlow;
});

/** A member's request, read and acted on with their own headers; any refusal answered as JSON. */
const asMember = <A, R>(
  read: Schema.Codec<A, unknown>,
  act: (
    client: typeof SocialAccountsInternalApi.Client.Service,
    headers: Headers.Headers,
    body: A,
    platform: Platform,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, ConnectFailure | Schema.SchemaError, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const params = yield* HttpRouter.params;
    const platform = yield* platformOf(params);
    const body = yield* Schema.decodeUnknownEffect(read)(yield* request.json);
    const client = yield* SocialAccountsInternalApi.Client;
    return yield* act(client, atSurface("api", request.headers), body, platform);
  }).pipe(Effect.catch((failure) => refused(failure)));

/**
 * A member connecting a social account, with their session (a cookie from
 * a trusted origin, or an API key) and `social-accounts:connect` in the
 * workspace:
 *
 * - `GET /api/v1/social-accounts/connect`: the platforms this server
 *   connects, and how (a page, or a secret);
 * - `POST /api/v1/social-accounts/connect/:platform`: start a sign-in
 *   (`{ workspaceId, server?, socialAccountId? }`), answers the platform's
 *   page to send the browser to;
 * - `POST …/:platform/callback`: what the platform sent the browser back
 *   with (`{ state, code?, error? }`), answers the accounts connected, or
 *   the choice to make;
 * - `POST …/:platform/accounts`: the pick (`{ selection, picked }`);
 * - `POST …/:platform/secret`: a sign-in with a secret the member gives
 *   (`{ workspaceId, identifier, secret, socialAccountId? }`), Bluesky's
 *   app password.
 */
export const ConnectRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/v1/social-accounts/connect",
    Effect.gen(function* () {
      const adapters = yield* PlatformAdapters;
      return yield* HttpServerResponse.json({
        platforms: adapters.platforms.flatMap((platform) => {
          const adapter = adapters.of(platform);
          return adapter === undefined
            ? []
            : [{ platform, signIn: adapter.signIn._tag === "Redirect" ? "page" : "secret", server: adapter.capabilities.server }];
        }),
      }).pipe(Effect.orDie);
    }),
  ),
  HttpRouter.add(
    "POST",
    "/api/v1/social-accounts/connect/:platform",
    asMember(Start, (client, headers, body, platform) =>
      Effect.gen(function* () {
        const flow = yield* ConnectFlow;
        const started = yield* flow.start(client, headers, {
          workspaceId: body.workspaceId,
          platform,
          server: body.server ?? null,
          accountId: body.socialAccountId ?? null,
        });
        return yield* HttpServerResponse.json(started).pipe(Effect.orDie);
      }),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/v1/social-accounts/connect/:platform/callback",
    asMember(Callback, (client, headers, body, platform) =>
      Effect.flatMap(ConnectFlowService, (flow) =>
        flow.callback(client, headers, { platform, state: body.state, code: body.code ?? null, error: body.error ?? null }),
      ).pipe(Effect.flatMap(answered)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/v1/social-accounts/connect/:platform/accounts",
    asMember(Choose, (client, headers, body, platform) =>
      Effect.flatMap(ConnectFlowService, (flow) =>
        flow.choose(client, headers, { platform, selection: body.selection, picked: body.picked }),
      ).pipe(Effect.flatMap(answered)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/v1/social-accounts/connect/:platform/secret",
    asMember(SecretSignIn, (client, headers, body, platform) =>
      Effect.flatMap(ConnectFlowService, (flow) =>
        flow.secret(client, headers, {
          workspaceId: body.workspaceId,
          platform,
          identifier: body.identifier,
          secret: body.secret,
          accountId: body.socialAccountId ?? null,
        }),
      ).pipe(Effect.flatMap(answered)),
    ),
  ),
);

/** The header a connect link's token travels in: never in an address, which is logged. */
export const linkTokenHeader = "x-connect-link-token";

/** The cookie that binds a link's sign-in to the browser that started it. */
export const linkCookie = "peal_connect_link";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * The hosted page of a connect link, for whoever holds its token, with no
 * session: `/api/connect-links/start` (`{ platform, server? }`),
 * `/complete` (what the platform sent back) and `/accounts` (a pick). The
 * token comes in `x-connect-link-token`; only its digest is the link's id.
 * `start` sets a nonce in the `peal_connect_link` cookie (HttpOnly,
 * SameSite=Lax, path `/api/connect-links`, Secure on HTTPS), and the link
 * records only its digest (`StartLink`): `complete` and `accounts` refuse
 * another browser. Each sign-in acts as the link (`LinkClients`). Once a
 * platform's accounts are connected, the link records them
 * (`RecordLinkConnection`), and is used up when every platform is done.
 */
export const LinkRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/api/connect-links/start",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const token = request.headers[linkTokenHeader];
      if (token === undefined) return yield* refused({ _tag: "LinkNotFound" });
      const linkId = ConnectLinkId.make(sha256(token));
      const body = yield* Schema.decodeUnknownEffect(LinkStart)(yield* request.json);
      const internal = yield* SocialAccountsInternalApi.Client;
      const hosted = yield* internal.Hosted.get(linkId, { atLeast: [] });
      if (hosted === null || hosted._tag !== "Open" || !hosted.waiting.includes(body.platform)) {
        return yield* refused({ _tag: "LinkNotFound" });
      }
      const nonce = randomBytes(32).toString("base64url");
      yield* internal.StartLink({ linkId, platform: body.platform, browser: sha256(nonce) }, { consistency: "strong" });
      const client = yield* (yield* LinkClients).as({ linkId, workspaceId: hosted.workspaceId });
      const flow = yield* ConnectFlow;
      const started = yield* flow.start(client, Headers.empty, {
        workspaceId: hosted.workspaceId,
        platform: body.platform,
        server: body.server ?? null,
        accountId: hosted.accountId,
      });
      const secure = new URL(request.url, "http://localhost").protocol === "https:";
      return yield* HttpServerResponse.json(started).pipe(
        Effect.orDie,
        Effect.flatMap((response) =>
          HttpServerResponse.setCookie(response, linkCookie, nonce, {
            httpOnly: true,
            sameSite: "lax",
            path: "/api/connect-links",
            secure,
          }),
        ),
        Effect.orDie,
      );
    }).pipe(Effect.scoped, Effect.catch((failure) => refused(failure))),
  ),
  HttpRouter.add("POST", "/api/connect-links/complete", linkStep(Callback, (flow, client, body, platform) =>
    flow.callback(client, Headers.empty, { platform, state: body.state, code: body.code ?? null, error: body.error ?? null }),
  )),
  HttpRouter.add("POST", "/api/connect-links/accounts", linkStep(Choose, (flow, client, body, platform) =>
    flow.choose(client, Headers.empty, { platform, selection: body.selection, picked: body.picked }),
  )),
);

/** A later step of a link's sign-in: the same browser, the platform it started, then what it connected recorded. */
function linkStep<A>(
  read: Schema.Codec<A, unknown>,
  act: (
    flow: ConnectFlow["Service"],
    client: Effect.Success<ReturnType<LinkClients["Service"]["as"]>>,
    body: A,
    platform: SocialPlatform,
  ) => Effect.Effect<Ended, ConnectFailure>,
) {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const token = request.headers[linkTokenHeader];
    const nonce = request.cookies[linkCookie];
    if (token === undefined || nonce === undefined) return yield* refused({ _tag: "LinkNotFound" });
    const linkId = ConnectLinkId.make(sha256(token));
    const json = (yield* request.json) as Record<string, unknown>;
    const platform = yield* Schema.decodeUnknownEffect(SocialPlatform)(json["platform"]);
    const body = yield* Schema.decodeUnknownEffect(read)(json);
    const internal = yield* SocialAccountsInternalApi.Client;
    const hosted = yield* internal.Hosted.get(linkId, { atLeast: [] });
    if (hosted === null || hosted._tag !== "Open") return yield* refused({ _tag: "LinkNotFound" });
    const client = yield* (yield* LinkClients).as({ linkId, workspaceId: hosted.workspaceId });
    const ended = yield* act(yield* ConnectFlow, client, body, platform);
    if (ended._tag === "Connected") {
      const [first, ...rest] = ended.socialAccountIds;
      if (first !== undefined) {
        yield* internal.RecordLinkConnection(
          { linkId, platform, browser: sha256(nonce), accountIds: [first, ...rest] },
          { consistency: "strong" },
        );
      }
    }
    return yield* answered(ended);
  }).pipe(Effect.scoped, Effect.catch((failure) => refused(failure)));
}
