import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { Network } from "peal-domain-ads/Network";
import { atSurface } from "../Public/Domain.ts";
import { AdsSignIn } from "./SignIn.ts";

// The routes a member's browser goes through to connect ad accounts, with
// their session and the workspace in `peal-workspace`, as the Domain Apis
// read them. The network sends the browser back to the web app's page
// `<PUBLIC_URL>/connect/ads/<network>/callback`, which posts what came
// back here. Every answer is JSON; a refusal names its kind (`_tag`) and
// never a network's words.

const Callback = Schema.Struct({
  state: Schema.String.check(Schema.isBetweenLength(1, 256)),
  code: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
});
const Choose = Schema.Struct({
  selection: Schema.String.check(Schema.isBetweenLength(1, 256)),
  picked: Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 64))).check(
    Schema.isBetweenLength(1, 25),
  ),
});

/** The status of each refusal: the model's, the network's, the server's. */
export const statusOf = (tag: string): number => {
  switch (tag) {
    case "Unauthorized":
    case "NotSignedIn":
      return 401;
    case "MissingPermission":
    case "PersonRequired":
      return 403;
    case "NetworkNotConnectable":
    case "SignInNotFound":
      return 404;
    case "BoostsRunning":
      return 409;
    case "AdsUnavailable":
      return 409;
    case "ListingLimited":
      return 429;
    case "NetworkUnavailable":
    case "RpcClientError":
    case "ConsistencyTimeout":
      return 503;
    case "SchemaError":
    case "HttpServerError":
    case "NotOffered":
      return 400;
    default:
      return 422;
  }
};

/** A refusal as the browser reads it: its kind, and the reason or the time a refusal carries. */
const refused = (failure: { readonly _tag: string }, network?: string) => {
  const status = statusOf(failure._tag);
  const code = "code" in failure && Predicate.isString(failure.code) ? failure.code : null;
  const reason = "reason" in failure && Predicate.isString(failure.reason) ? failure.reason : null;
  const log =
    status >= 500 || failure._tag === "SignInFailed"
      ? Effect.logWarning("Ad sign-in route refused").pipe(
          Effect.annotateLogs({
            "ads.refusal_tag": failure._tag,
            ...(network === undefined ? {} : { "peal.network": network }),
            ...(code === null ? {} : { "ads.refusal_code": code }),
            ...(reason === null ? {} : { "ads.refusal_reason": reason }),
          }),
        )
      : Effect.void;
  return log.pipe(
    Effect.andThen(
      HttpServerResponse.json(
        {
          _tag: failure._tag,
          ...(reason === null ? {} : { reason }),
          ...("until" in failure && Predicate.isString(failure.until)
            ? { until: failure.until }
            : {}),
        },
        { status },
      ).pipe(Effect.orDie),
    ),
  );
};

/** A member's request: its network, its body, and its headers as the Domain Apis read them; any refusal answered as JSON. */
const asMember = <A, R>(
  read: Schema.Codec<A, unknown> | null,
  act: (
    signIn: typeof AdsSignIn.Service,
    headers: Parameters<typeof atSurface>[1],
    network: Network,
    body: A | null,
  ) => Effect.Effect<unknown, { readonly _tag: string }, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const rawNetwork = (yield* HttpRouter.params)["network"];
    const network = yield* Schema.decodeUnknownEffect(Network)(rawNetwork);
    const body = read === null ? null : yield* Schema.decodeEffect(read)(yield* request.json);
    const signIn = yield* AdsSignIn;
    return yield* act(signIn, atSurface("api", request.headers), network, body).pipe(
      Effect.flatMap((answer) => HttpServerResponse.json(answer).pipe(Effect.orDie)),
      Effect.catch((failure) => refused(failure, network)),
    );
  }).pipe(Effect.catch((failure) => refused(failure)));

/**
 * - `POST /api/v1/ads/connect/:network`: starts a sign-in, answers the
 *   network's page to send the browser to (`{ url, expiresAt }`);
 * - `POST …/:network/callback`: what the network sent the browser back
 *   with (`{ state, code?, error? }`), answers the accounts reached
 *   (`{ selection, expiresAt, accounts }`);
 * - `POST …/:network/accounts`: the accounts picked (`{ selection, picked }`),
 *   answers the ad accounts connected (`{ adAccountIds }`).
 */
export const AdsSignInRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/api/v1/ads/connect/:network",
    asMember(null, (signIn, headers, network) => signIn.start(headers, network)),
  ),
  HttpRouter.add(
    "POST",
    "/api/v1/ads/connect/:network/callback",
    asMember(Callback, (signIn, headers, network, body) =>
      signIn.callback(headers, network, {
        state: body?.state ?? "",
        code: body?.code ?? null,
        error: body?.error ?? null,
      }),
    ),
  ),
  HttpRouter.add(
    "POST",
    "/api/v1/ads/connect/:network/accounts",
    asMember(Choose, (signIn, headers, network, body) =>
      signIn.choose(headers, network, {
        selection: body?.selection ?? "",
        picked: body?.picked ?? [],
      }),
    ),
  ),
  // `POST /api/v1/ads/sign-ins/:connectionId/remove`: removes a sign-in and the ad accounts it connected (`{ adAccountIds }`).
  HttpRouter.add(
    "POST",
    "/api/v1/ads/sign-ins/:connectionId/remove",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const connectionId = yield* Schema.decodeUnknownEffect(ConnectionId)(
        (yield* HttpRouter.params)["connectionId"],
      );
      const removed = yield* (yield* AdsSignIn).remove(
        atSurface("api", request.headers),
        connectionId,
      );
      return yield* HttpServerResponse.json(removed).pipe(Effect.orDie);
    }).pipe(Effect.catch((failure) => refused(failure))),
  ),
);
