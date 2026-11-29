import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";
import { CurrentActor } from "./CurrentActor.context.ts";

/** The request carries no session Peal accepts. */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
  { httpApiStatus: 401, description: "The request carries no session." },
) {}

/**
 * Authenticates a request and provides who makes it as the
 * {@link CurrentActor}. Authorization is each command's `decide`, each
 * view's `validate` and each query's handler.
 */
export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()(
  "ShortLinks/Session",
  { error: Unauthorized },
) {}
