import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "./Endpoint.id.ts";
import { HeaderSetId } from "./Headers.ts";
import { SecretId } from "./Secret.ts";

/**
 * What an endpoint holds of the vault, as the model has it: whether it is
 * registered (`Absent` before it was, `Deleted` after), whose it is, the
 * handles of the secrets it signs with, its header set and the origin of
 * its address. Handles only, never a secret or a value.
 */
export const Holdings = Schema.Struct({
  state: Schema.Literals(["Absent", "Registered", "Deleted"]),
  workspaceId: Schema.NullOr(WorkspaceId),
  secretIds: Schema.Array(SecretId),
  setId: Schema.NullOr(HeaderSetId),
  origin: Schema.NullOr(Schema.String),
});
export type Holdings = typeof Holdings.Type;

/**
 * Read what the endpoint holds through the aggregate itself, so the answer
 * is its state at the receipt's `version`, never a view that may lag. It
 * records nothing. The server sends it, in process only, before it draws
 * or seals for an endpoint and when it settles what it drew, so the vault
 * keeps what the endpoint holds and nothing else.
 */
export class ReadHoldings extends Domain.Command(
  "ReadHoldings",
  { input: { endpointId: EndpointId }, events: [], reply: Holdings.fields },
  {
    description:
      "Reads the handles of what an endpoint holds of the vault, at its current version.",
  },
) {}
