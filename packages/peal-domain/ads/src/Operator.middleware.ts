import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { CurrentModes } from "./CurrentModes.context.ts";

/**
 * Provides the {@link CurrentModes}: what the server's operator turned on of
 * each network (the old `PEAL_ADS` and `PEAL_ADS_NETWORKS`). The server
 * implements it from its settings; the caller never chooses it. It never
 * refuses: a command a mode does not allow is refused by its `decide`.
 */
export class Operator extends RpcMiddleware.Service<Operator, { provides: CurrentModes }>()(
  "Peal/Ads/Operator",
) {}
