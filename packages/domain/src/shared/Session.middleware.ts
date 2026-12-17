import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "./CurrentActor.context.ts";
import { NotSignedIn } from "./Rejections.ts";

/** Authenticates an incoming RPC/API call and provides `CurrentActor`. */
export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()(
  "Peal/Session",
  { error: NotSignedIn },
) {}
