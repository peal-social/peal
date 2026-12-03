import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

/**
 * The path of an Api's Domain protocol acting in one workspace:
 * `/rpc/access` becomes `/rpc/access/w/:workspace`.
 *
 * A live read (`watch`, `events`) goes over a WebSocket, whose upgrade
 * carries the browser's cookies but no header a client sets, and Alchemy's
 * `protocolWebSocket` sends no per-call headers with it either: so a live
 * read cannot name its workspace in `Peal-Workspace`, the session sees a
 * `Person`, and every view of a workspace refuses it. A client that acts in
 * one workspace (the web app's pages under `/w/<id>`) points its protocol
 * at this path instead; calls and live reads alike then carry the
 * workspace the path names.
 */
export const inWorkspacePath = <const P extends `/${string}`>(rpcPath: P): `${P}/w/:workspace` =>
  `${rpcPath}/w/:workspace`;

/**
 * Serves `fetch` (an Api's Domain protocol) as if the request named the
 * workspace its path names in `Peal-Workspace`: the session then judges it
 * exactly as a request with the header, membership, role and second step
 * included. Nothing else reads the path. A request that also sends the
 * header with another workspace is refused (400), so the two never
 * disagree; a client of this path sends no header of its own.
 */
export const inWorkspaceOfPath = <E, R>(
  fetch: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest>,
) =>
  Effect.gen(function* () {
    const params = yield* HttpRouter.params;
    const request = yield* HttpServerRequest;
    const named = params["workspace"];
    if (named === undefined || named === "") return HttpServerResponse.empty({ status: 404 });
    const sent = request.headers[workspaceHeader];
    if (sent !== undefined && sent !== named) {
      return HttpServerResponse.jsonUnsafe(
        {
          _tag: "BadRequest",
          message: "The path and the Peal-Workspace header name different workspaces.",
        },
        { status: 400 },
      );
    }
    const scoped = request.modify({
      headers: Headers.set(request.headers, workspaceHeader, named),
    });
    return yield* fetch.pipe(Effect.provideService(HttpServerRequest, scoped));
  });
