import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentAllowance } from "./CurrentAllowance.context.ts";

/**
 * Provides the {@link CurrentAllowance} of the workspace a boost is asked
 * for (the workspace of the command's `adAccountId`): billing's
 * `managedAds` meter, asked without claiming whether it has room this
 * month. Each ad a boost runs is counted on that meter once a month while
 * it runs, by the server's sweep, so a boost asked while the meter is
 * paused would run uncounted. The server implements it over billing's
 * `Room` query; a server that does not bill provides `paused: null`. It
 * never refuses: `Booking` does.
 */
export class Metering extends RpcMiddleware.Service<Metering, { provides: CurrentAllowance }>()(
  "Peal/Ads/Metering",
) {}
