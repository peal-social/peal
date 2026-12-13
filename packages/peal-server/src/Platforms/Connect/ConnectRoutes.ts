import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "peal-domain-social-accounts/ConnectLink/ConnectLink.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Login, Platform, SocialPlatform } from "peal-domain-social-accounts/Platform";
import { atSurface } from "../../Public/Domain.ts";
import { makesPosts, type AnyAdapter } from "../Adapter.ts";
import { randomBase64Url, sha256Hex as sha256 } from "../PlatformCrypto.ts";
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
  // The way in, where the platform has several (`logins` in the listing); left out takes the first.
  login: Schema.optionalKey(Login),
});
const Callback = Schema.Struct({
  state: Schema.String.check(Schema.isBetweenLength(1, 256)),
  code: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  // The authorization server that sent the browser back (RFC 9207), where it names itself: Bluesky's.
  iss: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
});
const Choose = Schema.Struct({
  selection: Schema.String.check(Schema.isBetweenLength(1, 256)),
  picked: Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 512))).check(
    Schema.isBetweenLength(1, 200),
  ),
});
const SecretSignIn = Schema.Struct({
  workspaceId: WorkspaceId,
  // What names the account beside the secret (a handle, a chat, a user); left out where the secret alone does.
  identifier: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 256))),
  // The server the member names: a self-hosted WordPress site's address.
  server: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 2048))),
  secret: Schema.String.check(Schema.isBetweenLength(1, 512)),
  socialAccountId: Schema.optionalKey(SocialAccountId),
  login: Schema.optionalKey(Login),
});
const LinkStart = Schema.Struct({
  platform: SocialPlatform,
  server: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 253))),
  login: Schema.optionalKey(Login),
});
const LinkSecret = Schema.Struct({
  platform: SocialPlatform,
  identifier: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 256))),
  secret: Schema.String.check(Schema.isBetweenLength(1, 512)),
});
const HandoffCallback = Schema.Struct({
  platform: Platform,
  state: Schema.String.check(Schema.isBetweenLength(1, 256)),
  code: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  iss: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
});
const HandoffChoose = Schema.Struct({
  platform: Platform,
  selection: Schema.String.check(Schema.isBetweenLength(1, 256)),
  picked: Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 512))).check(
    Schema.isBetweenLength(1, 200),
  ),
});

/**
 * What a platform's adapter does, for the connect forms and the platforms
 * page: how it signs in, the ways in a member chooses between, and what
 * the server does with its accounts beyond publishing.
 */
const listed = (platform: Platform, adapter: AnyAdapter) => ({
  platform,
  signIn: adapter.signIn._tag === "Redirect" ? ("page" as const) : ("secret" as const),
  server: adapter.capabilities.server,
  logins: adapter.capabilities.logins ?? [],
  capabilities: {
    posts: makesPosts(adapter),
    threads: adapter.capabilities.threads,
    maxMedia: adapter.capabilities.maxMedia,
    unpublish: adapter.remove !== undefined,
    edit: adapter.edit !== undefined,
    reply: adapter.reply !== undefined,
    postCounts: adapter.postCounts !== undefined,
    accountCounts: adapter.accountCounts !== undefined,
    comments: adapter.comments !== undefined,
  },
});

const statusByTag: ReadonlyMap<string, number> = new Map([
  ["Unauthorized", 401],
  ["MissingPermission", 403],
  ["NotConnectable", 404],
  ["WorkspaceNotFound", 404],
  ["AccountNotFound", 404],
  ["LinkNotFound", 404],
  ["AlreadyConnected", 409],
  ["AccountIdTaken", 409],
  ["ReconnectMismatch", 409],
  ["ConnectLimited", 429],
  ["Unavailable", 503],
  ["RpcClientError", 503],
  ["ConsistencyTimeout", 503],
  ["InvalidConnectState", 400],
  ["NotOffered", 400],
  ["SchemaError", 400],
  ["HttpServerError", 400],
]);

/** The status of each refusal: the platform's, the server's, the model's. */
const statusOf = (tag: string): number => statusByTag.get(tag) ?? 422;

/** A refusal as the browser reads it: its kind, and the reason the platform's refusals carry. */
const refused = (failure: { readonly _tag: string }) =>
  HttpServerResponse.json(
    {
      _tag: failure._tag,
      ...("reason" in failure && Predicate.isString(failure.reason)
        ? { reason: failure.reason }
        : {}),
    },
    { status: statusOf(failure._tag) },
  ).pipe(Effect.orDie);

const answered = (ended: Ended) => HttpServerResponse.json(ended).pipe(Effect.orDie);

const platformOf = (params: Readonly<Record<string, string | undefined>>) =>
  Schema.decodeUnknownEffect(Platform)(params["platform"]);

const ConnectFlowService = ConnectFlow;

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
    const rawBody = yield* request.json;
    const body = yield* Schema.decodeEffect(read)(rawBody);
    const client = yield* SocialAccountsInternalApi.Client;
    return yield* act(client, atSurface("api", request.headers), body, platform);
  }).pipe(Effect.catch((failure) => refused(failure)));

/**
 * A member connecting a social account, with their session (a cookie from
 * a trusted origin, or an API key) and `social-accounts:connect` in the
 * workspace:
 *
 * - `GET /api/v1/social-accounts/connect`: the platforms this server
 *   connects, how (a page, or a secret), the ways in a member chooses
 *   between (`logins`), and what the server does with their accounts
 *   (`capabilities`);
 * - `POST /api/v1/social-accounts/connect/:platform`: start a sign-in
 *   (`{ workspaceId, server?, socialAccountId?, login? }`), answers the
 *   platform's page to send the browser to;
 * - `POST …/:platform/callback`: what the platform sent the browser back
 *   with (`{ state, code?, error? }`), answers the accounts connected
 *   (`socialAccountIds`, and `accounts` with each one's handle and name),
 *   or the choice to make;
 * - `POST …/:platform/accounts`: the pick (`{ selection, picked }`);
 * - `POST …/:platform/secret`: a sign-in with a secret the member gives
 *   (`{ workspaceId, identifier?, secret, server?, socialAccountId? }`), Bluesky's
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
          return adapter === undefined ? [] : [listed(platform, adapter)];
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
          login: body.login ?? null,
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
        flow.callback(client, headers, {
          platform,
          state: body.state,
          code: body.code ?? null,
          error: body.error ?? null,
          issuer: body.iss ?? null,
        }),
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
          identifier: body.identifier ?? "",
          server: body.server ?? null,
          secret: body.secret,
          accountId: body.socialAccountId ?? null,
          login: body.login ?? null,
        }),
      ).pipe(Effect.flatMap(answered)),
    ),
  ),
);

/** The header a connect link's token travels in: never in an address, which is logged. */
export const linkTokenHeader = "x-connect-link-token";

/** The cookie that binds a link's sign-in to the browser that started it. */
export const linkCookie = "peal_connect_link";

/**
 * The hosted page of a connect link, for whoever holds its token, with no
 * session: `GET /api/connect-links/hosted` (what the page shows: the
 * workspace's name, the platforms waiting and how each signs in, or how
 * the link ended), `/api/connect-links/start` (`{ platform, server?, login? }`),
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
    "GET",
    "/api/connect-links/hosted",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const token = request.headers[linkTokenHeader];
      if (token === undefined) return yield* refused({ _tag: "LinkNotFound" });
      const internal = yield* SocialAccountsInternalApi.Client;
      const tokenDigest = yield* sha256(token);
      const hosted = yield* internal.Hosted.get(ConnectLinkId.make(tokenDigest), {
        atLeast: [],
      });
      if (hosted === null || hosted._tag === "Unknown")
        return yield* refused({ _tag: "LinkNotFound" });
      if (hosted._tag === "Closed") {
        return yield* HttpServerResponse.json({
          status: hosted.status,
          returnUrl: hosted.returnUrl,
        }).pipe(Effect.orDie);
      }
      const access = yield* AccessInternalApi.Client;
      const workspace = yield* access.Standing.get(hosted.workspaceId, { atLeast: [] });
      const ownerPartnerId = yield* access
        .CustomerOf({ workspaceId: hosted.workspaceId })
        .pipe(Effect.orDie);
      const tenancy = yield* access
        .Tenancy({ partnerId: ownerPartnerId ?? hosted.workspaceId })
        .pipe(Effect.orDie);
      const partner =
        tenancy._tag === "Open"
          ? {
              name: tenancy.name,
              logoUrl: tenancy.logoUrl,
              accentColor: tenancy.accentColor,
            }
          : null;
      const adapters = yield* PlatformAdapters;
      return yield* HttpServerResponse.json({
        status: "open",
        workspaceName: workspace?.name ?? "",
        partner,
        platforms: hosted.platforms,
        waiting: hosted.waiting,
        reconnecting: hosted.accountId !== null,
        login: hosted.login,
        locale: hosted.locale,
        returnUrl: hosted.returnUrl,
        expiresAt: hosted.expiresAt,
        // How each waiting platform signs in, as the members' listing says it.
        connect: hosted.waiting.flatMap((platform) => {
          const adapter = adapters.of(platform);
          return adapter === undefined ? [] : [listed(platform, adapter)];
        }),
      }).pipe(Effect.orDie);
    }).pipe(Effect.catch((failure) => refused(failure))),
  ),
  HttpRouter.add(
    "POST",
    "/api/connect-links/start",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const token = request.headers[linkTokenHeader];
      if (token === undefined) return yield* refused({ _tag: "LinkNotFound" });
      const tokenDigest = yield* sha256(token);
      const linkId = ConnectLinkId.make(tokenDigest);
      const rawBody = yield* request.json;
      const body = yield* Schema.decodeUnknownEffect(LinkStart)(rawBody);
      const internal = yield* SocialAccountsInternalApi.Client;
      const hosted = yield* internal.Hosted.get(linkId, { atLeast: [] });
      if (hosted === null || hosted._tag !== "Open" || !hosted.waiting.includes(body.platform)) {
        return yield* refused({ _tag: "LinkNotFound" });
      }
      const nonce = randomBase64Url(32);
      yield* internal.StartLink(
        { linkId, platform: body.platform, browser: yield* sha256(nonce) },
        { consistency: "strong" },
      );
      const client = yield* (yield* LinkClients).as({ linkId, workspaceId: hosted.workspaceId });
      const flow = yield* ConnectFlow;
      const started = yield* flow.start(client, Headers.empty, {
        workspaceId: hosted.workspaceId,
        platform: body.platform,
        server: body.server ?? null,
        accountId: hosted.accountId,
        // Connecting an account again keeps the way in the link names; else the holder's choice.
        login: hosted.login ?? body.login ?? null,
        useServerCallback: true,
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
    }).pipe(
      Effect.scoped,
      Effect.catch((failure) => refused(failure)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/connect-links/complete",
    linkStep(Callback, (flow, client, body, platform) =>
      flow.callback(client, Headers.empty, {
        platform,
        state: body.state,
        code: body.code ?? null,
        error: body.error ?? null,
        issuer: body.iss ?? null,
      }),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/connect-links/accounts",
    linkStep(Choose, (flow, client, body, platform) =>
      flow.choose(client, Headers.empty, {
        platform,
        selection: body.selection,
        picked: body.picked,
      }),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/connect-links/secret",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const token = request.headers[linkTokenHeader];
      if (token === undefined) return yield* refused({ _tag: "LinkNotFound" });
      const tokenDigest = yield* sha256(token);
      const linkId = ConnectLinkId.make(tokenDigest);
      const rawBody = yield* request.json;
      const body = yield* Schema.decodeUnknownEffect(LinkSecret)(rawBody);
      const internal = yield* SocialAccountsInternalApi.Client;
      const hosted = yield* internal.Hosted.get(linkId, { atLeast: [] });
      if (hosted === null || hosted._tag !== "Open" || !hosted.waiting.includes(body.platform)) {
        return yield* refused({ _tag: "LinkNotFound" });
      }
      // Started and finished in one request: the browser is bound for this request alone.
      const browser = yield* sha256(randomBase64Url(32));
      yield* internal.StartLink(
        { linkId, platform: body.platform, browser },
        { consistency: "strong" },
      );
      yield* internal.ContinueLink(
        { linkId, platform: body.platform, browser },
        { consistency: "strong" },
      );
      const client = yield* (yield* LinkClients).as({ linkId, workspaceId: hosted.workspaceId });
      const ended = yield* (yield* ConnectFlow).secret(client, Headers.empty, {
        workspaceId: hosted.workspaceId,
        platform: body.platform,
        identifier: body.identifier ?? "",
        server: null,
        secret: body.secret,
        accountId: hosted.accountId,
        login: hosted.login,
      });
      if (ended._tag === "Connected") {
        const [first, ...rest] = ended.socialAccountIds;
        if (first !== undefined) {
          yield* internal.RecordLinkConnection(
            { linkId, platform: body.platform, browser, accountIds: [first, ...rest] },
            { consistency: "strong" },
          );
        }
      }
      return yield* answered(ended);
    }).pipe(
      Effect.scoped,
      Effect.catch((failure) => refused(failure)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/connect/handoff",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const rawBody = yield* request.json;
      const body = yield* Schema.decodeUnknownEffect(HandoffCallback)(rawBody);
      const flow = yield* ConnectFlow;
      const linkClients = yield* LinkClients;
      const outcome = yield* flow.handoffCallback(linkClients.asActor, {
        platform: body.platform,
        state: body.state,
        code: body.code ?? null,
        error: body.error ?? null,
        issuer: body.iss ?? null,
      });
      return yield* HttpServerResponse.json(
        outcome._tag === "Redirect"
          ? { status: "redirect", url: outcome.url }
          : {
              status: "choose",
              selection: outcome.selection,
              expiresAt: outcome.expiresAt,
              options: outcome.options,
              partner: outcome.partner,
              returnUrl: outcome.returnUrl,
            },
      ).pipe(Effect.orDie);
    }).pipe(
      Effect.scoped,
      Effect.catch((failure) => refused(failure)),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/connect/handoff/accounts",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const rawBody = yield* request.json;
      const body = yield* Schema.decodeUnknownEffect(HandoffChoose)(rawBody);
      const flow = yield* ConnectFlow;
      const linkClients = yield* LinkClients;
      const outcome = yield* flow.handoffChoose(linkClients.asActor, {
        platform: body.platform,
        selection: body.selection,
        picked: body.picked,
      });
      return yield* HttpServerResponse.json({ status: "redirect", url: outcome.url }).pipe(
        Effect.orDie,
      );
    }).pipe(
      Effect.scoped,
      Effect.catch((failure) => refused(failure)),
    ),
  ),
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
    const tokenDigest = yield* sha256(token);
    const linkId = ConnectLinkId.make(tokenDigest);
    const rawBody = yield* request.json;
    const json = yield* Schema.decodeUnknownEffect(Schema.JsonObject)(rawBody);
    const platform = yield* Schema.decodeUnknownEffect(SocialPlatform)(json["platform"]);
    const body = yield* Schema.decodeEffect(read)(json);
    const internal = yield* SocialAccountsInternalApi.Client;
    const hosted = yield* internal.Hosted.get(linkId, { atLeast: [] });
    if (hosted === null || hosted._tag !== "Open") return yield* refused({ _tag: "LinkNotFound" });
    // Only while the link is open, and only the browser that started the platform's sign-in,
    // decided by the link itself before the platform sees the code: another browser holding the
    // address spends neither the code nor the attempt, and a link taken back connects nothing
    // more. Once it went on, what it connects is recorded whatever happens to the link meanwhile.
    yield* internal.ContinueLink(
      { linkId, platform, browser: yield* sha256(nonce) },
      { consistency: "strong" },
    );
    const client = yield* (yield* LinkClients).as({ linkId, workspaceId: hosted.workspaceId });
    const flow = yield* ConnectFlow;
    const ended = yield* act(flow, client, body, platform);
    if (ended._tag === "Connected") {
      const [first, ...rest] = ended.socialAccountIds;
      if (first !== undefined) {
        yield* internal.RecordLinkConnection(
          { linkId, platform, browser: yield* sha256(nonce), accountIds: [first, ...rest] },
          { consistency: "strong" },
        );
      }
    }
    return yield* answered(ended);
  }).pipe(
    Effect.scoped,
    Effect.catch((failure) => refused(failure)),
  );
}
