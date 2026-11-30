import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The account no longer spends through Peal: an owner stopped it, or the
 * workspace that held it disconnected the account. What running boosts
 * committed stays counted.
 */
export class SpendingStopped extends Domain.Event("SpendingStopped", {
  cause: Schema.Literals(["owner", "disconnected"]),
}) {}
