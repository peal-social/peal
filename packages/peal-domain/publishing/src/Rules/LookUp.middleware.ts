import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { Known } from "./Known.context.ts";

/**
 * Looks up the social accounts and files a post names before a command that gives
 * it its time reaches its decision, and provides them as the `Known` the
 * decision checks the platforms' rules against. List it after `Session`,
 * `Audited` and `MonthlyAllowance`.
 *
 * The server implements it with the `Directory` external system: the
 * social accounts and files are those of the command's `targets` and `content`
 * (`namedBy` in `Check.ts`), or, for a command that names only a post
 * (`SchedulePost`), those of the post as the `Outgoing` view reads it.
 */
export class LookUp extends RpcMiddleware.Service<LookUp, { provides: Known }>()(
  "Peal/Publishing/LookUp",
) {}
