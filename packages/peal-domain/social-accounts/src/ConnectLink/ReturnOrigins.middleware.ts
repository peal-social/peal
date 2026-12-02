import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { CurrentReturnOrigins } from "./ReturnOrigins.context.ts";

/**
 * Reads, for the workspace a command names (`workspaceId` in its input),
 * where its partner lets a connect link send people back, and provides it
 * as the {@link CurrentReturnOrigins}. List it after `Session` on a
 * command that takes a `returnUrl`. The server implements it over the
 * access model's partner accounts. It never refuses: a workspace with no
 * partner gets none.
 */
export class ReturnOrigins extends RpcMiddleware.Service<
  ReturnOrigins,
  { provides: CurrentReturnOrigins; requires: CurrentActor }
>()("Peal/SocialAccounts/ReturnOrigins") {}
