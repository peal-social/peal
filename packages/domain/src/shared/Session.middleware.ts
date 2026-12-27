import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import type { CurrentActor } from "./CurrentActor.context.ts";
import { NotSignedIn, SignInCheckUnavailable } from "./Rejections.ts";

/**
 * Authenticates an incoming RPC/API call and provides `CurrentActor`. A caller Peal couldn't look up
 * is refused with `SignInCheckUnavailable`, never taken for a signed-out one.
 */
export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()(
  "Peal/Session",
  { error: Schema.Union([NotSignedIn, SignInCheckUnavailable]) },
) {}
