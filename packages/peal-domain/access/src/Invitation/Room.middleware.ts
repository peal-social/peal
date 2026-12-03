import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { Allowance } from "./Allowance.context.ts";

/**
 * The port to billing: asks what the plan of the workspace a command names
 * (`payload.workspaceId`) allows, and provides it as the {@link Allowance}.
 * The server implements it over billing; stories provide the allowance
 * directly.
 */
export class Room extends RpcMiddleware.Service<Room, { provides: Allowance }>()(
  "Peal/Access/Room",
) {}
