import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentOfficer } from "./CurrentOfficer.context.ts";

/**
 * Tells the commands and queries that handle an authority's request whether
 * the staff member asking holds the legal role. Listed after `Session`,
 * whose `CurrentActor` it reads. It never refuses: each command's `decide`
 * and each query's handler does, with `NotOfficer`. The server implements it
 * over the staff's roles, read from the identity store on every request,
 * never from a cached session; the operator gives the role (`legal`, beside
 * staff's own).
 */
export class Officer extends RpcMiddleware.Service<Officer, { provides: CurrentOfficer; requires: CurrentActor }>()(
  "Peal/Legal/Officer",
  {},
) {}
