import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentStanding } from "./CurrentStanding.context.ts";

/**
 * Reads, for the workspace a command names, whether the server bills and
 * whether its customer has a payment method, and provides it as the
 * `CurrentStanding` asking for a generation reads. List it after `Session`
 * and `Audited`. The server implements it over billing's `Payer` and
 * `Standing`; a server that does not bill provides `billed: false`. It
 * never refuses.
 */
export class Standing extends RpcMiddleware.Service<
  Standing,
  { provides: CurrentStanding; requires: CurrentActor }
>()("Peal/Assistant/Standing") {}
