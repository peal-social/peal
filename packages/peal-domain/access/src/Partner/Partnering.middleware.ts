import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { PartnerTerms } from "./PartnerTerms.context.ts";

/**
 * Provides the {@link PartnerTerms}: whether this server lets a
 * workspace's people open a partner account themselves. The server
 * implements it from its settings; stories provide the terms directly. It
 * never refuses.
 */
export class Partnering extends RpcMiddleware.Service<Partnering, { provides: PartnerTerms }>()(
  "Peal/Access/Partnering",
) {}
