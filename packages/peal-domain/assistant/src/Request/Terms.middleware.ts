import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentTerms } from "./CurrentTerms.context.ts";

/**
 * Works out, before `OpenRequest` reaches its decision, which regime the
 * request is asked under, and provides it as the `CurrentTerms` the
 * decision reads. List it after `Session`. The server implements it:
 *
 * 1. Read the workspace's `Choices`: a use it answers with its own
 *    provider is `Own`, and claims nothing.
 * 2. Else read billing (its `Payer` view and `Limits` query, through the
 *    server's port): the pool is the paying workspace, or the workspace
 *    alone on a server that does not bill. No server model for the use is
 *    `Off`.
 * 3. A customer billed per use is `Metered`: claim one unit of
 *    `assistantRequests` (text) or `assistantImages` (images) with billing's
 *    `ClaimUsage` under a fresh per-attempt command id, and provide the
 *    answer. If the command is then refused, give that attempt's claim back
 *    with `ReturnUsage` under its own return id: a refused attempt holds
 *    nothing and never blocks a retry or settlement of the request.
 * 4. Otherwise `Daily`, with the plan's limit, or the server's
 *    `PEAL_AI_DAILY_REQUESTS` (100) where nothing bills.
 *
 * It never refuses: what it found is the decision's to judge.
 */
export class Terms extends RpcMiddleware.Service<
  Terms,
  { provides: CurrentTerms; requires: CurrentActor }
>()("Peal/Assistant/Terms") {}
