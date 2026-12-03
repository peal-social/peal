import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A social account left: its place is free again. */
export class PlaceReleased extends Domain.Event("PlaceReleased", {
  reservation: Schema.NonEmptyString,
}) {}

/** A social account became another, in another workspace the customer pays for: it keeps its place. */
export class PlaceTransferred extends Domain.Event("PlaceTransferred", {
  from: Schema.NonEmptyString,
  to: Schema.NonEmptyString,
}) {}

/** Give a social account's place back once it left. One never held, or given back already, records nothing. Never refused. */
export class ReleasePlace extends Domain.Command(
  "ReleasePlace",
  {
    input: { customerId: WorkspaceId, reservation: Schema.NonEmptyString },
    events: [PlaceReleased],
  },
  { description: "Gives a social account's place back once it left. Never refused." },
) {}

/**
 * Hand a social account's place to the social account it became in another workspace
 * the customer pays for, asking no limit: the plan holds as many social accounts
 * as before. Handed already, or never held, records nothing. Never refused.
 */
export class TransferPlace extends Domain.Command(
  "TransferPlace",
  {
    input: { customerId: WorkspaceId, from: Schema.NonEmptyString, to: Schema.NonEmptyString },
    events: [PlaceTransferred],
  },
  { description: "Hands a social account's place to the social account it became. Never refused." },
) {}
