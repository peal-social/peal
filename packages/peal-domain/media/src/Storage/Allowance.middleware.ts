import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentAllowance } from "./CurrentAllowance.context.ts";

/**
 * Reads, for the workspace a command names (`workspaceId` in its input),
 * what its pool may store and what the pool's other workspaces count, and
 * provides it as the {@link CurrentAllowance}. List it after `Session` on a
 * command that takes room. The server implements it over billing's port
 * (the pool's allowance and its other workspaces) and this model's `Usage`
 * view (what each of them counts). It never refuses: a server that does not
 * bill provides `unlimited`.
 */
export class Allowance extends RpcMiddleware.Service<
  Allowance,
  { provides: CurrentAllowance; requires: CurrentActor }
>()("Peal/Media/Allowance") {}
