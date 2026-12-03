import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "./CurrentActor.context.ts";

/**
 * The header the server's entry routes set to the surface a call came
 * through (`api`, `rpc`, `mcp`), replacing any value a client sent, so a
 * caller cannot choose what the audit log says.
 */
export const surfaceHeader = "x-peal-surface";

/**
 * Keeps every command a member sends in its workspace's audit log, at the
 * domain boundary: one point for the public API, the Domain protocol the
 * CLI speaks and MCP tool calls, since each reaches the model through its
 * Api. List it after `Session` on every member-facing command; it reads who
 * is asking from the `CurrentActor` the session provides. It never refuses:
 * a record that fails is logged and the command's answer stands. The server
 * implements it.
 */
export class Audited extends RpcMiddleware.Service<Audited, { requires: CurrentActor }>()(
  "Peal/Audited",
) {}
