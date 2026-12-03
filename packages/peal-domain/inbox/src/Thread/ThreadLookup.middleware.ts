import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { ThreadFacts } from "./ThreadFacts.context.ts";

/**
 * Reads what a top-level post comment command needs of its thread from
 * `ThreadIndex` and `Standings`, and provides it as `ThreadFacts`.
 */
export class ThreadLookup extends RpcMiddleware.Service<ThreadLookup, { provides: ThreadFacts }>()(
  "Peal/Inbox/ThreadLookup",
) {}
