import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Why a social account's messages stopped being read: a member turned them
 * off (`member`), or a read found the social account's sign-in no longer grants
 * them (`ungranted`: it was connected again without them). The switch never
 * stays on unread. Persisted: add, never rename.
 */
export const OffReason = Schema.Literals(["member", "ungranted"]);
export type OffReason = typeof OffReason.Type;

/**
 * The social account's messages are off: no longer read, its conversations and
 * their messages forgotten at once (`Silencing`). A message on its way is
 * refused by the gate, never sent.
 */
export class MessagesTurnedOff extends Domain.Event("MessagesTurnedOff", { reason: OffReason }) {}
