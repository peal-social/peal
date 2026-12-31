import type { Actor, SignInCheckUnavailable } from "@peal/domain";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import type { AuthService } from "../auth/AuthService.ts";
import type { OperationalStoreShape } from "../db/OperationalStore.ts";
import { sha256Hex } from "../db/OperationalStore.ts";
import { parseIpv6Groups } from "../outbound/PublicHttp.ts";
import { clientAddressOf, withoutPort } from "./ClientAddress.ts";
import type { LimitedRequest } from "./GuardedPaths.ts";

/** Whose limits a request counts towards. */
export interface RequestCaller {
  /**
   * One person under all their keys, tokens and sessions. A visitor counts under their address and,
   * with a review or connect link, under the workspace that made it, however many links it makes.
   */
  readonly keys: readonly string[];
  readonly signedIn: boolean;
}

/**
 * What one connection can send from: an IPv4 address, or the first half of an IPv6 address. The
 * other half is free to choose for whoever holds the connection.
 */
export const networkOf = (address: string): string => {
  const bare = withoutPort(address);
  const groups = parseIpv6Groups(bare);
  if (groups === null) {
    return bare;
  }

  const [
    first = 0,
    second = 0,
    third = 0,
    fourth = 0,
    fifth = 0,
    sixth = 0,
    seventh = 0,
    eighth = 0,
  ] = groups;
  // An IPv4 address as a server that listens on both writes it.
  if (first + second + third + fourth + fifth === 0 && sixth === 0xff_ff) {
    return [seventh >> 8, seventh & 0xff, eighth >> 8, eighth & 0xff].join(".");
  }

  return `${[first, second, third, fourth].map((group) => group.toString(16)).join(":")}::/64`;
};

/**
 * Whose limits a request counts towards, or `null` for one the server makes to itself. A caller who
 * can't be looked up counts as a visitor, and their request still fails where it needs to know them.
 * On `/api/mcp` it fails here: a session belongs to the caller it was counted for.
 */
export const callerOf = (
  services: {
    readonly auth: AuthService["Service"];
    readonly store: OperationalStoreShape | undefined;
  },
  request: HttpServerRequest.HttpServerRequest,
  { path, visitorToken }: LimitedRequest,
): Effect.Effect<RequestCaller | null, SignInCheckUnavailable> =>
  Effect.gen(function* () {
    const { auth, store } = services;
    const clientAddress = clientAddressOf(request, auth.trustedProxyHeader);
    const address = `address:${networkOf(Option.getOrElse(clientAddress, () => "unknown"))}`;
    const visitor: RequestCaller = { keys: [address], signedIn: false };
    const visitorWithLink = Effect.fnUntraced(function* (tokenDigest: string) {
      const link =
        store === undefined
          ? null
          : yield* store.findVisitorTokenByHash(tokenDigest).pipe(Effect.orElseSucceed(() => null));
      const nowMs = yield* Clock.currentTimeMillis;

      return link === null || link.revoked || link.expiresAtMs <= nowMs
        ? visitor
        : { keys: [`links:${link.workspaceId}`, address], signedIn: false };
    });

    if (visitorToken !== undefined) {
      return yield* Effect.flatMap(sha256Hex(visitorToken), visitorWithLink);
    }
    // Signing in and registering an app come before there is anyone to look up.
    if (path === "auth") {
      return visitor;
    }

    const actor: Actor | null = yield* auth.resolveHeaders(request.headers).pipe(
      Effect.catchTags({
        NotSignedIn: () => Effect.succeed(null),
        SignInCheckUnavailable: (failure) =>
          path === "mcp" ? Effect.fail(failure) : Effect.succeed(null),
      }),
    );
    if (actor === null) {
      return visitor;
    }
    if (actor._tag === "System") {
      return null;
    }

    return actor._tag === "Visitor"
      ? yield* visitorWithLink(actor.tokenDigest)
      : { keys: [`user:${actor.userId}`], signedIn: true };
  });
