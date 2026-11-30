import * as Schema from "effect/Schema";
import { Role } from "peal-domain-shared/Role";

/** A workspace's members, each with their one role, by user id. */
export const Membership = Schema.Record(Schema.String, Role);
export type Membership = typeof Membership.Type;

/** How many owners the members hold. */
export const ownersIn = (members: Membership): number =>
  Object.values(members).filter((role) => role === "owner").length;
