import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { Addressee } from "./Addressee.context.ts";

/**
 * The port to the server's secret: reads the plain address an `Invite`
 * brings (`payload.invitee`), before the model seals it, and provides its
 * keyed digest as the {@link Addressee}. The server implements it with its
 * secret; stories provide the digest directly.
 */
export class Addressing extends RpcMiddleware.Service<Addressing, { provides: Addressee }>()(
  "Peal/Access/Addressing",
) {}
